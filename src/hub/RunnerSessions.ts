import { i18n, msg, HubError, type HubText } from './i18n';
import { RunnerTerminalPresentation } from './RunnerTerminalPresentation';
import type { RunnerRemovalTarget, RunnerView } from './model';
import { SingleEntry, type EntryCompletionUrlSettings, type EntryDefaults, type SingleEntryDefaults } from './singleEntry';
import { RunnerWorkspace, type RunnerTabRecord } from './RunnerWorkspace';
import { captureRetiredTab } from './RunnerSelectionCopy';
import { RunnerNavigation, type RunnerPlacement, type RunMode } from './RunnerNavigation';
import { RunnerPool, type PoolEvent } from './RunnerPool';
import { inventory, retained, checkpoint, type Member } from './hubAttachment';
import { RunnerSessionRestarts } from './RunnerRestarts';
import { RunnerReplacement, type RunnerReplacementEvent } from './RunnerReplacement';
import { RunnerAllocation, type AllocationRequest } from './RunnerAllocation';
import { RunnerDomainDeletion } from './RunnerDomainDeletion';
import { RunnerSelectionBindings } from './RunnerSelectionBindings';
import type { RunnerInstallation } from './runnerInstallation';
import { same, sameInstallation } from './runnerConfigContract';
import type { RunnerAccountUsage } from './RunnerAccountUsage';
import type { AccountIdentity, UsageOperation } from './accountUsageContract';
import { SingleEntryCatalogs } from './RunnerOptionCatalogs';
import type { WorkAttempt, WorkCompletion } from './runnerWork';
import { RunnerSession } from './RunnerSession';
import type { TerminalTheme } from './terminalTheme';
import { RunnerWorkloadDelivery } from './RunnerWorkloadDelivery';
import { RecentRunnerWork } from './RecentRunnerWork';
import { selectsWorkload, type ExportSelection, type Identity } from './workloadManagement';

export type RunnerLifecycleEvent = {
  operation: PoolEvent['operation'] | RunnerReplacementEvent['operation'] | 'spare-promoted';
  actual?: 'succeeded' | 'failed' | 'unknown';
  runner?: string;
  detail?: HubText;
};
/** The tabs a publication can affect. Without a set, any tab or shared state may have changed. */
export type ChangedTabs = ReadonlySet<string>;
type TabProjection = Readonly<{ view: RunnerView; active: boolean; revision: number }>;
type Removal = { removing?: boolean; retiredTab?: RunnerSession['retiredTab']; deletingDomain?: string; dismissed?: boolean };
const noTabs: ChangedTabs = new Set();

export class RunnerSessions {
  private readonly lifecycleListeners = new Set<(event: RunnerLifecycleEvent) => void>();
  readonly subscribeLifecycle = (listener: (event: RunnerLifecycleEvent) => void) => {
    this.lifecycleListeners.add(listener);
    return () => { this.lifecycleListeners.delete(listener); };
  };
  private lifecycle(event: RunnerLifecycleEvent) { this.lifecycleListeners.forEach(listener => listener(event)); }
  readonly navigation = new RunnerNavigation(() => this.saveAndPublish());
  readonly recentWork = new RecentRunnerWork(tabs => this.workloadIdentityResolved(tabs));
  private readonly sessions = new Map<string, RunnerSession>();
  private readonly listeners = new Set<(changed?: ChangedTabs) => void>();
  private readonly workListeners = new Set<(session: RunnerSession, attempt: WorkAttempt, completion?: WorkCompletion) => void>();
  readonly subscribeWork = (listener: (session: RunnerSession, attempt: WorkAttempt, completion?: WorkCompletion) => void) => {
    this.workListeners.add(listener);
    return () => { this.workListeners.delete(listener); };
  };
  private snapshot: readonly RunnerView[] = [];
  // Every state change of a session reports that session. Other sessions keep these projections.
  private records = new WeakMap<RunnerSession, RunnerTabRecord>();
  private readonly projections = new WeakMap<RunnerSession, TabProjection>();
  private publication = 0;
  private sharedRevision = 0;
  private published?: { language: string; navigation: object; issue: HubText };
  private order = 0;
  private nextAutomaticNameNumber = 1;
  private restored = false;
  private disposed = false;
  private disposal?: Promise<void[]>;
  readonly workspace = new RunnerWorkspace();
  private consumers = 0;
  private terminalTheme: TerminalTheme = 'light';
  private readonly entryCatalogs = new SingleEntryCatalogs();
  private newSession(tab: RunnerTabRecord | Pick<RunnerTabRecord, 'installationRoot'>,
    restored = false, changed?: () => void,
    installation: Readonly<RunnerInstallation> | undefined = this.pool.installationFor(tab.installationRoot),
    retainedPresentation?: RunnerTerminalPresentation): RunnerSession {
    const session = new RunnerSession(tab, changed ?? (() => this.sessionChanged(session)), restored, this.entryCatalogs,
      payload => this.observeAccountUsage?.(payload, tab.installationRoot), installation,
      (attempt, completion) => {
        if (!this.disposed && this.sessions.get(session.view.id) === session)
          this.workListeners.forEach(listener => listener(session, attempt, completion));
      }, retainedPresentation, () => {
        if (!this.disposed && this.sessions.get(session.view.id) === session) this.publish(new Set([session.view.id]));
      });
    session.setTheme(this.terminalTheme);
    session.presentation.pages.setCapacity(this.pageCapacity);
    return session;
  }
  private readonly pool = new RunnerPool(
    (installationRoot, changed, installation) => this.newSession({ installationRoot }, false, changed, installation),
    () => this.poolChanged(), event => this.lifecycle(event));
  readonly allocation = new RunnerAllocation(this.pool, () => this.disposed,
    request => this.createSession(request), (session, request) => this.promoteSession(session, request),
    this.sessions, this.navigation);
  readonly workloadDelivery = new RunnerWorkloadDelivery(this.sessions, () => this.disposed, this.pool, this.allocation, this.navigation);
  readonly domainDeletion = new RunnerDomainDeletion(this.navigation, this.pool, this.sessions,
    (id, domain) => this.requestClose(id, domain), () => this.disposed);
  readonly settingsSessions = () => [...new Set([...this.sessions.values(), ...this.pool.preparedSessions()])];

  get poolSnapshot() { return this.pool.snapshot; }
  private pageCapacity = Infinity;
  setPageCapacity(count: number) {
    this.pageCapacity = count;
    for (const session of this.sessions.values()) session.presentation.pages.setCapacity(count);
    this.pool.forEachSession(session => session.presentation.pages.setCapacity(count));
  }
  setTerminalTheme(theme: TerminalTheme) {
    if (this.terminalTheme === theme) return;
    this.terminalTheme = theme;
    for (const session of this.sessions.values()) session.setTheme(theme);
    this.pool.forEachSession(session => session.setTheme(theme));
  }
  setInstallation(installation: RunnerInstallation | null) {
    if (this.disposed) return;
    this.pool.setInstallation(installation);
    if (installation && !this.restored) this.restore();
    this.restarts.observe();
    this.saveAndPublish();
  }
  readonly entry: SingleEntry;
  private readonly selectionBindings: RunnerSelectionBindings;
  constructor(defaults: SingleEntryDefaults = {}, saveDefaults: (value: SingleEntryDefaults) => void = () => {},
    savedSelections: Record<string, EntryDefaults> = {},
    saveSelections: (id: string, value: EntryDefaults) => void = () => {},
    forgetSelection: (id: string) => void = () => {},
    private readonly observeAccountUsage?: (payload: unknown, installationRoot: string) => void,
    completionUrlSettings?: EntryCompletionUrlSettings) {
    this.subscribeWork((session, attempt) => {
      // A replaced session can still settle its own Work.
      if (this.sessions.get(session.view.id) === session)
        this.recentWork.observe(session.view.id, attempt, session.control, session.installationRoot);
    });
    this.selectionBindings = new RunnerSelectionBindings(savedSelections, saveSelections, forgetSelection,
      this.sessions, () => this.disposed, this.navigation);
    this.entry = new SingleEntry(() => [...this.sessions.values()],
      this.allocation.allocateEntry.bind(this.allocation),
      durable => durable ? this.saveAndPublish() : this.publishPresentation(noTabs), defaults, saveDefaults,
      (provider, prepare) => {
        const root = this.pool.installation?.root;
        const catalog = this.entryCatalogs.quickSettings(root, provider);
        let startupControl: RunnerSession['control'] | undefined;
        let roleStatus: ReturnType<RunnerSession['control']['config']['entryRoleStatus']>;
        const collect = (session: RunnerSession) => {
          if (root && sameInstallation(session.installationRoot, root) && session.control.authenticatedConnection
            && session.control.snapshot.features?.startupDefaults) startupControl ??= session.control;
          if (!catalog.roles && session.installationRoot === root)
            roleStatus ||= session.control.config.entryRoleStatus(provider, prepare);
        };
        this.pool.forEachSession(collect);
        this.sessions.forEach(collect);
        return { ...catalog, roleStatus, startupControl };
      },
      id => this.navigation.snapshot.affinities[id], completionUrlSettings);
  }
  readonly getSnapshot = () => this.snapshot;
  readonly getExitTargets = (): RunnerRemovalTarget[] => {
    const targets: RunnerRemovalTarget[] = [];
    for (const [id, session] of this.sessions) {
      const risk = session.exitRisk(this.workspace.durable);
      if (risk) targets.push({ id, name: session.view.name, risk });
    }
    return targets;
  };
  /** Changes when state behind the given tab, or state shared by all tabs, may have changed. */
  readonly revision = (id: string | null) => {
    const session = this.get(id ?? undefined), projection = session && this.projections.get(session);
    // Single Entry and cleanup failures can present state from any session.
    return projection ? Math.max(this.sharedRevision, projection.revision) : this.publication;
  };
  readonly subscribe = (listener: (changed?: ChangedTabs) => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  readonly restarts = new RunnerSessionRestarts(() => this.publishPresentation(), this.sessions, () => this.disposed, this.pool,
    new RunnerReplacement(id => this.sessions.get(id), () => this.disposed,
      (session, tab, defaults, manual) => this.swapSession(session, tab, defaults, manual),
      this.subscribe, (session, retired) => this.sessionChanged(session, retired), event => this.lifecycle(event)));
  private sessionChanged(session: RunnerSession, retired?: RunnerSession) {
    if (this.disposed) return;
    this.entry.observe(candidate => candidate === session || candidate === retired);
    const id = session.view.id;
    this.restarts.observe(id);
    const owned = this.sessions.get(id) === session;
    if (owned) {
      if (!this.adopting) session.checkpoint();
      this.recentWork.reconcile(id, session.control, session.installationRoot);
      this.navigation.observe(id, session.control.work, session.tab.lastVerified?.runMode);
      if (!this.adopting) this.selectionBindings.scheduleRestoration(session);
    }
    return this.saveAndPublish(owned ? new Set([id]) : undefined);
  }
  private poolChanged() {
    if (this.disposed) return;
    // A closing tab can still own a Single Entry receipt after it has left the workspace.
    this.entry.observe(session => this.sessions.get(session.view.id) !== session);
    this.restarts.observe();
    this.pool.forEachSession(session => this.navigation.observe(undefined, session.control.work));
    this.saveAndPublish(noTabs);
  }
  private workloadIdentityResolved(tabs: ReadonlySet<string>) {
    if (this.disposed) return;
    // Multiple tabs can be waiting on the same asynchronous namespace digest.
    for (const id of tabs) {
      const session = this.sessions.get(id);
      if (session) this.recentWork.reconcile(id, session.control, session.installationRoot);
    }
    this.publishPresentation();
  }
  /** Stop offering workloads that Runner confirmed it removed. */
  readonly workloadsRemoved = async (root: string, workloads: readonly Identity[]) => {
    const tabs = await this.recentWork.retireRemoved(root, workloads);
    for (const { id } of this.failures) {
      const retired = this.getFailure(id)?.retiredTab, selection = retired?.workload;
      if (!selection || !sameInstallation(this.getFailure(id)!.installationRoot, root)) continue;
      for (const workload of workloads) if (await selectsWorkload(selection, workload)) retired.workload = undefined;
    }
    if (tabs.size) this.publishPresentation(tabs);
  };
  /** An exact lookup found no such workload. A running tab can hold an allocation that Runner has not stored yet. */
  readonly workloadAbsent = (root: string, selection: ExportSelection) => {
    const tabs = new Set<string>();
    for (const [id, session] of this.sessions) {
      const { state, activity } = session.control.snapshot;
      if (sameInstallation(session.installationRoot, root) && !(state === 'ready' && activity === 'running')
        && this.recentWork.retire(id, selection)) tabs.add(id);
    }
    if (tabs.size) this.publishPresentation(tabs);
  };
  private saveAndPublish(changed?: ChangedTabs) {
    if (this.disposed) return;
    if (this.adopting) return true;
    const saved = !this.restored || this.save(changed);
    this.publish(changed);
    return saved;
  }
  private save(changed?: ChangedTabs) {
    const tabs = Array.from(this.sessions, ([id, session]) => {
      let tab = changed && !changed.has(id) ? this.records.get(session) : undefined;
      if (!tab) this.records.set(session, tab = session.tab);
      return tab;
    });
    this.navigation.rememberCustom(tabs);
    const saved = this.workspace.save(tabs, this.navigation.snapshot);
    // Owners can roll back a refused change without another event. Read every tab again on retry.
    if (!saved) this.records = new WeakMap();
    return saved;
  }
  private publishPresentation(changed?: ChangedTabs) {
    if (this.disposed) return;
    if (this.workspace.hasFailedSave) this.saveAndPublish();
    else this.publish(changed);
  }
  private publish(changed?: ChangedTabs) {
    if (this.adopting) return;
    if (this.restored) this.entry.checkpoint();
    const revision = ++this.publication, prior = this.published;
    const { language } = i18n, { issue } = this.workspace, navigation = this.navigation.snapshot;
    this.published = { language, navigation, issue };
    const scope = changed && new Set(changed);
    // Pool, Single Entry and navigation state is not part of any row.
    let shared = !changed?.size || navigation !== prior?.navigation || issue !== prior.issue;
    const views = Array.from(this.sessions, ([id, session]) => {
      const previous = this.projections.get(session);
      if (previous && scope && !scope.has(id) && language === prior?.language) return previous.view;
      scope?.add(id);
      const active = session.hasActiveWork;
      const current = this.restarts.stopping(session)
        ? { ...session.tabView, activity: 'stopping' as const } : session.tabView;
      const view = previous && same(previous.view, current) ? previous.view : current;
      // Domain deletion depends on every member's active work.
      shared ||= active !== previous?.active;
      this.projections.set(session, { view, active, revision });
      return view;
    });
    if (shared) this.sharedRevision = revision;
    if (views.length !== this.snapshot.length || views.some((view, index) => view !== this.snapshot[index])) this.snapshot = views;
    this.listeners.forEach(listener => listener(scope));
  }
  get(id?: string) { return id ? this.sessions.get(id) : undefined; }
  readonly accountUsageConnections = (root: string, account: AccountIdentity, ...operations: UsageOperation[]) => {
    const candidates: RunnerAccountUsage[] = [];
    const consider = (session: RunnerSession) => {
      if (sameInstallation(session.installationRoot, root) && session.control.accountUsage.supportsAccountUsage(root, account, ...operations))
        candidates.push(session.control.accountUsage);
    };
    for (const session of this.sessions.values()) consider(session);
    this.pool.forEachSession(consider);
    return candidates;
  };
  getFailure(id?: string) { return id ? this.pool.getFailure(id) : undefined; }
  get failures() { return this.pool.failures; }
  retryFailure(id: string) { this.pool.retryFailure(id); }
  dismissFailure(id: string, session = this.getFailure(id)) {
    if (!session) return;
    const key = 'tab:' + id;
    if (!this.pool.dismissFailure(id, session, () => void checkpoint(key, undefined))) return;
    void checkpoint(key, { ...retained<Removal>(key), removing: true, dismissed: true });
  }
  view(id: string | null) {
    for (const session of this.sessions.values()) session.control.work.setViewed(session.view.id === id);
  }
  private swapSession(session: RunnerSession, tab: RunnerTabRecord, defaults: EntryDefaults, manual: boolean) {
    const replacement = this.newSession(tab, true, undefined, undefined, session.transferPresentation(tab));
    replacement.setDraft(session.view.draft ?? '');
    if (manual) replacement.recoveringCrash = true;
    this.sessions.set(tab.id, replacement);
    this.selectionBindings.bind(replacement, defaults, false, session.tab.stopped);
    return replacement;
  }
  close(id: string) { return !!this.requestClose(id); }
  private releaseTab(id: string) {
    this.recentWork.forget(id);
    this.selectionBindings.forget(id);
    void checkpoint('tab:' + id, undefined);
  }
  private requestClose(id: string, deletingDomain?: string) {
    const session = this.sessions.get(id);
    if (!session || this.disposed) return;
    const remaining = [...this.sessions.values()].filter(candidate => candidate !== session);
    if (!this.workspace.save(remaining.map(candidate => candidate.tab))) {
      this.publish();
      return;
    }
    session.retiredTab = captureRetiredTab(session, this.navigation.placement(id, this.snapshot), this.recentWork.eligible(id));
    this.sessions.delete(id);
    void checkpoint('tab:' + id, { removing: true, retiredTab: session.retiredTab, deletingDomain });
    this.navigation.forget(id, session.control.work);
    const settlement = this.pool.terminateSession(id, session, deletingDomain, () => this.releaseTab(id));
    this.entry.observe(candidate => candidate === session);
    this.restarts.observe(id);
    this.navigation.observe(undefined, session.control.work);
    this.saveAndPublish();
    return settlement;
  }
  private resumePreparation?: () => void;
  retain() {
    this.resumePreparation?.();
    this.resumePreparation = undefined;
    this.consumers++;
    return () => {
      this.consumers--;
      queueMicrotask(() => {
        if (!this.consumers) this.resumePreparation ??= this.pool.suspendPreparation();
      });
    };
  }
  private adopting = false;
  async attach(installation: RunnerInstallation) {
    const members = inventory();
    if (this.restored || !members.length) return;
    this.adopting = true;
    this.nextAutomaticNameNumber = retained<number>('nextName') ?? 1;
    const resume = this.pool.suspendPreparation();
    this.pool.setInstallation(installation);
    const live = new Map<string, Member>();
    const attaching: Promise<void>[] = [];
    for (const member of members) {
      const { tab, root, standby } = member.binding;
      if (!root) continue;
      if (tab) live.set(tab, member);
      else if (standby && retained<Removal>('tab:' + standby)?.dismissed) live.set(standby, member);
      else attaching.push(this.pool.adopt(member, installation));
    }
    const cold = this.restore(live, attaching);
    await Promise.all(attaching);
    this.entry.observe();
    this.adopting = false;
    this.saveAndPublish();
    resume();
    cold?.();
  }
  private restore(live?: Map<string, Member>, attaching?: Promise<void>[]) {
    if (this.restored) return;
    this.restored = true;
    this.entry.restoreEdits();
    const tabs = this.workspace.load(this.navigation.display);
    const retiring: { id: string }[] = [];
    for (const [id, member] of live ?? []) {
      const { binding, state } = member;
      if (tabs.some(tab => tab.id === id)) continue;
      const saved = retained<Removal>('tab:' + id);
      if (state === 'closing' || state === 'exited' || saved?.removing) {
        // A confirmed removal can outlive the document that removed the
        // workspace row. Reconnect only the existing pool cleanup owner.
        const session = this.newSession({ installationRoot: binding.root }, false, () => this.poolChanged());
        retiring.push({ id });
        session.retiredTab = saved?.retiredTab;
        if (session.retiredTab) {
          const { name, createdOrder } = session.retiredTab;
          session.view = { ...session.view, id, name, createdOrder };
        }
        attaching!.push(session.open(binding.root, member, binding.standby).then(async () => {
          await this.pool.terminateSession(id, session, saved?.deletingDomain, () => this.releaseTab(id),
            saved?.dismissed ? 'dismissed' : state === 'closing' || state === 'exited' ? 'observe' : 'terminate');
        }));
        continue;
      }
      tabs.push({ id, name: 'Runner ' + (tabs.length + 1), installationRoot: binding.root,
        createdOrder: (tabs.at(-1)?.createdOrder ?? 0) + 1, launchOnOpen: true });
    }
    if (!this.workspace.issue) this.selectionBindings.forgetMissing([...tabs, ...retiring]);
    this.navigation.restore(this.workspace.presentation, tabs);
    for (const tab of tabs) {
      const member = live?.get(tab.id);
      if (member) {
        tab.installationRoot = member.binding.root;
        delete tab.stopped;
        tab.launchOnOpen = true;
      }
      const session = this.newSession(tab, !member);
      this.sessions.set(tab.id, session);
      this.selectionBindings.bind(session, undefined, !member && tab.launchOnOpen);
      if (member) attaching!.push(session.adopt(member));
      this.navigation.observe(tab.id, session.control.work, tab.lastVerified?.runMode);
      this.order = Math.max(this.order, tab.createdOrder);
    }
    const cold = () => {
      this.selectionBindings.scheduleRestoration();
      this.saveAndPublish();
      for (const tab of tabs) {
        if (tab.launchOnOpen && !live?.has(tab.id)) void this.sessions.get(tab.id)?.open(tab.installationRoot);
      }
    };
    if (live) return cold;
    cold();
  }
  private addSession(session: RunnerSession, placement?: AllocationRequest['placement']) {
    const id = session.view.id;
    this.navigation.placeNewTab(id, placement, this.snapshot);
    this.sessions.set(id, session);
    this.selectionBindings.bind(session);
  }
  create(location: string, token?: symbol, mode?: RunMode) {
    return this.createSession({ location, token, placement: mode ? { kind: 'manual', mode } : undefined });
  }
  add(location: string, placement?: RunnerPlacement) {
    return this.allocation.allocate({ location, placement });
  }
  duplicate(id: string, retained?: RunnerSession) {
    const source = retained ?? this.get(id);
    const snapshot = retained?.retiredTab;
    if (!source || retained && (this.getFailure(id) !== retained || !snapshot)) return;
    const settings = snapshot ? structuredClone(snapshot.selections) : this.selectionBindings.capture(source);
    const name = snapshot ? snapshot.name : source.tab.name;
    const completion = structuredClone(source.workCompletionUrl);
    const token = Symbol();
    const { session, launched } = this.allocation.allocate({
      location: source.installationRoot, token, placement: { kind: 'duplicate', source: id, retained: snapshot?.placement },
      copy: { name, workCompletionUrl: completion },
    });
    void this.selectionBindings.applyCopy(session, settings, token, launched);
    return session.view.id;
  }
  private createTabRecord(location: string, placement?: RunnerPlacement): RunnerTabRecord {
    const occupiedNames = new Set(Array.from(this.sessions.values(), session => session.tab.name));
    let name: string;
    do {
      name = `Runner ${this.nextAutomaticNameNumber++}`;
    } while (occupiedNames.has(name));
    void checkpoint('nextName', this.nextAutomaticNameNumber);
    return { id: crypto.randomUUID(), createdOrder: ++this.order, name,
      installationRoot: location, launchOnOpen: true,
      initializingMode: placement?.kind === 'manual' ? placement.mode : undefined,
      productRun: placement?.kind === 'manual' ? placement.productRun : undefined };
  }
  private createSession({ location, token, placement, copy }: AllocationRequest) {
    if (this.disposed) throw new HubError(msg('spare.closed'));
    this.restore();
    const session = this.newSession({ ...this.createTabRecord(location, token ? undefined : placement), ...copy });
    if (token && !session.reserve(token)) throw new HubError(msg('runtime.session.reservationFailed'));
    this.addSession(session, placement);
    this.sessionChanged(session);
    return { session, launched: session.open(location) };
  }
  private promoteSession(session: RunnerSession, { location, placement, copy }: AllocationRequest) {
    const tab = { ...this.createTabRecord(location, placement), ...copy };
    let launched: Promise<void>;
    try {
      launched = session.promote(tab, () => this.sessionChanged(session));
      void launched.catch(() => {});
    } catch (reason) {
      this.pool.terminateSession(tab.id, session);
      throw reason;
    }
    this.addSession(session, placement);
    this.lifecycle({ operation: 'spare-promoted', runner: tab.name });
    this.sessionChanged(session);
    return { session, launched };
  }
  intentionalShutdown() {
    if (this.disposed) return;
    for (const session of this.sessions.values()) {
      session.control.tabClosing = true;
      session.control.recovery.close();
    }
    if (this.restored) this.save();
    return this.pool.suspendPreparation();
  }
  dispose() {
    if (this.disposal) return this.disposal;
    this.intentionalShutdown();
    this.disposed = true;
    this.listeners.forEach(listener => listener());
    this.restarts.dispose();
    this.entry.attachments.dispose();
    this.disposal = Promise.all([this.pool.dispose(), ...[...this.sessions.values()].map(session => session.dispose())]);
    this.sessions.clear();
    this.recentWork.clear();
    this.workListeners.clear();
    this.listeners.clear();
    this.lifecycleListeners.clear();
    return this.disposal;
  }
}
