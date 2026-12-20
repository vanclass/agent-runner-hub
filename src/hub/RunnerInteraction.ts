import { transportDetail, type InteractionRequest } from './runnerConfigContract';
import { controlTiming, submitRunnerFeature, type RunnerControlConnection } from './runnerControlTransport';

export class RunnerInteraction {
  constructor(private readonly connection: Pick<RunnerControlConnection, 'snapshot' | 'sessionId' | 'stopped' | 'tabClosing' | 'when'>) {}

  async request(request: InteractionRequest) {
    const id = this.connection.sessionId, generation = this.connection.snapshot.features?.generation;
    if (this.connection.stopped || this.connection.tabClosing || !id || !generation || !this.connection.snapshot.features?.interaction)
      return { state: 'not-sent', code: 'INTERACTION_UNAVAILABLE', reply: undefined };
    const unavailable = { state: 'outcome-unknown' as const, detail: 'INTERACTION_RECEIPT_UNAVAILABLE' };
    const admission = await submitRunnerFeature(id, 'interaction', { ...request, api_version: 1 })
      .catch(reason => ({ ...unavailable, detail: transportDetail(request.operation, reason) }));
    if (admission.state !== 'submitted') return { state: admission.state, code: admission.detail, reply: undefined };
    if (admission.generation !== generation) return { state: unavailable.state, code: unavailable.detail, reply: undefined };
    const result = await this.connection.when(() => {
      if (this.connection.sessionId !== id || this.connection.snapshot.features?.generation !== generation) return false as const;
      const receipt = this.connection.snapshot.features.results.find(r => r.id === admission.id
        && r.feature === 'interaction' && r.operation === request.operation);
      if (receipt && (receipt.phase === 'completed' || ['rejected', 'failure', 'outcome-unknown', 'not-sent'].includes(receipt.state)))
        return receipt;
    }, controlTiming.completionMs);
    return result || { state: unavailable.state, code: unavailable.detail, reply: undefined };
  }
}
