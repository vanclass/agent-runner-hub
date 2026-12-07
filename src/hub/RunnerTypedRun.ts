import { msg, type HubText } from './i18n';
import type { ControlSnapshot } from './runnerControl';
import { record, type ConfigIdentity, type FeatureAdmission } from './runnerConfigContract';
import { isRunObservation, isRunReceipt, supportsRun, type RunObservation, type RunRequest } from './runnerRunContract';

// Match native slash-command admission when typed Run uses feature transport.
export const slashCommandMaxBytes = 4096;

type Settlement =
  | { state: 'accepted' }
  | { state: 'not-sent' | 'rejected' | 'unknown'; detail: HubText };

type Attempt = {
  settlement?: Settlement;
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
  }
  private readonly attempts = new Set<Attempt>();
  private latest?: Attempt;
  get settlement() { return this.latest?.settlement; }
  get pending() { return [...this.attempts].some(attempt => !attempt.settlement); }
  get uncertain() { return [...this.attempts].some(attempt => attempt.settlement?.state === 'unknown'); }

  constructor(
    private readonly current: () => { session?: string; snapshot: ControlSnapshot; closing?: boolean },
    private readonly invoke: (id: string, request: RunRequest) => Promise<FeatureAdmission>,
    private readonly completionMs: number,
    private readonly changed: () => void,
  ) {}

  async submit(identity: ConfigIdentity, draft: string, text: string) {
    const attempt: Attempt = { identity };
    this.latest = attempt;
    if (new TextEncoder().encode(draft).length > slashCommandMaxBytes) {
      this.finish(attempt, { state: 'not-sent',
        detail: msg('runtime.control.slashCommandTooLong', { maxBytes: slashCommandMaxBytes }) });
      return attempt;
    }
    this.attempts.add(attempt);
    attempt.timer = setTimeout(() => this.unknown(attempt), this.completionMs);
    this.changed();
    try {
      const admission = await this.invoke(identity.session,
        { operation: 'run.invoke', api_version: 1, ...(text.length ? { text } : {}) });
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
      this.observations.clear();
      this.runSubscription = undefined;
      this.needsReconciliation = false;
    }
    for (const result of snapshot.features?.results ?? [])
      if (result.feature === 'run' && result.state === 'accepted' && result.phase === 'completed' && record(result.reply)
        && (result.operation === 'run.status' || isRunReceipt(result.reply, result.id))) this.receive(result.reply.run, false);
    const subscription = !snapshot.deliveryIncomplete && snapshot.coverage?.includes('run.changed')
      ? snapshot.subscription ?? undefined : undefined;
    if (this.runSubscription !== undefined && subscription !== this.runSubscription) this.needsReconciliation = true;
    this.runSubscription = subscription;
    if (this.needsReconciliation && !closing && subscription !== undefined && session
      && supportsRun(snapshot.features?.run, 'run.status')) {
      this.needsReconciliation = false;
      // Reconcile only outstanding invocation identities when authenticated event coverage returns.
      for (const run of this.observations.values()) {
        if (run.initiation_status !== 'started' || run.lifecycle_terminal) continue;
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
    }
  }

  private observeAttempt(attempt: Attempt, snapshot: ControlSnapshot) {
    const result = snapshot.features?.results.find(result => result.id === attempt.admission?.id
      && result.feature === 'run' && result.operation === 'run.invoke');
    if (result?.state === 'not-sent') {
      this.finish(attempt, { state: 'not-sent', detail: msg('runtime.entry.unsent', { reason: result.code || '' }) });
    } else if (result?.state === 'accepted' && result.phase === 'completed' && isRunReceipt(result.reply, result.id)) {
      this.finish(attempt, { state: 'accepted' });
    } else if ((result?.state === 'rejected' || result?.state === 'failure')
      && record(result.reply) && result.reply.outcome_unknown === false) {
      this.finish(attempt, { state: 'rejected', detail: msg('work.rejected', { code: result.code || '' }) });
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
    if (settlement.state !== 'unknown') this.attempts.delete(attempt);
    this.changed();
  }
}
