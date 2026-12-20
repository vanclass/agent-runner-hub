import { transportDetail, featureDetail, type FeatureResult, sameInstallation } from './runnerConfigContract';
import { refreshUsage, type AccountIdentity, type UsageOperation, type UsageReply, type UsageRequest } from './accountUsageContract';
import { controlTiming, submitRunnerFeature, type RunnerControlConnection } from './runnerControlTransport';

export class RunnerAccountUsage {
  constructor(private readonly connection: Pick<RunnerControlConnection,
    'snapshot' | 'sessionId' | 'availableSession' | 'subscribe' | 'when'>,
    private readonly observeAccountUsage?: (payload: unknown) => void) {}

  receive(payload: unknown) { this.observeAccountUsage?.(payload); }

  supportsAccountUsage(root: string, account: AccountIdentity, ...operations: UsageOperation[]) {
    const { features } = this.connection.snapshot;
    const capability = features?.accountUsage;
    return !!this.connection.availableSession
      && !!features?.runnerRoot && sameInstallation(features.runnerRoot, root) && capability?.version === 1
      && operations.every(operation => capability.operations.includes(operation)
        && (operation === refreshUsage ? capability.refresh_providers
          : account.agent_id === 'codex' ? capability.reset_credit_providers : []).includes(account.agent_id));
  }
  async accountUsage(request: UsageRequest, root: string): Promise<{
    state: FeatureResult['state']; reply?: UsageReply; code?: string | null;
  }> {
    if (!this.supportsAccountUsage(root, request.account, request.operation)) return { state: 'not-sent' };
    const id = this.connection.sessionId, generation = this.connection.snapshot.features?.generation;
    const unknown = { state: 'outcome-unknown' } as const;
    const settled = new Map<number, FeatureResult>();
    const current = () => this.connection.sessionId === id && this.connection.snapshot.features?.generation === generation;
    const capture = () => {
      if (!current()) return;
      for (const result of this.connection.snapshot.features?.results ?? []) {
        if (result.feature === 'account_usage' && result.operation === request.operation
          && ['accepted', 'rejected', 'failure', 'outcome-unknown', 'not-sent'].includes(result.state))
          settled.set(result.id, result);
      }
    };
    const unsubscribe = this.connection.subscribe(capture);
    try {
      const admission = await submitRunnerFeature(id, 'account_usage', { ...request, api_version: 1 });
      if (admission.state !== 'submitted') return { state: admission.state, code: admission.detail };
      if (admission.generation !== generation || !current()) return unknown;
      const result = await this.connection.when(() => {
        capture();
        return settled.get(admission.id) ?? (!current() || this.connection.snapshot.state === 'disconnected' ? false : undefined);
      }, controlTiming.completionMs);
      return result ? { state: result.state, code: featureDetail(result) || result.code,
        reply: result.reply as UsageReply | undefined } : unknown;
    } catch (error) {
      return { ...unknown, code: transportDetail(request.operation, error) };
    } finally {
      unsubscribe();
    }
  }
}
