import { msg, errorText, HubError, type HubText } from './i18n';
import { RunnerTerminalPresentation } from './RunnerTerminalPresentation';
import type { RunnerRemovalTarget, RunnerView } from './model';
import { SingleEntry, type EntryCompletionUrlSettings, type EntryDefaults, type SingleEntryDefaults } from './singleEntry';
import type { WorkCompletionUrl } from './workCompletionUrl';
import { RunnerWorkspace, type RunnerTabRecord } from './RunnerWorkspace';
import { RunnerNavigation, type RunnerPlacement, type RunMode } from './RunnerNavigation';
import { RunnerPool, type PoolEvent } from './RunnerPool';
import { RunnerRestarts, type RestartTarget, type RestartOutcome, type RestartProblem } from './RunnerRestarts';
import type { RunnerInstallation } from './runnerInstallation';
import { copy, same, sameInstallation } from './runnerConfigContract';
import { RunnerControl } from './runnerControl';
import { recoveryDetail } from './RunnerRecovery';
import type { AccountIdentity, UsageOperation } from './accountUsageContract';
import { RunnerOptionCatalogs } from './RunnerOptionCatalogs';
import type { WorkAttempt, WorkSuccess } from './runnerWork';
import { RunnerSession } from './RunnerSession';
import { HubSelections } from './HubSelections';
import type { TerminalTheme } from './terminalTheme';
import { actionError, RunnerWorkloadAction, waitForActionDestination, type WorkloadActionResult } from './RunnerWorkloadAction';
import { actionDelivery, discoverWorkloadActions, matchesDetachedSettlement, showWorkloadManagement,
  type SettlementSource, type WorkloadActionStart, type WorkloadActionUpdate } from './workloadManagement';
import { presentTabSettlement, tabWorkActions } from './runnerTabWork';
import type { Appearance } from './projectManagement';
import { RecentRunnerWork } from './RecentRunnerWork';

type AllocationRequest = {
  location: string;
  token?: symbol;
  provider?: string;
  eligible?: (session: RunnerSession) => boolean;
  placement?: RunnerPlacement;
};

export type RunnerLifecycleEvent = {
  operation: PoolEvent['operation'] | 'spare-promoted' | 'runner-restarted' | 'runner-restart-failed'
    | 'runner-recovered' | 'runner-recovery-failed' | 'runner-restart-unconfirmed'
    | 'runner-recovery-unconfirmed';
  actual?: 'succeeded' | 'failed' | 'unknown';
  runner?: string;
  detail?: import('./i18n').HubText;
};
export class RunnerSessions {
  private readonly lifecycleListeners = new Set<(event: RunnerLifecycleEvent) => void>();
  readonly subscribeLifecycle = (listener: (event: RunnerLifecycleEvent) => void) => {
    this.lifecycleListeners.add(listener);
    return () => { this.lifecycleListeners.delete(listener); };
  };
  private lifecycle(event: RunnerLifecycleEvent) { this.lifecycleListeners.forEach(listener => listener(event)); }
  readonly navigation = new RunnerNavigation(() => this.saveAndPublish());
  readonly recentWork = new RecentRunnerWork(() => this.changed());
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
  readonly restarts = new RunnerRestarts(() => this.changed());
  private consumers = 0;
  private terminalTheme: TerminalTheme = 'light';
  private readonly optionCatalogs = new RunnerOptionCatalogs(() => this.changed());
  private newSession(tab: RunnerTabRecord | Pick<RunnerTabRecord, 'installationRoot'>,
    restored = false, changed: () => boolean | void = this.changed,
    installation: Readonly<RunnerInstallation> | undefined = this.pool.installationFor(tab.installationRoot),
    retainedPresentation?: RunnerTerminalPresentation): RunnerSession {
    const session = new RunnerSession(tab, changed, restored, this.optionCatalogs,
      payload => this.observeAccountUsage?.(payload, tab.installationRoot), installation,
      (attempt, success) => {
        if (!this.disposed && this.sessions.get(session.view.id) === session)
          this.workListeners.forEach(listener => listener(session, attempt, success));
      }, retainedPresentation, () => {
        if (!this.disposed && this.sessions.get(session.view.id) === session) this.publish();
      });
    session.setTheme(this.terminalTheme);
    return session;
  }
  private readonly pool = new RunnerPool(
    (installationRoot, changed, installation) => this.newSession({ installationRoot }, false, changed, installation),
    () => this.changed(), event => this.lifecycle(event));
  get poolSnapshot() { return this.pool.snapshot; }
  setTerminalTheme(theme: TerminalTheme) {
    if (this.terminalTheme === theme) return;
    this.terminalTheme = theme;
    for (const session of this.sessions.values()) session.setTheme(theme);
    this.pool.forEachSession(session => session.setTheme(theme));
  }
  setInstallation(installation: RunnerInstallation | null) {
    if (this.disposed) return;
    this.pool.setInstallation(installation);
    if (installation) this.restore();
    this.changed();
  }
  readonly entry: SingleEntry;
  private readonly selections = new Map<string, HubSelections>();
  private readonly savedSelections: Record<string, EntryDefaults>;
  constructor(defaults: SingleEntryDefaults = {}, saveDefaults: (value: SingleEntryDefaults) => void = () => {},
    savedSelections: Record<string, EntryDefaults> = {},
    private readonly saveSelections: (id: string, value: EntryDefaults) => void = () => {},
    private readonly forgetSelection: (id: string) => void = () => {},
    private readonly observeAccountUsage?: (payload: unknown, installationRoot: string) => void,
    completionUrlSettings?: EntryCompletionUrlSettings) {
    this.subscribeWork((session, attempt) => this.recentWork.observe(session.view.id, attempt, session.control, session.installationRoot));
    this.savedSelections = { ...savedSelections };
    this.entry = new SingleEntry(() => [...this.sessions.values()],
      (location, token, provider, mode, executionMode) => {
        const allocated = this.allocate({ location, token, provider, placement: mode ? { kind: 'provisional', mode } : undefined,
          eligible: executionMode ? session => session.control.snapshot.observation?.run_mode === executionMode : undefined });
        const { session } = allocated;
        const id = session.view.id;
        return { ...allocated, settlePlacement: (verifiedMode?: string) => {
          const current = this.sessions.get(id);
          if (mode && current)
            this.navigation.settlePlacement(id, current.control.work,
              (current === session ? verifiedMode : undefined) ?? current.requestedRunMode ?? current.tab.lastVerified?.runMode);
        } };
      }, () => this.changed(), defaults, saveDefaults,
      () => this.optionCatalogs.quickSettings(this.pool.installation?.root),
      id => this.navigation.snapshot.affinities[id], completionUrlSettings);
  }
  getSelections(id?: string) { return id ? this.selections.get(id) : undefined; }
  private prepareSavedOptions(root: string, defaults: EntryDefaults) {
    this.optionCatalogs.prepare(root, [defaults.accountIdentity, defaults.providerPreferences?.codex?.accountIdentity,
      defaults.providerPreferences?.claude?.accountIdentity]);
  }
  private bindSelections(session: RunnerSession, retained?: EntryDefaults, restore = false) {
    const id = session.view.id, saved = this.savedSelections[id];
    if (saved) this.prepareSavedOptions(session.tab.installationRoot, saved);
    const selections = new HubSelections(retained ?? saved ?? {}, value => {
      if (this.sessions.get(id) !== session) return;
      this.saveSelections(id, value);
      this.savedSelections[id] = value;
    }, mode => {
      if (this.get(id) === session) this.navigation.confirmMode(id, session.control.work, mode);
    }, restore && !!saved && !session.tab.recovery?.reference);
    this.selections.set(id, selections);
    session.hubSelections = selections;
  }
  readonly getSnapshot = () => this.snapshot;
  readonly getRemovalTargets = (): RunnerRemovalTarget[] => {
    const targets: RunnerRemovalTarget[] = [];
    for (const [id, session] of this.sessions) {
      const risk = session.removalRisk;
      if (risk !== 'settled') targets.push({ id, name: session.view.name, risk });
    }
    return targets;
  };
  readonly subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private restorationScheduled = false;
  private scheduleSelectionRestoration() {
    if (this.restorationScheduled || ![...this.sessions.values()].some(session => session.quick.restorationPending)) return;
    this.restorationScheduled = true;
    queueMicrotask(() => {
      this.restorationScheduled = false;
      if (this.disposed) return;
      for (const session of this.sessions.values()) {
        if (session.quick.restorationPending) void session.quick.restoreSaved();
      }
    });
  }
  private readonly changed = () => {
    if (this.disposed) return;
    this.entry?.observe();
    this.restarts.observe();
    for (const [id, session] of this.sessions) {
      this.recentWork.reconcile(id, session.control, session.installationRoot);
      this.navigation.observe(id, session.control.work, session.tab.lastVerified?.runMode);
    }
    this.pool.forEachSession(session => this.navigation.observe(undefined, session.control.work));
    this.scheduleSelectionRestoration();
    return this.saveAndPublish();
  };
  private saveAndPublish() {
    const saved = !this.restored || this.workspace.save([...this.sessions.values()].map(session => session.tab), this.navigation.snapshot);
    this.publish();
    return saved;
  }
  private publish() {
    this.snapshot = [...this.sessions.values()].map(session => session.tabView);
    this.listeners.forEach(listener => listener());
  }
  get(id?: string) { return id ? this.sessions.get(id) : undefined; }
  readonly accountUsageConnections = (root: string, account: AccountIdentity, ...operations: UsageOperation[]) => {
    const candidates: RunnerControl[] = [];
    const consider = (session: RunnerSession) => {
      if (sameInstallation(session.installationRoot, root) && session.control.supportsAccountUsage(root, account, ...operations))
        candidates.push(session.control);
    };
    for (const session of this.sessions.values()) consider(session);
    this.pool.forEachSession(consider);
    return candidates;
  };
  restartAll() {
    if (this.disposed) return false;
    const wasPending = this.restarts.pending;
    const targets = [...this.sessions].map(([id, session]) => this.restartTarget(id, session));
    targets.push(...this.pool.restartTargets());
    const added = this.restarts.request(targets, true);
    return wasPending ? this.restarts.retryPending() || added : added;
  }
  restartState(id: string) {
    const reserved = this.restarts.state(id);
    if (reserved === 'pending' || reserved === 'running') return reserved;
    const session = this.sessions.get(id);
    if (!session || session.view.closing || session.recoveringCrash || session.showRecover
      || !['starting', 'running'].includes(session.view.status)) return undefined;
    return session.restartReady ? 'ready' : 'deferred';
  }
  restartRunner(id: string) {
    const session = this.sessions.get(id);
    const state = this.restartState(id);
    return !!session && (state === 'ready' || state === 'deferred')
      && this.restarts.request([this.restartTarget(id, session)]);
  }
  cancelRestart(id: string) { return this.restarts.cancel(id); }
  private restartTarget(id: string, session: RunnerSession): RestartTarget {
    const owns = () => !this.disposed && this.sessions.get(id) === session;
    const unavailable = () => ['failed', 'exited'].includes(session.view.status)
      || session.control.snapshot.state === 'disconnected';
    return { id, name: session.view.name || 'Runner',
      ready: () => !owns() || session.restartReady || unavailable(),
      revalidation: () => JSON.stringify([owns(), session.restartObservation]),
      restart: async blocked => {
        const unconfirmed: RestartProblem = { state: 'unconfirmed', detail: msg('restart.unavailable') };
        if (!owns()) return 'removed';
        if (unavailable()) return unconfirmed;
        let verified = false;
        try { verified = await session.verifyRestart(blocked); } catch { /* Uncertain release defers an owned restart. */ }
        if (!owns()) return 'removed';
        if (unavailable()) return unconfirmed;
        if (!verified) return 'pending';
        if (!session.restartReady) { blocked(); return 'pending'; }
        await session.control.recovery.refreshConnected();
        if (!owns()) return 'removed';
        if (unavailable()) return unconfirmed;
        if (!session.restartReady || session.control.recovery.code === 'RECOVERY_SAVE_FAILED') {
          blocked();
          return 'pending';
        }
        return this.replaceForRestart(id, session);
      } };
  }
  getFailure(id?: string) { return id ? this.pool.getFailure(id) : undefined; }
  get failures() { return this.pool.failures; }
  retryFailure(id: string) { this.pool.retryFailure(id); }
  canDismissFailure(id: string) { return this.pool.canDismissFailure(id); }
  dismissFailure(id: string) { this.pool.dismissFailure(id); }
  view(id: string | null) {
    for (const session of this.sessions.values()) session.control.work.setViewed(session.view.id === id);
  }
  recover(id: string) {
    const session = this.sessions.get(id);
    if (this.disposed || !session?.canRecover || this.restartState(id) === 'running') return;
    if (!session.beginCrashRecovery()) return;
    void this.replaceForRestart(id, session, true).catch(reason => {
      if (this.sessions.get(id) !== session) return;
      session.recoveringCrash = false;
      session.showCrashRecoveryFailure(errorText(reason));
    });
  }
  private waitForReplacement(session: RunnerSession, owns: () => boolean, restore: boolean) {
    return new Promise<RestartOutcome>(resolve => {
      const check = () => {
        const outcome = owns() ? this.assessReplacement(session, restore) : 'removed';
        if (!outcome) return;
        unsubscribe();
        resolve(outcome);
      };
      const unsubscribe = this.subscribe(check);
      check();
    });
  }
  private assessReplacement(session: RunnerSession, restore: boolean): RestartOutcome | undefined {
    const problem = session.replacementProblem;
    if (problem) return problem;
    if (!session.replacementReady) return;
    if (!restore || session.control.recovery.restorationRetired) return 'restarted';
    const { busy, restorationResult } = session.control.recovery;
    if (busy) return;
    if (restorationResult === 'recovered') return 'context-restored';
    const uncertain = !restorationResult || ['partial', 'unverified'].includes(restorationResult.outcome);
    const detail = recoveryDetail(restorationResult) ?? msg('lifecycle.recovery', {
      cause: msg('lifecycle.recoveryOutcome.unverified'), code: 'RECOVERY_RECEIPT_UNVERIFIED',
    });
    return { state: uncertain ? 'restoration-uncertain' : 'restoration-failed',
      detail: msg(uncertain ? 'restart.restorationUncertain' : 'restart.restorationFailed', { detail }) };
  }
  private async replaceForRestart(id: string, session: RunnerSession, manual = false): Promise<RestartOutcome> {
    const root = session.installationRoot;
    const owns = () => !this.disposed && this.sessions.get(id) === session;
    const defaults = copy(this.selections.get(id)?.defaults ?? {});
    if (!await session.closeTab()) {
      if (!owns()) return 'removed';
      const problem = session.restartCleanupProblem;
      if (manual) {
        session.recoveringCrash = false;
        session.showCrashRecoveryFailure(problem.detail);
      }
      this.reportReplacement(session, problem, manual);
      return problem;
    }
    if (!owns()) return 'removed';
    await session.presentation.drained();
    if (!owns()) return 'removed';
    const tab = { ...session.tab, launchOnOpen: true };
    const replacement = this.newSession(tab, true, this.changed, undefined, session.transferPresentation());
    replacement.setDraft(session.view.draft ?? '');
    session.failedDrafts.transferTo(replacement.failedDrafts);
    if (manual) replacement.recoveringCrash = true;
    this.sessions.set(id, replacement);
    this.bindSelections(replacement, defaults);
    await session.dispose();
    this.changed();
    const replacementOwned = () => !this.disposed && this.sessions.get(id) === replacement;
    if (!replacementOwned()) return 'removed';
    let outcome: RestartOutcome;
    try {
      await replacement.open(root);
      outcome = await this.waitForReplacement(replacement, replacementOwned, !!tab.recovery?.reference);
    } catch (reason) {
      outcome = replacement.replacementProblem ?? { state: 'unconfirmed', detail: errorText(reason) };
    }
    if (!replacementOwned()) return 'removed';
    if (manual) {
      replacement.recoveringCrash = false;
      if (typeof outcome === 'object') {
        replacement.quick.finishRestoration();
        if (replacement.view.status === 'running' && !replacement.recoveryFailureDetail)
          replacement.showCrashRecoveryFailure(outcome.detail);
      } else replacement.confirmCrashRecovery();
      this.changed();
    } else if (typeof outcome !== 'object' && replacement.tab.manualRecoveryRequired) {
      replacement.confirmCrashRecovery();
      this.changed();
    }
    this.reportReplacement(replacement, outcome, manual);
    return outcome;
  }
  private reportReplacement(session: RunnerSession, outcome: RestartOutcome, manual: boolean) {
    const runner = session.view.name;
    if (outcome === 'removed' || outcome === 'pending') return;
    if (typeof outcome === 'string' || outcome.state.startsWith('restoration-')) {
      if (!manual || typeof outcome === 'string')
        this.lifecycle({ operation: manual ? 'runner-recovered' : 'runner-restarted', runner });
      // RunnerRecovery publishes the context outcome through its existing log consumer.
      return;
    }
    const unknown = outcome.state === 'unconfirmed';
    const operation = manual ? (unknown ? 'runner-recovery-unconfirmed' : 'runner-recovery-failed')
      : (unknown ? 'runner-restart-unconfirmed' : 'runner-restart-failed');
    this.lifecycle({ operation, runner, actual: unknown ? 'unknown' : 'failed', detail: outcome.detail });
  }
  private domainDeletion(id: string) {
    const tabs = this.navigation.deletableDomainTabs(id);
    if (!tabs) return { reason: 'sidebar.domainDeleteLast' } as const;
    if (tabs.some(tab => this.sessions.get(tab)?.hasActiveWork))
      return { reason: 'sidebar.domainDeleteActive' } as const;
    const reason = this.pool.domainTerminationBlock(id);
    return reason ? { reason } : { tabs };
  }
  domainDeletionReason(id: string) { return this.domainDeletion(id).reason; }
  deleteDomain(id: string, confirmedTabs: readonly string[]) {
    const { tabs } = this.domainDeletion(id);
    if (this.disposed || !tabs || tabs.some(tab => !confirmedTabs.includes(tab))) return [];
    const accepted: string[] = [];
    const settlements = tabs.flatMap(tab => {
      const settlement = this.requestClose(tab, id);
      if (!settlement) return [];
      accepted.push(tab);
      return settlement;
    });
    if (!tabs.length) this.navigation.deleteEmptyDomain(id);
    else void Promise.allSettled(settlements).then(results => {
      if (!this.disposed && results.every(result => result.status === 'fulfilled' && result.value))
        this.navigation.deleteEmptyDomain(id);
    });
    return accepted;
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
    this.recentWork.forget(id);
    this.selections.delete(id);
    delete this.savedSelections[id];
    this.forgetSelection(id);
    this.navigation.forget(id, session.control.work);
    const settlement = this.pool.terminateSession(id, session, deletingDomain);
    this.changed();
    return settlement;
  }
  retain() {
    this.consumers++;
    return () => {
      this.consumers--;
      queueMicrotask(() => {
        if (!this.consumers) void this.dispose().catch(reason => console.error('Runner cleanup failed', reason));
      });
    };
  }
  private restore() {
    if (this.restored) return;
    this.restored = true;
    const tabs = this.workspace.load();
    if (!this.workspace.issue) {
      const ids = new Set(tabs.map(tab => tab.id));
      for (const id of Object.keys(this.savedSelections)) {
        if (ids.has(id)) continue;
        delete this.savedSelections[id];
        this.forgetSelection(id);
      }
    }
    this.navigation.restore(this.workspace.presentation, tabs);
    for (const tab of tabs) {
      const session = this.newSession(tab, true);
      this.sessions.set(tab.id, session);
      this.bindSelections(session, undefined, tab.launchOnOpen);
      this.order = Math.max(this.order, tab.createdOrder);
    }
    this.changed();
    for (const tab of tabs) {
      if (tab.launchOnOpen) void this.sessions.get(tab.id)?.open(tab.installationRoot);
    }
  }
  private addSession(session: RunnerSession, placement?: AllocationRequest['placement']) {
    const id = session.view.id;
    this.navigation.placeNewTab(id, placement);
    this.sessions.set(id, session);
    this.bindSelections(session);
  }
  create(location: string, token?: symbol, mode?: RunMode) {
    return this.createSession({ location, token, placement: mode ? { kind: 'manual', mode } : undefined });
  }
  add(location: string, placement?: RunnerPlacement) {
    return this.allocate({ location, placement });
  }
  private createTabRecord(location: string): RunnerTabRecord {
    const occupiedNames = new Set(Array.from(this.sessions.values(), session => session.tab.name));
    let name: string;
    do {
      name = `Runner ${this.nextAutomaticNameNumber++}`;
    } while (occupiedNames.has(name));
    return { id: crypto.randomUUID(), createdOrder: ++this.order, name,
      installationRoot: location, launchOnOpen: true };
  }
  private createSession({ location, token, placement }: AllocationRequest) {
    if (this.disposed) throw new HubError(msg('spare.closed'));
    this.restore();
    const session = this.newSession(this.createTabRecord(location));
    if (token && !session.reserve(token)) throw new HubError(msg('runtime.session.reservationFailed'));
    this.addSession(session, placement);
    this.changed();
    return { session, launched: session.open(location) };
  }
  private settlementTab(source: SettlementSource) {
    const session = this.get(source.tab);
    if (session && same(source.connection, session.control.authenticatedConnection)
      && same(source.detached, tabWorkActions(session)?.settle)) return session;
  }
  async settleDetachedTask(source: SettlementSource, appearance: Appearance) {
    const session = this.settlementTab(source);
    if (!session) return;
    const { control, quick } = session, { detached } = source;
    const finish = control.beginTaskTabAction();
    if (!finish) return;
    try {
      if (!control.snapshot.features?.workloadActions?.operations.includes('workload.settle'))
        throw new HubError(msg('workloads.actionUnavailable'));
      const { project } = detached;
      const discovery = project && await discoverWorkloadActions({ kind: 'task-run', project }, 'settle', session.installationRoot)
        .catch(() => undefined);
      const matches = discovery?.rows.filter(candidate => matchesDetachedSettlement(candidate, detached));
      finish();
      if (this.settlementTab(source) !== session)
        throw new HubError(msg('runtime.session.ownershipChanged'));
      if (matches?.length !== 1)
        return await showWorkloadManagement({ root: session.installationRoot }, appearance, { page: 'settle', settlementSource: source });
      const start: WorkloadActionStart = { id: crypto.randomUUID(), action: 'settle', candidate: matches[0], settlementSource: source };
      await this.deliverWorkloadAction(start, new RunnerWorkloadAction(start, () => {}), () => {});
    } catch (error) {
      if (this.get(source.tab) === session) quick.showCommandDetail(errorText(error));
    } finally { finish(); }
  }
  async deliverWorkloadAction(start: WorkloadActionStart, flow: RunnerWorkloadAction,
    publish: (update: Omit<WorkloadActionUpdate, 'id'>) => void): Promise<WorkloadActionResult & { tab?: string }> {
    const { settlementSource } = start;
    const session = settlementSource && this.settlementTab(settlementSource);
    const root = settlementSource ? session?.installationRoot : this.poolSnapshot.installation?.root;
    const result = settlementSource
      ? await this.deliverTabSettlement(start, flow, publish, settlementSource, session)
      : await this.deliverAllocatedWorkloadAction(start, flow, publish);
    if (start.action === 'settle' && root) {
      const retire = (receipt?: { outcome?: string }) => {
        if (receipt?.outcome !== 'settled') return;
        for (const tab of this.sessions.values())
          if (sameInstallation(tab.installationRoot, root)) tab.control.recovery.retireSettled(start.candidate);
      };
      retire(result);
      void flow.finalReceipt?.then(retire);
    }
    return result;
  }
  private async deliverTabSettlement(start: WorkloadActionStart, flow: RunnerWorkloadAction,
    publish: (update: Omit<WorkloadActionUpdate, 'id'>) => void, source: SettlementSource, session?: RunnerSession) {
    if (!session || start.action !== 'settle' || !matchesDetachedSettlement(start.candidate, source.detached))
      return actionError(new HubError(msg('workloads.actionUnavailable')));
    const { control } = session;
    const finish = control.beginTaskTabAction();
    if (!finish) return actionError(new HubError(msg('workloads.actionUnavailable')));
    const ownsTab = () => this.get(source.tab) === session;
    const current = () => ownsTab() && same(source.connection, control.authenticatedConnection);
    try {
      publish({ stage: 'allocating', runner: session.view.name });
      const result = await flow.execute(control, current, () => {}, 'terminal').catch(actionError);
      if (ownsTab()) presentTabSettlement(session, flow, result);
      void flow.finalReceipt?.then(late => {
        if (late && current() && same(control.recovery.lastDetached, source.detached)) presentTabSettlement(session, flow, late);
      }).finally(finish);
      return result;
    } finally {
      if (!flow.finalReceipt) finish();
    }
  }
  private async deliverAllocatedWorkloadAction(start: WorkloadActionStart, flow: RunnerWorkloadAction,
    publish: (update: Omit<WorkloadActionUpdate, 'id'>) => void) {
    const installation = this.poolSnapshot.installation;
    if (!installation || !actionDelivery(start.action, start.candidate))
      return actionError(new HubError(msg('workloads.actionUnavailable')));
    const token = Symbol(start.action);
    const mode = flow.placementMode;
    const { session, launched } = this.allocate({
      location: installation.root, token, eligible: session => flow.supportedBy(session.control),
      placement: mode ? { kind: 'provisional', mode } : undefined,
    });
    const id = session.view.id;
    const ownsTab = () => !this.disposed && this.get(id) === session && session.ownsAssignment(token);
    try {
      publish({ stage: 'allocating', runner: session.view.name });
      await launched;
      await waitForActionDestination(session.control);
      const result = await flow.execute(session.control, ownsTab, verifiedMode => {
        if (mode) this.navigation.settlePlacement(id, session.control.work, verifiedMode);
        else this.navigation.confirmMode(id, session.control.work, verifiedMode);
      });
      return { ...result, tab: ownsTab() ? id : undefined };
    } finally {
      if (mode) this.navigation.settlePlacement(id, session.control.work);
      session.release(token);
    }
  }
  allocate(request: AllocationRequest | string, reservation?: symbol) {
    const { location, token, provider, placement, eligible } = typeof request === 'string'
      ? { location: request, token: reservation } as AllocationRequest : request;
    if (this.disposed) throw new HubError(msg('spare.closed'));
    const session = this.pool.acquire(location, token, provider, eligible);
    if (!session) return this.createSession({ location, token, placement });
    const tab = this.createTabRecord(location);
    try {
      session.promote(tab, this.changed);
    } catch (reason) {
      this.pool.terminateSession(tab.id, session);
      throw reason;
    }
    this.addSession(session, placement);
    this.lifecycle({ operation: 'spare-promoted', runner: tab.name });
    this.changed();
    return { session, launched: Promise.resolve() };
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
    this.selections.clear();
    this.listeners.clear();
    this.lifecycleListeners.clear();
    return this.disposal;
  }
}
