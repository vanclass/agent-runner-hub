
import { errorText, msg, t, type HubText } from './i18n';
import { terminalTail } from './RunnerTabRestoration';
import type { RunnerSession } from './RunnerSession';
import { controlTiming } from './runnerControlTransport';
import { idleReason } from './singleEntry';
import type { RunnerInstallation } from './runnerInstallation';
import { sessionRestartTarget, type RestartProblem, type RestartTarget } from './RunnerRestarts';

type Installation = Readonly<RunnerInstallation>;
type PoolState = 'opening' | 'preparing' | 'pooled' | 'acquiring'
  | 'restarting' | 'cleaning' | 'cleanup-failed';
type PreparationResult = 'restarted' | 'removed' | RestartProblem;
type Member = {
  id: string;
  session: RunnerSession;
  state: PoolState;
  deletingDomain?: string;
  releaseTab?: () => void;
  deadline?: ReturnType<typeof setTimeout>;
  restartPending?: boolean;
  prepared?: boolean;
  dismissed?: boolean;
  finish?: (result: PreparationResult) => void;
};

export type PoolEvent = {
  operation: 'spare-prepared' | 'spare-failed' | 'runner-shutdown';
  runner?: string;
  detail?: HubText;
};

const startupMs = 40_000;
const retryMs = 5_000;
const sameInstallation = (a?: Installation | null, b?: Installation | null) =>
  a?.root === b?.root && a?.python === b?.python;

function canonicalReason(session: RunnerSession) {
  const observation = session.control.snapshot.observation;
  const reason = idleReason(session);
  if (reason || !observation) return reason;
  const { execution, attention, selection } = observation;
  if (attention.foreground_interaction_active || attention.restart_confirmation_required
    || attention.termination_confirmation_active || attention.suspension_status !== 'inactive')
    return msg('runtime.entry.attentionUnsettled');
  if (execution.lifecycle_state !== 'INTERACTIVE_READY' || execution.owned_execution_alive || execution.workflow_kind)
    return msg('runtime.entry.releaseUnconfirmed');
  return !selection.account || !selection.model || !selection.source || !observation.run_mode
    ? msg('runtime.entry.settingsIncomplete') : '';
}

function failureReason({ session }: Member) {
  if (session.view.status === 'failed' || session.view.status === 'exited' || session.view.detail)
    return session.view.detail || msg('spare.exited');
  if (session.control.connectionFailed)
    return session.control.communicationDiagnostic || msg('spare.controlUnavailable');
  return '';
}

function readinessReason({ session }: Member) {
  return canonicalReason(session) || (!session.input.canSubmit || !session.assignmentAvailable
    || session.control.busy ? msg('spare.inputUnavailable') : '');
}

function withOutput(problem: RestartProblem, tail: ReturnType<typeof terminalTail>, original: boolean): RestartProblem {
  if (!tail.output) return problem;
  return { state: problem.state, detail: msg(original ? 'restart.originalOutput' : 'restart.replacementOutput', {
    detail: problem.detail, output: tail.truncated ? '\n' + tail.output : tail.output,
    notice: tail.truncated ? msg('lifecycle.crashOutputTruncated') : '',
  }) };
}

function installationFailure(reason: HubText) {
  return typeof reason === 'object' && reason.key === 'lifecycle.launch'
    && ['missing-installation', 'invalid-installation', 'installation-unavailable', 'managed-python', 'permission']
      .includes(String(reason.values?.code));
}

// Membership and transfers belong here. RunnerSession retains the native launch, control and disposal contracts.
export class RunnerPool {
  private readonly members = new Map<string, Member>();
  private verified: Installation | null = null;
  private installationBlock?: HubText;
  private lastFailure?: HubText;
  private retry?: ReturnType<typeof setTimeout>;
  private scheduled = false;
  private preparingSuspended = false;
  private disposed = false;
  private disposal?: Promise<void>;

  constructor(private readonly create: (root: string, changed: () => void, installation?: Installation) => RunnerSession,
    private readonly changed: () => void, private readonly event: (event: PoolEvent) => void) {}

  get installation() { return this.verified; }
  installationFor(root: string) { return this.verified?.root === root ? this.verified : undefined; }
  preparedSessions() {
    return [...this.members.values()].filter(member => member.state === 'pooled' && member.prepared)
      .map(member => member.session);
  }

  forEachSession(visit: (session: RunnerSession) => void) {
    for (const { session } of this.members.values()) visit(session);
  }

  get snapshot() {
    const installation = this.verified;
    if (this.disposed) return { state: 'disposed', installation, detail: msg('spare.closed') } as const;
    const members = [...this.members.values()];
    if (members.some(member => this.assignable(member)))
      return { state: 'ready', installation, detail: msg('spare.ready') } as const;
    const cleanup = members.find(member => member.state === 'cleanup-failed')?.session.terminationIssue;
    const setup = members.find(member => member.state === 'pooled' && this.awaitingSetup(member));
    const reason = this.installationBlock || this.lastFailure || (setup && canonicalReason(setup.session));
    if (cleanup || reason || !installation)
      return { state: 'unavailable', installation, detail: cleanup
        ? msg('spare.cleanupFailed', { reason: cleanup })
        : reason ? msg('spare.unavailable', { reason }) : msg('spare.verify') } as const;
    const preparing = members.some(member => member.state === 'opening' || member.state === 'preparing'
      || member.state === 'restarting');
    return preparing ? { state: 'preparing', installation, detail: msg('spare.preparing') } as const
      : { state: 'unavailable', installation, detail: msg('spare.inputUnavailable') } as const;
  }

  setInstallation(installation: Installation | null) {
    if (this.disposed) return;
    const different = !sameInstallation(installation, this.verified);
    this.verified = installation;
    this.installationBlock = this.lastFailure = undefined;
    this.clearRetry();
    for (const member of this.members.values()) {
      if (!this.canClean(member)) continue;
      if (different || this.awaitingSetup(member)) void this.clean(member);
    }
    this.schedule();
  }

  acquire(root: string, token?: symbol, provider?: string, eligible?: (session: RunnerSession) => boolean) {
    if (this.disposed) return;
    for (const member of this.members.values()) {
      const { session } = member;
      if (session.installationRoot !== root || !this.assignable(member)
        || provider && session.control.config.observedAgentId !== provider || eligible && !eligible(session)) continue;
      member.state = 'acquiring';
      const reserved = !token || session.reserve(token);
      if (!this.owns(member, 'acquiring')) {
        if (reserved && token) session.release(token);
        continue;
      }
      if (!reserved) {
        member.state = 'pooled';
        continue;
      }
      this.remove(member);
      this.schedule();
      return session;
    }
    this.schedule();
  }

  terminateSession(id: string, session: RunnerSession, deletingDomain?: string, releaseTab?: () => void,
    mode: 'terminate' | 'observe' | 'dismissed' = 'terminate') {
    const dismissed = mode === 'dismissed';
    const member: Member = { id, session, state: dismissed ? 'cleanup-failed' : 'cleaning',
      deletingDomain, releaseTab, dismissed };
    this.members.set(id, member);
    session.retireTab(this.schedule);
    // Reattach a dismissed process for late Exit only. Dismissal never requests a close.
    if (dismissed) {
      this.schedule();
      return Promise.resolve(false);
    }
    return this.clean(member, undefined, mode === 'observe');
  }

  domainTerminationBlock(id: string) {
    const member = [...this.members.values()].find(member => member.deletingDomain === id);
    if (!member) return;
    if (member.state === 'cleaning') return 'sidebar.domainDeletePending' as const;
    return this.retryable(member)
      ? 'sidebar.domainDeleteFailed' as const : 'sidebar.domainDeleteUnresolved' as const;
  }

  private matchesInstallation(session: RunnerSession) {
    return sameInstallation(session.verifiedInstallation, this.verified);
  }

  private assignable(member: Member, includeRestart = false) {
    const { session } = member;
    return member.state === 'pooled' && (includeRestart || !member.restartPending)
      && this.matchesInstallation(session) && !failureReason(member) && !readinessReason(member);
  }

  private owns(member: Member, state?: PoolState) {
    return !this.disposed && this.members.get(member.id) === member && (!state || member.state === state);
  }

  private readonly schedule = () => {
    if (this.scheduled || this.disposed) return;
    this.scheduled = true;
    queueMicrotask(() => {
      this.scheduled = false;
      if (this.disposed) return;
      this.reconcile();
      this.changed();
    });
  };

  suspendPreparation() {
    this.preparingSuspended = true;
    return () => {
      this.preparingSuspended = false;
      this.schedule();
    };
  }

  private reconcile() {
    for (const member of this.members.values()) this.observe(member);
    if (!this.verified || this.installationBlock || this.preparingSuspended) return;
    const members = [...this.members.values()];
    if (members.some(member => this.assignable(member, true))) {
      this.lastFailure = undefined;
      this.clearRetry();
      return;
    }
    if (!this.retry && members.every(member => member.state === 'acquiring'))
      this.launch(this.verified.root, this.verified);
  }

  async adopt(existing: import('./hubAttachment').Member, installation: Installation) {
    const { root, standby } = existing.binding;
    if (!standby || this.members.has(standby)) throw new Error('Invalid standby identity');
    const session = this.create(root, this.schedule, installation);
    const member: Member = { id: standby, session, state: 'opening' };
    this.members.set(standby, member);
    await session.open(root, existing, standby);
    if (this.owns(member, 'opening')) {
      member.state = 'preparing';
      this.schedule();
    }
  }

  private launch(root: string, installation: Installation | undefined, finish?: Member['finish']) {
    const session = this.create(root, this.schedule, installation);
    const member: Member = { id: crypto.randomUUID(), session, state: 'opening', finish, restartPending: !!finish };
    this.members.set(member.id, member);
    if (!finish) this.armDeadline(member, startupMs);
    void session.open(root, undefined, member.id).then(() => {
      if (!this.owns(member, 'opening')) return;
      member.state = 'preparing';
      // Restart observes startup once the PTY can authenticate buffered observations.
      if (finish) this.armDeadline(member, startupMs);
      this.schedule();
    }, reason => { if (this.owns(member, 'opening')) this.fail(member, errorText(reason)); });
  }

  private observe(member: Member) {
    const { state, session } = member;
    if (state === 'cleanup-failed' && session.terminationSettled) {
      this.remove(member);
      void session.dispose();
      return;
    }
    if (state !== 'preparing' && state !== 'pooled' && state !== 'opening') return;
    const problem = member.finish && session.replacementProblem;
    const failure = member.finish ? problem?.detail : failureReason(member);
    if (failure) { this.fail(member, failure, problem); return; }
    if (state === 'opening') return;
    if (state === 'pooled') {
      const assignable = this.assignable(member, true);
      if (assignable) this.prepared(member);
      if (assignable || session.quick.changeActive || member.restartPending && session.restartReady
        || this.awaitingSetup(member)) this.clearDeadline(member);
      else this.armDeadline(member, controlTiming.refreshMs);
      return;
    }
    if (member.finish) {
      if (!session.replacementReady) return;
      member.finish('restarted');
      member.finish = undefined;
      member.restartPending = false;
    }
    const ready = !readinessReason(member);
    if (!ready && !this.awaitingSetup(member)) return;
    member.state = 'pooled';
    this.clearDeadline(member);
    if (ready) this.prepared(member);
    else if (!this.catalogOnly(member)) this.event({ operation: 'spare-failed', detail: canonicalReason(session) });
  }

  private prepared(member: Member) {
    if (member.prepared) return;
    member.prepared = true;
    this.event({ operation: 'spare-prepared' });
  }

  private catalogOnly(member: Member) {
    const { config } = member.session.control;
    return config.observedAgentId === 'none';
  }

  private awaitingSetup(member: Member) {
    const control = member.session.control;
    return control.observationFresh && !!canonicalReason(member.session)
      && (control.snapshot.observation?.attention.account_setup_required || this.catalogOnly(member));
  }

  private armDeadline(member: Member, ms: number) {
    member.deadline ??= setTimeout(() => {
      member.deadline = undefined;
      if (!this.owns(member)) return;
      const reason = member.finish
        ? member.session.control.observationDiagnostic || msg('runtime.entry.freshUnavailable')
        : readinessReason(member) || msg('spare.inputUnavailable');
      this.fail(member, reason);
    }, ms);
  }

  private clearDeadline(member: Member) {
    clearTimeout(member.deadline);
    member.deadline = undefined;
  }

  private clearRetry() {
    clearTimeout(this.retry);
    this.retry = undefined;
  }

  private fail(member: Member, reason: HubText, problem?: RestartProblem) {
    this.lastFailure = reason;
    if (installationFailure(reason)) this.installationBlock = reason;
    else this.retry ??= setTimeout(() => { this.retry = undefined; this.schedule(); }, retryMs);
    this.event({ operation: 'spare-failed', detail: reason });
    void this.clean(member, member.finish ? problem ?? { state: 'unconfirmed', detail: reason } : undefined);
  }

  private canClean(member: Member) {
    return member.state !== 'cleaning' && member.state !== 'cleanup-failed';
  }

  private retainCleanup(member: Member) {
    member.state = 'cleanup-failed';
    this.schedule();
    return member.session.terminationIssue || msg('restart.cleanupFailed');
  }

  private async clean(member: Member, preparationFailure?: RestartProblem, observeOnly = false) {
    member.state = 'cleaning';
    this.clearDeadline(member);
    const { session, finish } = member;
    member.finish = undefined;
    this.schedule();
    const settled = await session.closeTab(observeOnly);
    if (preparationFailure && this.owns(member, 'cleaning')) await session.presentation.drained();
    if (!this.owns(member, 'cleaning')) { finish?.('removed'); return false; }
    const result = preparationFailure && withOutput(preparationFailure, terminalTail(session.terminal), false);
    if (!settled) this.retainCleanup(member);
    else {
      this.remove(member);
      if (session.view.id) this.event({ operation: 'runner-shutdown', runner: session.view.name });
      await session.dispose();
    }
    finish?.(result ?? 'removed');
    this.schedule();
    return settled;
  }

  private remove(member: Member) {
    this.clearDeadline(member);
    this.members.delete(member.id);
    member.releaseTab?.();
    member.releaseTab = undefined;
  }

  restartTargets(): RestartTarget[] {
    const targets: RestartTarget[] = [];
    for (const member of this.members.values()) {
      if (member.restartPending || !['opening', 'preparing', 'pooled'].includes(member.state)) continue;
      const { session } = member;
      const owns = () => this.owns(member) && ['opening', 'preparing', 'pooled'].includes(member.state);
      targets.push(sessionRestartTarget('pool:' + member.id, session, owns,
        blocked => session.verifyReusable(blocked), () => this.restart(member), {
          reserve: () => { member.restartPending = true; },
          reusable: () => member.state === 'pooled' && session.reusableIdle,
          release: () => { member.restartPending = false; this.schedule(); },
        }));
    }
    return targets;
  }

  private async restart(member: Member) {
    const { session } = member;
    member.state = 'restarting';
    this.clearDeadline(member);
    this.schedule();
    const settled = await session.closeTab();
    if (this.owns(member, 'restarting')) await session.presentation.drained();
    if (!this.owns(member, 'restarting')) return 'removed' as const;
    const original = terminalTail(session.terminal);
    if (!settled) {
      const detail = this.retainCleanup(member);
      this.event({ operation: 'spare-failed', detail });
      return withOutput({ state: session.restartCleanupProblem.state, detail }, original, true);
    }
    this.remove(member);
    const disposal = session.dispose();
    const result = await new Promise<PreparationResult>(finish => {
      this.launch(session.installationRoot, session.verifiedInstallation, finish);
    });
    await disposal;
    return typeof result === 'object' ? withOutput(result, original, true) : result;
  }


  getFailure(id: string) {
    const member = this.members.get(id);
    if (member && !member.dismissed && member.session.terminationIssue
      && (member.state === 'cleanup-failed' || member.state === 'cleaning')) return member.session;
  }

  private retryable(member: Member) {
    return member.state === 'cleanup-failed' && !!this.getFailure(member.id)?.canRetryTermination;
  }

  get failures() {
    return [...this.members.values()].filter(member => this.getFailure(member.id)).map(member => {
      const { id, session, state } = member;
      const name = session.retiredTab?.name ?? (session.view.name || t('restart.standby') + ' · ' + id);
      return { ...session.view, id, name, retrying: state === 'cleaning', retryable: this.retryable(member) };
    });
  }

  retryFailure(id: string) {
    const member = this.members.get(id);
    if (!member || !this.retryable(member)) return;
    void this.clean(member);
  }

  dismissFailure(id: string, session: RunnerSession, releaseCheckpoint: () => void) {
    const member = this.members.get(id);
    if (!member || this.getFailure(id) !== session) return false;
    member.dismissed = true;
    member.releaseTab ??= releaseCheckpoint;
    this.schedule();
    return true;
  }

  dispose() {
    if (this.disposal) return this.disposal;
    this.disposed = true;
    this.verified = null;
    this.clearRetry();
    const members = [...this.members.values()];
    this.members.clear();
    this.disposal = Promise.all(members.map(member => {
      this.clearDeadline(member);
      member.finish?.('removed');
      return member.session.dispose().then(() => member.releaseTab?.());
    })).then(() => {});
    return this.disposal;
  }
}
