import { msg, HubError, type HubText } from './i18n';
import { RunnerTerminalPresentation } from './RunnerTerminalPresentation';
import type { RunnerRemovalTarget, RunnerView } from './model';
import { SingleEntry, type EntryCompletionUrlSettings, type EntryDefaults, type SingleEntryDefaults } from './singleEntry';
import { RunnerWorkspace, type RunnerTabRecord } from './RunnerWorkspace';
import { RunnerNavigation, type RunnerPlacement, type RunMode } from './RunnerNavigation';
import { RunnerPool, type PoolEvent } from './RunnerPool';
import { inventory, retained, checkpoint, type Member } from './hubAttachment';
import { RunnerSessionRestarts } from './RunnerRestarts';
import { RunnerReplacement, type RunnerReplacementEvent } from './RunnerReplacement';
import { RunnerAllocation, type AllocationRequest } from './RunnerAllocation';
import { RunnerDomainDeletion } from './RunnerDomainDeletion';
import { RunnerSelectionBindings } from './RunnerSelectionBindings';
import type { RunnerInstallation } from './runnerInstallation';
import { sameInstallation } from './runnerConfigContract';
import type { RunnerAccountUsage } from './RunnerAccountUsage';
import type { AccountIdentity, UsageOperation } from './accountUsageContract';
import { SingleEntryCatalogs } from './RunnerOptionCatalogs';
import type { WorkAttempt, WorkSuccess } from './runnerWork';
import { RunnerSession } from './RunnerSession';
import type { TerminalTheme } from './terminalTheme';
import { RunnerWorkloadDelivery } from './RunnerWorkloadDelivery';
import { RecentRunnerWork } from './RecentRunnerWork';

export type RunnerLifecycleEvent = {
  operation: PoolEvent['operation'] | RunnerReplacementEvent['operation'] | 'spare-promoted';
  actual?: 'succeeded' | 'failed' | 'unknown';
  runner?: string;
  detail?: HubText;
};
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
  private readonly listeners = new Set<() => void>();
  private readonly workListeners = new Set<(session: RunnerSession, attempt: WorkAttempt, success?: WorkSuccess) => void>();
  readonly subscribeWork = (listener: (session: RunnerSession, attempt: WorkAttempt, success?: WorkSuccess) => void) => {
    this.workListeners.add(listener);
    return () => { this.workListeners.delete(listener); };
  };
  private snapshot: readonly RunnerView[] = [];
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
      (attempt, success) => {
        if (!this.disposed && this.sessions.get(session.view.id) === session)
          this.workListeners.forEach(listener => listener(session, attempt, success));
      }, retainedPresentation, () => {
        if (!this.disposed && this.sessions.get(session.view.id) === session) this.publish();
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
    this.subscribeWork((session, attempt) => this.recentWork.observe(session.view.id, attempt, session.control, session.installationRoot));
    this.selectionBindings = new RunnerSelectionBindings(savedSelections, saveSelections, forgetSelection,
      this.sessions, () => this.disposed, this.navigation);
    this.entry = new SingleEntry(() => [...this.sessions.values()],
      this.allocation.allocateEntry.bind(this.allocation),
      durable => durable ? this.saveAndPublish() : this.publishPresentation(), defaults, saveDefaults,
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
  readonly subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  readonly restarts = new RunnerSessionRestarts(() => this.publishPresentation(), this.sessions, () => this.disposed, this.pool,
    new RunnerReplacement(id => this.sessions.get(id), () => this.disposed,
      (session, tab, defaults, manual) => this.swapSession(session, tab, defaults, manual),
      this.subscribe, (session, retired) => this.sessionChanged(session, retired), event => this.lifecycle(event)));
  private sessionChanged(session: RunnerSession, retired?: RunnerSession) {
    if (this.disposed) return;
    this.entry.observe(candidate => candidate === session || candidate === retired);
    const id = session.view.id;
    this.restarts.observe(id);
    if (this.sessions.get(id) === session) {
      if (!this.adopting) session.checkpoint();
      this.recentWork.reconcile(id, session.control, session.installationRoot);
      this.navigation.observe(id, session.control.work, session.tab.lastVerified?.runMode);
      if (!this.adopting) this.selectionBindings.scheduleRestoration(session);
    }
    return this.saveAndPublish();
  }
  private poolChanged() {
    if (this.disposed) return;
    // A closing tab can still own a Single Entry receipt after it has left the workspace.
    this.entry.observe(session => this.sessions.get(session.view.id) !== session);
    this.restarts.observe();
    this.pool.forEachSession(session => this.navigation.observe(undefined, session.control.work));
    this.saveAndPublish();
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
  private saveAndPublish() {
    if (this.disposed) return;
    if (this.adopting) return true;
    const saved = !this.restored || this.workspace.save([...this.sessions.values()].map(session => session.tab), this.navigation.snapshot);
    this.publish();
    return saved;
  }
  private publishPresentation() {
    if (this.disposed) return;
    if (this.workspace.hasFailedSave) this.saveAndPublish();
    else this.publish();
  }
  private publish() {
    if (this.adopting) return;
    if (this.restored) this.entry.checkpoint();
    this.snapshot = [...this.sessions.values()].map(session => session.tabView);
    this.listeners.forEach(listener => listener());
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
  canDismissFailure(id: string) { return this.pool.canDismissFailure(id); }
  dismissFailure(id: string) { this.pool.dismissFailure(id); }
  view(id: string | null) {
    for (const session of this.sessions.values()) session.control.work.setViewed(session.view.id === id);
  }
  private swapSession(session: RunnerSession, tab: RunnerTabRecord, defaults: EntryDefaults, manual: boolean) {
    const replacement = this.newSession(tab, true, undefined, undefined, session.transferPresentation());
    replacement.setDraft(session.view.draft ?? '');
    session.failedDrafts.transferTo(replacement.failedDrafts);
    if (manual) replacement.recoveringCrash = true;
    this.sessions.set(tab.id, replacement);
    this.selectionBindings.bind(replacement, defaults);
    return replacement;
  }
  close(id: string) { return !!this.requestClose(id); }
  private requestClose(id: string, deletingDomain?: string) {
    const session = this.sessions.get(id);
    if (!session || this.disposed) return;
    const remaining = [...this.sessions.values()].filter(candidate => candidate !== session);
    if (!this.workspace.save(remaining.map(candidate => candidate.tab))) {
      this.publish();
      return;
    }
    this.sessions.delete(id);
    void checkpoint('tab:' + id, { removing: true });
    this.recentWork.forget(id);
    this.selectionBindings.forget(id);
    this.navigation.forget(id, session.control.work);
    const settlement = this.pool.terminateSession(id, session, deletingDomain);
    void settlement.then(settled => { if (settled) void checkpoint('tab:' + id, undefined); });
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
      const { tab, root } = member.binding;
      if (!root) continue;
      if (tab) live.set(tab, member);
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
    const tabs = this.workspace.load();
    for (const [id, member] of live ?? []) {
      const { binding, state } = member;
      if (tabs.some(tab => tab.id === id)) continue;
      if (state === 'closing' || state === 'exited' || retained<{ removing?: boolean }>('tab:' + id)?.removing) {
        // A confirmed removal can outlive the document that removed the
        // workspace row. Reconnect only the existing pool cleanup owner.
        const session = this.newSession({ installationRoot: binding.root }, false, () => this.poolChanged());
        attaching!.push(session.open(binding.root, member).then(async () => {
          if (await this.pool.terminateSession(id, session)) void checkpoint('tab:' + id, undefined);
        }));
        continue;
      }
      tabs.push({ id, name: 'Runner ' + (tabs.length + 1), installationRoot: binding.root,
        createdOrder: (tabs.at(-1)?.createdOrder ?? 0) + 1, launchOnOpen: true });
    }
    if (!this.workspace.issue) this.selectionBindings.forgetMissing(tabs);
    this.navigation.restore(this.workspace.presentation, tabs);
    for (const tab of tabs) {
      const member = live?.get(tab.id);
      if (member) {
        tab.installationRoot = member.binding.root;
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
  duplicate(id: string) {
    const source = this.get(id);
    if (!source) return;
    const settings = this.selectionBindings.capture(source);
    const name = source.tab.name;
    const completion = structuredClone(source.workCompletionUrl);
    const token = Symbol();
    const { session, launched } = this.allocation.allocate({
      location: source.installationRoot, token, placement: { kind: 'duplicate', source: id },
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
    if (this.restored) this.workspace.save([...this.sessions.values()].map(session => session.tab), this.navigation.snapshot);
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
