import { errorText, msg, type HubText } from './i18n';
import type { RunnerPool } from './RunnerPool';
import type { RunnerReplacement } from './RunnerReplacement';
import type { RunnerSession } from './RunnerSession';
import type { RunnerActivity, RunnerObservation } from './runnerControl';
import { issueUserAction } from './runnerWork';

export function executionActive(observation: RunnerObservation, activity?: RunnerActivity) {
  const { execution, issue_run_execution, issue_run_activity_groups } = observation;
  return execution.owned_execution_alive || activity === 'running'
    || observation.run_mode === 'issue-run' && (issue_run_execution?.status === 'running'
      || activity === 'mixed' && (issue_run_activity_groups?.active ?? 0) > 0);
}

type IssueOwnership = { status: 'unknown' }
  | { status: 'present' | 'absent'; issue_run_id: string; state_revision: number };

export function observedIssueOwnership(observation: RunnerObservation): IssueOwnership | undefined {
  if (observation.run_mode !== 'issue-run') return;
  const { issue_run_execution_ownership: owner, issue_run_execution: interpreter,
    issue_run_user_action: action } = observation;
  // An idle Runner without an Issue has no ownership verdict to verify.
  if (!interpreter?.issue_run_id && !action?.issue_run_id && (!owner ||
    owner.issue_run_id === '' && owner.state_revision === null && owner.status === 'unknown')) return;
  if (owner?.schema_version !== 'issue-run-execution-ownership-v1'
    || typeof owner.issue_run_id !== 'string' || !owner.issue_run_id.trim()
    || owner.state_revision === null || !Number.isSafeInteger(owner.state_revision) || owner.state_revision <= 0)
    return { status: 'unknown' };
  if (owner.status === 'present') return { status: 'present', issue_run_id: owner.issue_run_id,
    state_revision: owner.state_revision };
  if (owner.status !== 'absent' || interpreter?.schema_version !== 'issue-run-execution-v1'
    || interpreter.issue_run_id !== owner.issue_run_id || interpreter.state_revision !== owner.state_revision
    || !['idle', 'unsupported'].includes(interpreter.status) || interpreter.interpreter !== null
    || action?.issue_run_id !== owner.issue_run_id || action.state_revision !== owner.state_revision
    || issueUserAction(undefined, observation) === 'unknown') return { status: 'unknown' };
  return { status: 'absent', issue_run_id: owner.issue_run_id, state_revision: owner.state_revision };
}

export type RestartDecision = 'available' | 'deferred' | 'unverified' | 'blocked' | 'unavailable';

export function restartDecision(control: Pick<RunnerSession['control'],
  'snapshot' | 'authenticatedConnection' | 'observationFresh' | 'activityCurrent' | 'work' | 'operations'>,
  reserved: boolean): RestartDecision {
  const { observation, deliveryIncomplete, activity } = control.snapshot;
  if (!control.authenticatedConnection) return 'unverified';
  // An authenticated operation is open across Resolver gaps and cleanup.
  // A submitted request alone never enters this inventory.
  if (control.operations.observedPending || control.activityCurrent && activity === 'running') return 'deferred';
  if (!observation) return control.work.restartEvidence === 'running' ? 'deferred' : 'unverified';
  const { execution } = observation;
  const ownership = observedIssueOwnership(observation);
  const issueBusy = observation.run_mode === 'issue-run' && (ownership?.status === 'present' || activity === 'mixed'
    || execution.work_blocker === 'execution' || execution.work_disposition === 'executing');
  const restart = observation.commands.find(command => command.id === 'restart' || command.text === '/restart');
  // Runner projects localized availability text. Only this denial explicitly
  // asserts a live owner. Launch support and settled-control denials do not.
  const liveOwner = restart?.enabled === false && [
    '/restart requires no live Runner-owned execution',
    '/restart를 사용하려면 Runner 소유 실행이 모두 종료되어야 합니다',
  ].includes(restart.disabled_reason);
  if (control.activityCurrent && (liveOwner || issueBusy || executionActive(observation, activity))) return 'deferred';
  const current = control.observationFresh && !deliveryIncomplete && execution.lifecycle_state !== 'UNKNOWN';
  const settling = execution.work_blocker === 'release' || execution.work_blocker === 'post_run_action';
  // An existing reservation still requires whole-Work settlement.
  const evidence = !reserved && !settling && current && ownership?.status === 'absent'
    && execution.owned_execution_alive === false && execution.lifecycle_state
    ? control.work.restartEvidenceFor(ownership, activity === 'suspended') : control.work.restartEvidence;
  if (evidence === 'running') return 'deferred';
  if (!current || evidence === 'unverified' || ownership?.status === 'unknown' || activity === 'unknown')
    return 'unverified';
  if (reserved && settling) return 'deferred';
  return 'available';
}

type RestorationSuccess = 'context-restored';
export type RestartProblem = { state: 'failed' | 'unconfirmed' | 'restoration-failed' | 'restoration-uncertain'; detail: HubText };
export type RestartOutcome = 'pending' | 'cancelled' | 'restarted' | 'removed' | RestorationSuccess
  | RestartProblem;
export type RestartTarget = Readonly<{
  id: string;
  name: string;
  problem?: RestartProblem;
  reserve?: () => void;
  ready: () => boolean;
  revalidation?: () => string;
  restart: (blocked: () => void) => Promise<RestartOutcome>;
}>;
export type RestartScope = 'all' | 'standby';
type RestartObservation = { ready: boolean; key?: string };
type RestartItem = { id: string; name: string; target?: RestartTarget;
  state: Exclude<RestartOutcome, object> | RestartProblem['state'] | 'running' | 'cancelled'; detail?: HubText;
  waiting?: { key?: string }; wasReady?: boolean; globalRequest?: number; standbyOnly?: boolean };

function immutableDetail(detail: HubText): HubText {
  if (typeof detail === 'string') return detail;
  const values = detail.values && Object.freeze(Object.fromEntries(Object.entries(detail.values)
    .map(([key, value]) => [key, typeof value === 'object' ? immutableDetail(value) : value])));
  return Object.freeze({ key: detail.key, ...(values && { values }) });
}

// Session owners alone decide safe release and replacement.
export class RunnerRestarts {
  private items: RestartItem[] = [];
  private disposed = false;
  private scheduled = false;
  private requested = false;
  private batch = 0;
  private globalRequest = 0;
  get lastRequest() { return this.globalRequest; }
  constructor(private readonly changed: () => void) {}
  get pending() { return this.items.some(item => item.state === 'pending' || item.state === 'running'); }
  private outstanding(id: string) { return this.items.find(item => item.id === id && item.target); }
  state(id: string) { return this.outstanding(id)?.state; }
  get snapshot() {
    const count = (state: RestartItem['state']) => this.items.filter(item => item.state === state).length;
    return { batch: this.batch, requested: this.requested, total: this.items.length, pending: count('pending'), running: count('running'),
      restarted: count('restarted'), removed: count('removed'), failed: count('failed'),
      unconfirmed: count('unconfirmed'),
      contextRestored: count('context-restored'),
      restorationFailed: count('restoration-failed'), restorationUncertain: count('restoration-uncertain'),
      failures: this.items.filter(item => item.detail !== undefined).map(item => ({ name: item.name, detail: item.detail! })),
      items: Object.freeze(this.items.map(({ id, name, state, detail, globalRequest, standbyOnly }) => Object.freeze({
        ...(standbyOnly && { standbyOnly }), ...(id.startsWith('pool:') && { standby: id.slice(5) }),
        name, status: state, ...(detail !== undefined && { detail }), ...(globalRequest !== undefined && { globalRequest }),
      }))) };
  }
  request(targets: readonly RestartTarget[], scope?: RestartScope) {
    if (this.disposed || !targets.length) return false;
    const active = this.pending;
    const seen = new Set(this.items.filter(item => item.target).map(item => item.id));
    const additions: RestartItem[] = [];
    for (const target of targets) {
      if (seen.has(target.id)) continue;
      seen.add(target.id);
      if (target.problem) {
        additions.push({ id: target.id, name: target.name, state: target.problem.state,
          detail: immutableDetail(target.problem.detail) });
      } else {
        target.reserve?.();
        additions.push({ id: target.id, target, name: target.name, state: 'pending' });
      }
    }
    if (!additions.length) return false;
    if (scope) {
      const request = ++this.globalRequest;
      for (const item of additions) {
        item.globalRequest = request;
        item.standbyOnly = scope === 'standby';
      }
    }
    this.requested = true;
    if (!active) { this.batch += 1; this.items = []; }
    this.items.push(...additions);
    this.publishChange();
    return true;
  }
  cancel(id: string) {
    const item = this.outstanding(id);
    if (this.disposed || item?.state !== 'pending') return false;
    item.target = undefined;
    item.state = 'cancelled';
    this.publishChange();
    return true;
  }
  retryPending() {
    if (this.disposed || !this.pending) return false;
    for (const item of this.items) {
      if (item.state === 'pending') item.waiting = undefined;
    }
    this.observe();
    return true;
  }
  observe() {
    if (this.disposed || this.scheduled || !this.pending) return;
    this.scheduled = true;
    queueMicrotask(() => { this.scheduled = false; this.pump(); });
  }
  private publishChange() {
    this.observe();
    this.changed();
  }
  private pump() {
    if (this.disposed) return;
    for (const item of this.items) {
      const target = item.target;
      if (item.state !== 'pending' || !target) continue;
      const ready = target.ready(), observation = target.revalidation?.();
      const becameReady = item.wasReady === false && ready;
      item.wasReady = ready;
      if (!ready || item.waiting && !becameReady && observation === item.waiting.key) continue;
      item.state = 'running';
      void this.run(item, target, { ready, key: observation });
    }
  }
  private async run(item: RestartItem, target: RestartTarget, attempted: RestartObservation) {
    let blockedAt: RestartObservation | undefined;
    this.publishChange();
    try {
      const outcome = await target.restart(() => {
        blockedAt ??= { ready: target.ready(), key: target.revalidation?.() };
      });
      if (typeof outcome === 'string') item.state = outcome;
      else { item.state = outcome.state; item.detail = immutableDetail(outcome.detail); }
    }
    catch (reason) { item.state = 'failed'; item.detail = immutableDetail(errorText(reason)); }
    if (item.state === 'pending') {
      // Compare with the check that deferred, or the attempt's inputs if inspection failed.
      // Settlement can arrive before the pending outcome reaches the scheduler.
      const observed = blockedAt ?? attempted;
      item.waiting = { key: observed.key };
      item.wasReady = observed.ready;
    } else item.target = undefined;
    if (!this.disposed) this.publishChange();
  }
  dispose() { this.disposed = true; this.items.forEach(item => { item.target = undefined; }); }
}

type RestartSession = Pick<RunnerSession, 'actions' | 'restartObservation' | 'view'> & {
  readonly control: Pick<RunnerSession['control'], 'authenticatedConnection'>;
};

export function sessionRestartTarget(id: string, session: RestartSession, owns: () => boolean,
  verify: (blocked: () => void, scheduled: boolean) => Promise<boolean>, replace: () => Promise<RestartOutcome>,
  pooled?: { reusable(): boolean; reserve(): void; release(): void },
  warn?: () => Promise<boolean>): RestartTarget {
  const connection = JSON.stringify(session.control.authenticatedConnection);
  const current = () => connection === JSON.stringify(session.control.authenticatedConnection);
  let scheduled = false;
  const decision = (): RestartDecision => {
    if (!current() && (pooled || session.control.authenticatedConnection)) return 'unavailable';
    const state = scheduled ? session.actions.reservedRestart : session.actions.restart;
    if (state === 'deferred') scheduled = true;
    return state === 'available' && pooled && !pooled.reusable() ? 'blocked' : state;
  };
  const initial = decision();
  const admitted = initial === 'available' || initial === 'deferred' || initial === 'unverified' && !!warn;
  const problem: RestartProblem = { state: 'unconfirmed', detail: msg('restart.unavailable') };
  const unconfirmed = () => {
    pooled?.release();
    return problem;
  };
  return { id, name: session.view.name || 'Runner',
    problem: admitted ? undefined : problem, reserve: pooled?.reserve,
    ready: () => {
      if (!owns()) return true;
      const state = decision();
      return state !== 'deferred' && !(scheduled && state === 'unverified');
    },
    revalidation: () => JSON.stringify([owns(), current(), session.restartObservation]),
    restart: async blocked => {
      if (!owns()) return 'removed';
      if (!admitted) return unconfirmed();
      const check = () => {
        if (!owns()) return 'removed';
        const state = decision();
        if (state === 'deferred' || scheduled && state === 'unverified') { blocked(); return 'pending'; }
        if (state !== 'available' && !(warn && state === 'unverified')) return unconfirmed();
      };
      const before = check();
      if (before) return before;
      let verified = false;
      let interrupted = false;
      try { verified = await verify(() => { interrupted = true; blocked(); }, scheduled); }
      catch { verified = false; }
      const after = check();
      if (after) return after;
      if (!verified && interrupted) return 'pending';
      if (!verified || decision() === 'unverified') {
        if (!warn || scheduled) return unconfirmed();
        const proceed = await warn();
        if (!owns()) return 'removed';
        if (!proceed) return 'cancelled';
        const final = check();
        if (final) return final;
      }
      return replace();
    },
  };
}

// Bind the restart queue to visible tabs and the pool's independent spare targets.
export class RunnerSessionRestarts {
  private readonly queue: RunnerRestarts;

  private readonly warnings = new Map<string, { name: string; answer: (accepted: boolean) => void }>();
  get warning() { return this.warnings.values().next().value; }

  constructor(private readonly changed: () => void,
    private readonly sessions: ReadonlyMap<string, RunnerSession>,
    private readonly disposed: () => boolean,
    private readonly spares: Pick<RunnerPool, 'restartTargets'>,
    private readonly replacement: Pick<RunnerReplacement, 'replace' | 'recover' | 'stop' | 'start'>,
  ) {
    this.queue = new RunnerRestarts(changed);
  }

  get snapshot() { return this.queue.snapshot; }
  get lastRequest() { return this.queue.lastRequest; }
  observe(id?: string) {
    for (const [tab, warning] of this.warnings) {
      if (!this.sessions.has(tab)) warning.answer(false);
    }
    if (id === undefined || this.queue.state(id) === 'pending') this.queue.observe();
  }
  dispose() {
    this.queue.dispose();
    for (const warning of this.warnings.values()) warning.answer(false);
  }

  private readonly changing = new Map<string, RunnerSession>();
  stopping(session: RunnerSession) {
    return !session.stopped && this.changing.get(session.view.id) === session;
  }
  canChangeProcess(session: RunnerSession) {
    const id = session.view.id;
    return !this.disposed() && this.sessions.get(id) === session && !this.changing.has(id)
      && !this.queue.state(id) && (session.stopped || session.canStop);
  }
  async changeProcess(session: RunnerSession) {
    if (!this.canChangeProcess(session)) return;
    const id = session.view.id;
    this.changing.set(id, session);
    this.changed();
    try {
      if (session.stopped) await this.replacement.start(session);
      else await this.replacement.stop(session);
    } catch (reason) {
      this.sessions.get(id)?.showDiagnostic(errorText(reason));
    } finally {
      this.changing.delete(id);
      if (!this.disposed()) this.changed();
    }
  }
  recover(id: string) {
    this.replacement.recover(id, () => this.changing.has(id) || this.state(id) === 'running');
  }

  restartAll(scope: RestartScope = 'all') {
    if (this.disposed()) return false;
    const wasPending = scope === 'all' && this.queue.pending;
    const targets = scope === 'all'
      ? [...this.sessions].filter(([id, session]) => !session.stopped && !this.changing.has(id))
        .map(([id, session]) => this.restartTarget(id, session)) : [];
    targets.push(...this.spares.restartTargets());
    const added = this.queue.request(targets, scope);
    return wasPending ? this.queue.retryPending() || added : added;
  }
  state(id: string) {
    const reserved = this.queue.state(id);
    if (this.changing.has(id)) return 'unavailable';
    if (reserved === 'pending' || reserved === 'running') return reserved;
    const session = this.sessions.get(id);
    if (session?.recoveringCrash) return 'running';
    const decision = session?.actions.restart;
    return decision === 'available' || decision === 'unverified' ? 'ready' : decision;
  }
  restart(id: string) {
    const session = this.sessions.get(id);
    const state = this.state(id);
    return !!session && (state === 'ready' || state === 'deferred')
      && this.queue.request([this.restartTarget(id, session)]);
  }
  cancel(id: string) { return this.queue.cancel(id); }

  private restartTarget(id: string, session: RunnerSession): RestartTarget {
    const owns = () => !this.disposed() && this.sessions.get(id) === session;
    return sessionRestartTarget(id, session, owns, async (blocked, scheduled) => {
      const verified = await session.verifyRestart(blocked, scheduled);
      if (owns() && session.control.authenticatedConnection && session.actions.restart !== 'deferred')
        await session.control.recovery.refreshConnected();
      return verified;
    }, () => this.replacement.replace(id, session), undefined, () => new Promise(resolve => {
      const answer = (accepted: boolean) => {
        if (this.warnings.get(id)?.answer !== answer) return;
        this.warnings.delete(id);
        resolve(accepted);
        if (!this.disposed()) this.changed();
      };
      this.warnings.set(id, { name: session.view.name, answer });
      this.changed();
    }));
  }
}
