import { msg, type HubText } from './i18n';
import { recoveryDetail, workReference, type RunnerRecovery } from './RunnerRecovery';
import { same, record, transportDetail, workloadDetail, type DetachRequest, type DetachSelection, type FeatureResult } from './runnerConfigContract';
import { controlTiming, submitRunnerFeature, type AuthenticatedRunnerConnection, type RunnerControlConnection } from './runnerControlTransport';
import type { ExportSelection } from './workloadManagement';

export type DetachInspection = Readonly<{ connection: AuthenticatedRunnerConnection; selection: DetachSelection;
  key: string; reconcile: boolean }>;
export type DetachDecision = { kind: 'eligible'; inspection: DetachInspection; detail?: HubText }
  | { kind: 'failed' | 'unavailable'; detail: HubText };

type DetachDelivery = { result: FeatureResult } | { state: 'not-sent' | 'unknown'; requestId?: number; detail?: HubText; recoveryFailure?: true };
function detachOutcome(delivery: DetachDelivery, selection: DetachSelection) {
  if (!('result' in delivery)) return delivery.state === 'not-sent' ? 'rejected' : 'unknown';
  const { result } = delivery;
  const reply = record(result.reply) ? result.reply : undefined;
  if (result.phase === 'completed' && reply?.outcome_unknown === false && same(reply.selection, selection)) {
    if (result.state === 'accepted' && reply.detach_status === 'detached' && reply.owner_status === 'SUCCESS')
      return 'detached';
    if (reply.detach_status === 'not_detached') return 'rejected';
  }
  return result.admission === 'rejected' || result.state === 'not-sent' ? 'rejected' : 'unknown';
}

export class RunnerDetach {
  private detachInspection?: { key: string; read: Promise<DetachDecision> };
  private detachPending = false;
  private uncertainDetach?: DetachInspection;

  constructor(private readonly connection: Pick<RunnerControlConnection, 'snapshot' | 'sessionId' | 'authenticated' | 'when'>,
    private readonly recovery: RunnerRecovery, private readonly blocked: () => boolean, private readonly changed: () => void) {}

  get reference() {
    const candidate = this.recovery.lastDetached;
    return this.recovery.connectedReference ?? workReference(this.recovery.saved?.reference)
      ?? (candidate?.state === 'detaching' || this.connection.snapshot.observation?.execution.recovery_supervision_active
        ? candidate?.reference : undefined);
  }
  get applicable() {
    const { observation } = this.connection.snapshot;
    const mode = observation?.run_mode;
    return (mode === 'task-run' || mode === 'issue-run') && (this.reference?.family === mode
      || observation?.execution.task_authority_retained === true
      || mode === 'issue-run' && !!observation?.issue_run_execution?.issue_run_id);
  }
  get key() {
    const connection = this.detachConnection;
    const { observation, activity, subscription, observationCurrent, deliveryIncomplete } = this.connection.snapshot;
    if (!connection || !this.applicable || !observationCurrent || deliveryIncomplete || this.recovery.awaitingReceipt) return;
    return JSON.stringify([connection, subscription, this.reference, activity, observation?.execution,
      observation?.attention, observation?.auto_resume, observation?.issue_run_execution,
      observation?.task_operations ?? this.connection.snapshot.task_operations, this.blocked()]);
  }

  get pending() { return this.detachPending; }
  get unsettled() {
    return this.detachPending || this.recovery.lastDetached?.state === 'detaching';
  }

  get detachConnection(): AuthenticatedRunnerConnection | undefined {
    const { features, observation } = this.connection.snapshot;
    const capability = features?.workloadDetach;
    if (capability?.version !== 1
      || !capability.operations.includes('workload.detach.inspect') || !capability.operations.includes('workload.detach')
      || !capability.run_modes.some(mode => mode === observation?.run_mode
        && (mode === 'task-run' || mode === 'issue-run'))) return;
    return this.connection.authenticated;
  }
  private matches({ key, selection, reconcile }: DetachInspection) {
    const ref = this.reference;
    if (key !== this.key || ref?.family !== selection.run_mode) return false;
    const id = ref.family === 'task-run' ? ref.task_workload_id : ref.issue_run_id;
    return id === selection.workload_id && (!reconcile || !this.uncertainDetach
      || this.uncertainDetach.selection.workload_id !== id
      || same(selection, this.uncertainDetach.selection));
  }
  canDetachInspected(inspection: DetachInspection) {
    return !this.detachPending && !this.recovery.busy && !this.blocked() && this.matches(inspection);
  }
  inspectDetach(): Promise<DetachDecision | undefined> {
    const connection = this.detachConnection, key = this.key;
    if (!connection || !key || this.detachPending) return Promise.resolve(undefined);
    if (this.detachInspection?.key === key) return this.detachInspection.read;
    const read = this.readDetach(connection, key);
    this.detachInspection = { key, read };
    return read;
  }
  invalidate() { this.detachInspection = undefined; }
  observe() {
    if (!this.detachPending && (this.recovery.lastDetached?.state !== 'detaching'
      || !same(this.uncertainDetach?.connection, this.connection.authenticated))) this.uncertainDetach = undefined;
    if (this.detachInspection && this.detachInspection.key !== this.key) this.invalidate();
  }
  private async readDetach(connection: AuthenticatedRunnerConnection, key: string): Promise<DetachDecision> {
    const delivery = await this.sendDetachFeature(connection, { operation: 'workload.detach.inspect' });
    const result = 'result' in delivery ? delivery.result : undefined;
    const reply = record(result?.reply) ? result.reply : undefined;
    const detail = result ? workloadDetail(result) : 'detail' in delivery ? delivery.detail : undefined;
    const failed = { kind: 'failed' as const, detail: detail || 'DETACH_INSPECTION_FAILED' };
    if (result?.phase !== 'completed' || result.state !== 'accepted' || typeof reply?.outcome_unknown !== 'boolean')
      return failed;
    if (reply.available === false) return { kind: 'unavailable', detail: detail || msg('tabMenu.detachUnavailable') };
    const selection = reply.selection;
    if (reply.available !== true || !record(selection) || Object.keys(selection).length !== 3
      || selection.run_mode !== this.connection.snapshot.observation?.run_mode
      || typeof selection.workload_id !== 'string' || !selection.workload_id
      || typeof selection.claim_id !== 'string' || !selection.claim_id) return failed;
    const inspection = { connection, selection: Object.freeze(selection) as DetachSelection,
      reconcile: reply.outcome_unknown, key };
    if (!this.matches(inspection)) return { kind: 'failed', detail: msg('tabMenu.detachStale') };
    return { kind: 'eligible', inspection, detail };
  }
  async detach(inspection: DetachInspection, recent?: ExportSelection):
    Promise<{ delivery: DetachDelivery; outcome: ReturnType<typeof detachOutcome> }> {
    let delivery: DetachDelivery = { state: 'not-sent', detail: msg('tabMenu.detachStale') };
    let outcome: ReturnType<typeof detachOutcome> = 'rejected';
    if (!this.canDetachInspected(inspection)) return { delivery, outcome };
    this.detachPending = true;
    this.detachInspection = undefined;
    try {
      const { connection, selection } = inspection;
      const current = () => same(this.connection.authenticated, connection);
      const started = await this.recovery.release(selection, current, async () => {
        // The opaque claim has no expiry signal in the observation stream.
        const checked = await this.readDetach(connection, inspection.key);
        if (checked.kind !== 'eligible' || !same(checked.inspection, inspection) || !this.matches(inspection)
          || this.blocked() || !inspection.reconcile && !same(this.recovery.connectedReference, this.reference)) {
          delivery = { state: 'not-sent', detail: checked.kind === 'eligible' ? msg('tabMenu.detachStale') : checked.detail };
          return 'rejected';
        }
        delivery = await this.sendDetachFeature(connection, { operation: 'workload.detach', selection });
        outcome = detachOutcome(delivery, selection);
        this.uncertainDetach = outcome === 'unknown' ? inspection : undefined;
        const id = 'result' in delivery ? delivery.result.id : delivery.requestId;
        if (outcome !== 'unknown' || id === undefined
          || 'result' in delivery && delivery.result.phase === 'completed') return outcome;
        return (results: readonly FeatureResult[]) => {
          const result = results.find(r => r.id === id && r.feature === 'workload_detach'
            && r.operation === 'workload.detach');
          if (!result) return;
          const late = detachOutcome({ result }, selection);
          if (late !== 'unknown' || result.phase === 'completed') return late;
        };
      }, recent, inspection.reconcile);
      if (!started && this.recovery.code === 'RECOVERY_SAVE_FAILED')
        delivery = { state: 'not-sent', detail: recoveryDetail(this.recovery.failure), recoveryFailure: true };
      return { delivery, outcome };
    } finally { this.detachPending = false; this.changed(); }
  }
  private async sendDetachFeature(connection: AuthenticatedRunnerConnection, request: DetachRequest): Promise<DetachDelivery> {
    try {
      const admission = await submitRunnerFeature(connection.id, 'workload_detach', {
        ...request, api_version: 1, connection_generation: connection.connectionGeneration,
      });
      if (admission.state !== 'submitted')
        return { state: admission.state === 'not-sent' ? 'not-sent' : 'unknown', detail: admission.detail };
      if (admission.generation !== connection.generation) return { state: 'unknown' };
      const result = await this.connection.when(() => {
        const { features, runnerSessionId, presentationGeneration } = this.connection.snapshot;
        if (this.connection.sessionId !== connection.id || features?.generation !== connection.generation
          || runnerSessionId !== connection.runnerSessionId || presentationGeneration !== connection.connectionGeneration)
          return false as const;
        return features.results.find(r => r.id === admission.id && r.feature === 'workload_detach'
          && r.operation === request.operation && ['accepted', 'rejected', 'failure', 'outcome-unknown', 'not-sent'].includes(r.state));
      }, controlTiming.completionMs);
      return result ? { result } : { state: 'unknown', requestId: admission.id };
    } catch (reason) { return { state: 'unknown', detail: transportDetail(request.operation, reason) }; }
  }
}
