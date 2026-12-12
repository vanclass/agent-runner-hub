import { msg, type HubText } from './i18n';
import { recoveryDetail, type RunnerRecovery } from './RunnerRecovery';
import { same, record, type DetachRequest, type DetachSelection, type FeatureResult } from './runnerConfigContract';
import { controlTiming, submitRunnerFeature, type AuthenticatedRunnerConnection, type RunnerControlConnection } from './runnerControlTransport';
import type { ExportSelection } from './workloadManagement';

export type DetachInspection = Readonly<{ connection: AuthenticatedRunnerConnection; selection: DetachSelection }>;
type DetachDelivery = { result: FeatureResult } | { state: 'not-sent' | 'unknown'; detail?: HubText; recoveryFailure?: true };
export function detachOutcome(delivery: DetachDelivery, selection: DetachSelection) {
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
  private detachInspection?: { connection: AuthenticatedRunnerConnection; serial?: number; pending: boolean;
    read: Promise<DetachInspection | undefined> };
  private detachPending = false;
  private uncertainDetach?: DetachInspection;

  constructor(private readonly connection: Pick<RunnerControlConnection, 'snapshot' | 'sessionId' | 'authenticated' | 'when'>,
    private readonly recovery: RunnerRecovery) {}

  get unsettled() { return this.detachPending || !!this.uncertainDetach; }

  get detachConnection(): AuthenticatedRunnerConnection | undefined {
    const { features, observation } = this.connection.snapshot;
    const capability = features?.workloadDetach;
    if (capability?.version !== 1
      || !capability.operations.includes('workload.detach.inspect') || !capability.operations.includes('workload.detach')
      || !capability.run_modes.some(mode => mode === observation?.run_mode
        && (mode === 'task-run' || mode === 'issue-run'))) return;
    return this.connection.authenticated;
  }
  canDetachInspected(inspection: DetachInspection) {
    return !this.detachPending && !this.recovery.busy && same(this.detachConnection, inspection.connection)
      && this.connection.snapshot.observation?.run_mode === inspection.selection.run_mode
      && !same(inspection, this.uncertainDetach);
  }
  inspectDetach(): Promise<DetachInspection | undefined> {
    const connection = this.detachConnection;
    if (!connection || this.detachPending) return Promise.resolve(undefined);
    const serial = this.connection.snapshot.observationSerial, prior = this.detachInspection;
    if (prior && same(prior.connection, connection) && (prior.pending || prior.serial === serial)) return prior.read;
    const observation = this.connection.snapshot.observation;
    const entry = { connection, serial, pending: true, read: this.readDetach(connection) };
    this.detachInspection = entry;
    void entry.read.finally(() => {
      entry.pending = false;
      if (same(observation, this.connection.snapshot.observation)) entry.serial = this.connection.snapshot.observationSerial;
    });
    return entry.read;
  }
  private async readDetach(connection: AuthenticatedRunnerConnection): Promise<DetachInspection | undefined> {
    const uncertain = this.uncertainDetach;
    const delivery = await this.sendDetachFeature(connection, { operation: 'workload.detach.inspect' });
    const result = 'result' in delivery ? delivery.result : undefined;
    if (result?.phase !== 'completed' || result.state !== 'accepted' || !record(result.reply)
      || result.reply.outcome_unknown !== false) {
      if (this.detachInspection?.connection === connection) this.detachInspection = undefined;
      return;
    }
    const selection = result.reply.selection;
    if (result.reply.available !== true || !record(selection)
      || !['task-run', 'issue-run'].includes(String(selection.run_mode))
      || selection.run_mode !== this.connection.snapshot.observation?.run_mode
      || typeof selection.workload_id !== 'string' || !selection.workload_id
      || typeof selection.claim_id !== 'string' || !selection.claim_id
      || Object.keys(selection).length !== 3 || !same(this.detachConnection, connection)) return;
    const inspected = { connection, selection: Object.freeze(selection) as DetachSelection };
    if (!this.detachPending && this.uncertainDetach === uncertain && same(inspected, uncertain))
      this.uncertainDetach = undefined;
    if (this.canDetachInspected(inspected)) return inspected;
  }
  async detach(inspection: DetachInspection, recent?: ExportSelection): Promise<DetachDelivery> {
    if (!this.canDetachInspected(inspection)) return { state: 'not-sent', detail: msg('tabMenu.detachStale') };
    this.detachPending = true;
    this.detachInspection = undefined;
    try {
      const { connection, selection } = inspection;
      let delivery: DetachDelivery = { state: 'not-sent', detail: msg('tabMenu.detachStale') };
      const current = () => same(this.connection.authenticated, connection);
      const started = await this.recovery.release(selection, current, async () => {
        if (!same(this.detachConnection, connection)) return 'rejected';
        delivery = await this.sendDetachFeature(connection, { operation: 'workload.detach', selection });
        const outcome = detachOutcome(delivery, selection);
        if (outcome === 'unknown') this.uncertainDetach = inspection;
        return outcome;
      }, recent);
      if (!started && this.recovery.code === 'RECOVERY_SAVE_FAILED')
        return { state: 'not-sent', detail: recoveryDetail(this.recovery.failure), recoveryFailure: true };
      return delivery;
    } finally { this.detachPending = false; }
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
      return result ? { result } : { state: 'unknown' };
    } catch { return { state: 'unknown' }; }
  }
  restoreDetachInspection(inspection: DetachInspection) {
    if (inspection === this.uncertainDetach) {
      this.uncertainDetach = undefined;
      this.detachInspection = undefined;
    }
  }
}
