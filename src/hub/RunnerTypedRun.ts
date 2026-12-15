import { msg, type HubText } from './i18n';
import type { RunnerStatusNotifications } from './RunnerStatusNotifications';
import { runnerOwnsPresentation } from './runnerSubmission';
import type { ControlSnapshot } from './runnerControl';
import { record, type ConfigIdentity, type FeatureAdmission } from './runnerConfigContract';
import { isRunObservation, isRunReceipt, supportsRun, type RunObservation, type RunRequest } from './runnerRunContract';

type Settlement =
  | { state: 'accepted' }
  | { state: 'not-sent' | 'rejected' | 'unknown'; detail: HubText };

type Attempt = {
  design?: boolean;
  reconciled?: boolean;
  returned?: RunObservation;
  settlement?: Settlement;
  presentationDisposition?: unknown;
  identity: ConfigIdentity;
  admission?: Extract<FeatureAdmission, { state: 'submitted' }>;
  timer?: ReturnType<typeof setTimeout>;
};

export class RunnerTypedRun {
  private readonly observations = new Map<number, RunObservation>();
  private connection?: number;
  private runSubscription?: number;
  private needsReconciliation = false;
  observation(id: number) { return this.observations.get(id); }
  async reconcile(id: number) {
    const { session, snapshot, closing } = this.current();
    if (session && !closing && supportsRun(snapshot.features?.run, 'run.status'))
      await this.invoke(session, { operation: 'run.status', api_version: 1, invocation_request_id: id });
  }
  get observedRuns() { return this.observations.values(); }
  startedIssue(issueId: string) {
    let latest: RunObservation | undefined;
    for (const run of this.observations.values()) {
      if (run.initiation_status === 'started' && run.issue_run_id === issueId
        && (!latest || run.invocation_request_id > latest.invocation_request_id)) latest = run;
    }
    return latest;
  }
  receive(value: unknown, pushed = true) {
    if (!record(value) || !isRunObservation(value, Number(value.invocation_request_id))
      || pushed && value.revision === undefined) return;
    const id = value.invocation_request_id;
    const previous = this.observations.get(id);
    if (previous?.revision !== undefined && previous.revision >= (value.revision ?? 0)) return;
    this.observations.set(id, value);
    const attempt = this.latest;
    if (attempt?.design && attempt.admission?.id === id && value.dispatch_status === 'returned'
      && attempt.identity.generation === this.current().snapshot.features?.generation)
      attempt.returned = value;
  }
  private readonly attempts = new Set<Attempt>();
  private latest?: Attempt;
  get designRun() {
    const attempt = this.latest;
    if (!attempt?.design || !attempt.admission || attempt.identity.generation !== this.current().snapshot.features?.generation) return;
    return attempt.returned ?? this.observation(attempt.admission.id);
  }
  get designPending() {
    const attempt = this.latest;
    if (!attempt?.design || attempt.settlement?.state === 'not-sent' || attempt.settlement?.state === 'rejected') return false;
    if (attempt.returned && !attempt.returned.outcome_unknown) return false;
    const run = this.designRun;
    return !run || run.dispatch_status !== 'returned' || run.outcome_unknown;
  }
  get settlement() { return this.latest?.settlement; }
  get pending() { return [...this.attempts].some(attempt => !attempt.settlement); }
  get uncertain() { return [...this.attempts].some(attempt => attempt.settlement?.state === 'unknown'); }

  constructor(
    private readonly current: () => { session?: string; snapshot: ControlSnapshot; closing?: boolean },
    private readonly invoke: (id: string, request: RunRequest, ticket?: string) => Promise<FeatureAdmission>,
    private readonly completionMs: number,
    private readonly changed: () => void,
  ) {}

  async submit(identity: ConfigIdentity, text: string, ticket?: string) {
    const attempt: Attempt = { identity, design: this.current().snapshot.observation?.run_mode === 'design-run' };
    this.latest = attempt;
    this.attempts.add(attempt);
    attempt.timer = setTimeout(() => this.unknown(attempt), this.completionMs);
    this.changed();
    try {
      const admission = await this.invoke(identity.session,
        { operation: 'run.invoke', api_version: 1, ...(text.length ? { text } : {}) }, ticket);
      if (admission.state === 'not-sent') {
        this.finish(attempt, { state: 'not-sent', detail: msg('runtime.entry.unsent', { reason: admission.detail }) });
      } else if (admission.state !== 'submitted' || admission.generation !== identity.generation) {
        this.unknown(attempt);
      } else {
        attempt.admission = admission;
        this.observe();
      }
    } catch {
      this.unknown(attempt);
    }
    return attempt;
  }

  observe() {
    const { session, snapshot, closing } = this.current();
    if (this.connection !== snapshot.presentationGeneration) {
      this.connection = snapshot.presentationGeneration;
      if (this.latest?.design) this.latest.reconciled = false;
      this.observations.clear();
      this.runSubscription = undefined;
      this.needsReconciliation = false;
    }
    for (const result of snapshot.features?.results ?? [])
      if (result.feature === 'run' && result.state === 'accepted' && result.phase === 'completed' && record(result.reply)
        && (result.operation === 'run.status' || isRunReceipt(result.reply, result.id))) this.receive(result.reply.run, false);
    const subscription = !snapshot.deliveryIncomplete && snapshot.coverage?.includes('run.changed')
      ? snapshot.subscription ?? undefined : undefined;
    if (this.runSubscription !== undefined && subscription !== this.runSubscription) {
      this.needsReconciliation = true;
      if (this.latest?.design) this.latest.reconciled = false;
    }
    this.runSubscription = subscription;
    if (this.needsReconciliation && !closing && subscription !== undefined && session
      && supportsRun(snapshot.features?.run, 'run.status')) {
      this.needsReconciliation = false;
      // Reconcile only outstanding invocation identities when authenticated event coverage returns.
      for (const run of this.observations.values()) {
        if (run.initiation_status !== 'started' || run.lifecycle_terminal || run.design) continue;
        void this.invoke(session, { operation: 'run.status', api_version: 1,
          invocation_request_id: run.invocation_request_id }).catch(() => {});
      }
    }
    for (const attempt of this.attempts) {
      if (session !== attempt.identity.session || snapshot.features?.generation !== attempt.identity.generation) {
        this.unknown(attempt);
        continue;
      }
      this.observeAttempt(attempt, snapshot);
      if (attempt.design && attempt.admission && attempt === this.latest && !closing && snapshot.state === 'ready'
        && !this.needsReconciliation && !snapshot.deliveryIncomplete && attempt.settlement && this.designPending && !attempt.reconciled) {
        attempt.reconciled = true;
        void this.reconcile(attempt.admission.id).catch(() => {});
      }
    }
  }

  presentInitiations(notifications: RunnerStatusNotifications) {
    const { snapshot } = this.current();
    for (const attempt of this.attempts) {
      if (attempt.settlement?.state !== 'accepted') continue;
      const connected = attempt.identity.generation === snapshot.features?.generation;
      const id = attempt.admission?.id;
      const run = connected && id !== undefined ? this.observation(id) : undefined;
      if (attempt.design && connected && (!run || run.initiation_status === 'pending')) continue;
      if (attempt.design && run?.dispatch_status === 'returned') attempt.returned = run;
      if (connected && snapshot.state !== 'disconnected' && (!run || run.initiation_status === 'pending')) continue;
      this.attempts.delete(attempt);
      if (!run || run.initiation_status === 'pending' || run.outcome_unknown) {
        notifications.publish({}, { text: msg('runtime.session.runStartUnconfirmed'), tone: 'warning' });
      } else if (run.initiation_status === 'not_started' && !(attempt.design && run.user_input_required) && !(run.owner_status === 'SUCCESS' && run.role_id && run.session_state)
        && !runnerOwnsPresentation(run.presentation_disposition)) {
        notifications.publish({}, {
          text: msg('runtime.session.runNotStarted'), status: run.code || run.owner_status,
        }, undefined, () => {
          const latest = this.observation(run.invocation_request_id);
          return attempt.identity.generation === this.current().snapshot.features?.generation
            && latest?.initiation_status === 'not_started' && latest.code === run.code
            && latest.owner_status === run.owner_status && runnerOwnsPresentation(latest.presentation_disposition);
        });
      }
    }
  }

  private observeAttempt(attempt: Attempt, snapshot: ControlSnapshot) {
    if (attempt.settlement?.state === 'accepted') return;
    if (attempt.settlement?.state === 'unknown' && attempt.admission && this.observation(attempt.admission.id)) {
      this.finish(attempt, { state: 'accepted' });
      return;
    }
    const result = snapshot.features?.results.find(result => result.id === attempt.admission?.id
      && result.feature === 'run' && result.operation === 'run.invoke');
    if (result?.state === 'not-sent') {
      this.finish(attempt, { state: 'not-sent', detail: msg('runtime.entry.unsent', { reason: result.code || '' }) });
    } else if (result?.state === 'accepted' && result.phase === 'completed' && isRunReceipt(result.reply, result.id)) {
      this.finish(attempt, { state: 'accepted' });
    } else if ((result?.state === 'rejected' || result?.state === 'failure')
      && record(result.reply) && result.reply.outcome_unknown === false) {
      attempt.presentationDisposition = result.presentation_disposition;
      this.finish(attempt, { state: 'rejected', detail: msg('work.rejected', { code: [result.code, result.reply.reason].filter(Boolean).join(' · ') }) });
    } else if (snapshot.state === 'disconnected' || result?.state === 'outcome-unknown'
      || result?.phase === 'completed') {
      this.unknown(attempt);
    }
  }

  private unknown(attempt: Attempt) {
    if (!attempt.settlement) this.finish(attempt, { state: 'unknown', detail: msg('runtime.session.deliveryUnknown') });
  }

  private finish(attempt: Attempt, settlement: Settlement) {
    clearTimeout(attempt.timer);
    attempt.settlement = settlement;
    if (settlement.state !== 'unknown' && settlement.state !== 'accepted') this.attempts.delete(attempt);
    this.changed();
  }
}
