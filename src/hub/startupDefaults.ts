import { same } from './runnerConfigContract';
import type { RunnerControl } from './runnerControl';
import { controlTiming, submitRunnerFeature } from './runnerControlTransport';

export type DefaultControl = Pick<RunnerControl, 'authenticatedConnection' | 'snapshot' | 'when'>;
export type Setting = 'provider' | 'run_mode' | 'account' | 'model' | 'reasoning_effort' | 'service_tier';
type Scope = { setting: Setting; agent_id?: string };
type Edit = { value: string; revision: string; reasoning_effort?: string };
export type DefaultRequest = Scope & { api_version: 1 } & (
  { operation: 'startup_defaults.inspect' } | { operation: 'startup_defaults.set' } & Edit);
export type DefaultCapability = {
  version: 1; operations: string[]; global_settings: Setting[]; provider_settings: Setting[]; run_modes: string[];
};
type Reply = {
  api_version: number; session_id: string; agent_id: string | null; setting: Setting; status: string;
  saved: string | null | { model: string; reasoning_effort: string }; revision: string;
  code?: string; actual_result?: string; recommended_next_action?: string; warning?: { warning_code?: string; actual_result?: string; recommended_next_action?: string };
  reasoning_efforts?: string[]; outcome_unknown?: boolean;
};

async function dispatch(control: DefaultControl, request: DefaultRequest) {
  const connection = control.authenticatedConnection;
  if (!connection) throw Error('CONTROL_UNAVAILABLE');
  const admission = await submitRunnerFeature(connection.id, 'startup_defaults', request);
  if (admission.state !== 'submitted') throw Error(admission.detail);
  const result = await control.when(() => {
    if (!same(connection, control.authenticatedConnection) || admission.generation !== connection.generation) return null;
    const receipt = control.snapshot.features?.results.find(row => row.id === admission.id
      && row.feature === 'startup_defaults' && row.operation === request.operation);
    if (receipt && !['sending', 'queued', 'pending-interaction'].includes(receipt.state)) return receipt;
  }, controlTiming.completionMs);
  const reply = result?.reply as Reply | undefined;
  if (result?.phase !== 'completed' || !reply || reply.session_id !== connection.runnerSessionId
      || !same(connection, control.authenticatedConnection)
      || reply.api_version !== 1 || reply.setting !== request.setting || reply.agent_id !== (request.agent_id ?? null)
      || (reply.status !== result.state && result.state !== 'outcome-unknown')) throw Error(result?.code || 'STARTUP_DEFAULT_UNCONFIRMED');
  if (result.state === 'outcome-unknown') throw Error(diagnostic(reply));
  return reply;
}

const key = ({ setting, agent_id }: Scope) => JSON.stringify([setting, agent_id]);
export type Decision = { scope: Scope; value: string; revision: string; efforts: string[] };

export class StartupDefaults {
  private readonly records = new Map<string, Reply>();
  private readonly errors = new Map<string, string>();
  private readonly pending = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private version = 0;
  subscribe = (notify: () => void) => {
    this.listeners.add(notify);
    return () => { this.listeners.delete(notify); };
  };
  snapshot = () => this.version;
  private publish() {
    this.version++;
    this.listeners.forEach(notify => notify());
  }
  read(scope: Scope) { return this.records.get(key(scope)); }
  error(scope: Scope) { return this.errors.get(key(scope)); }
  busy(scope: Scope) { return this.pending.has(key(scope)); }

  async load(control: DefaultControl, scope: Scope, refresh = false) {
    const id = key(scope);
    if (this.pending.has(id) || !refresh && (this.records.has(id) || this.errors.has(id))) return;
    this.pending.add(id);
    this.publish();
    try {
      const reply = await dispatch(control, { ...scope, api_version: 1, operation: 'startup_defaults.inspect' });
      if (reply.status !== 'accepted' || reply.warning || reply.outcome_unknown) throw Error(diagnostic(reply));
      this.records.set(id, reply);
      this.errors.delete(id);
    } catch (error) {
      this.records.delete(id);
      this.errors.set(id, String(error));
    } finally {
      this.pending.delete(id);
      this.publish();
    }
  }

  async change(control: DefaultControl, scope: Scope, edit: Edit): Promise<Decision | undefined> {
    const id = key(scope);
    if (this.busy(scope) || this.read(scope)?.revision !== edit.revision) return;
    this.pending.add(id);
    this.errors.delete(id);
    this.publish();
    let failure: string | undefined;
    try {
      const reply = await dispatch(control, { ...scope, ...edit, api_version: 1, operation: 'startup_defaults.set' });
      if (reply.status === 'rejected' && reply.code === 'REASONING_SELECTION_REQUIRED'
          && scope.setting === 'model' && reply.revision === edit.revision && reply.reasoning_efforts?.length)
        return { scope, value: edit.value, revision: edit.revision, efforts: reply.reasoning_efforts };
      if (reply.status !== 'accepted' || reply.warning || reply.outcome_unknown) throw Error(diagnostic(reply));
      this.records.set(id, reply);
    } catch (error) {
      failure = String(error);
      this.records.delete(id);
    } finally {
      this.pending.delete(id);
      if (scope.setting === 'model' || scope.setting === 'reasoning_effort') {
        const other = key({ ...scope, setting: scope.setting === 'model' ? 'reasoning_effort' : 'model' });
        this.records.delete(other);
        this.errors.delete(other);
      }
      if (failure) {
        await this.load(control, scope, true);
        this.errors.set(id, [failure, this.errors.get(id)].filter(Boolean).join(' · '));
      }
      this.publish();
    }
  }
}

function diagnostic(reply: Reply) {
  return [reply.code, reply.warning?.warning_code, reply.warning?.actual_result, reply.warning?.recommended_next_action,
    reply.actual_result, reply.recommended_next_action].filter(Boolean).join(' · ')
    || 'STARTUP_DEFAULT_UNCONFIRMED';
}
