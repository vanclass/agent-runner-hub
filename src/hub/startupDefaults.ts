import { selectableMode } from './runnerWork';
import { featureDetail, transportDetail, same } from './runnerConfigContract';
import type { ControlSnapshot, RunnerControl } from './runnerControl';
import { RunnerOptionCatalogs } from './RunnerOptionCatalogs';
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
  const admission = await submitRunnerFeature(connection.id, 'startup_defaults', request)
    .catch(reason => { throw Error(transportDetail(request.operation, reason)); });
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
      || (reply.status !== result.state && result.state !== 'outcome-unknown')) throw Error(featureDetail(result ?? undefined) || 'STARTUP_DEFAULT_UNCONFIRMED');
  const evidence = { ...reply, diagnostics: result.diagnostics };
  if (result.state === 'outcome-unknown') throw Error(diagnostic(evidence));
  return evidence;
}

const key = ({ setting, agent_id }: Scope) => JSON.stringify([setting, agent_id]);
export type Decision = { scope: Scope; value: string; revision: string; efforts: string[] };

const installations = new Map<string, StartupDefaults>();

export function defaultsFor(root: string) {
  const key = RunnerOptionCatalogs.rootKey(root);
  let defaults = installations.get(key);
  if (!defaults) installations.set(key, defaults = new StartupDefaults());
  return defaults;
}

export class StartupDefaults {
  private readonly records = new Map<string, Reply>();
  private readonly errors = new Map<string, string>();
  private readonly pending = new Set<string>();
  private readonly invalidated = new Set<string>();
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

  observe(previous: ControlSnapshot, current: ControlSnapshot) {
    if (previous === current) return;
    if (current.runnerSessionId !== previous.runnerSessionId || current.subscription !== previous.subscription
        || current.features?.generation !== previous.features?.generation
        || current.deliveryIncomplete && !previous.deliveryIncomplete) {
      this.invalidate();
      return;
    }
    const before = previous.observation;
    const after = current.observation;
    if (current.observationCurrent && after?.configured_startup_agent_id != null
        && (!previous.observationCurrent || before?.configured_startup_agent_id !== after.configured_startup_agent_id)
        && this.read({ setting: 'provider' })?.saved !== after.configured_startup_agent_id)
      this.invalidate(['provider']);

    const finished = current.results.filter(row => !['sending', 'queued', 'pending-interaction'].includes(row.state)
      && !previous.results.some(old => old.id === row.id && old.state === row.state));
    const agent = before?.selection.agent_id ?? after?.selection.agent_id;
    for (const row of finished) {
      if (row.state === 'not-sent' || row.state === 'rejected' || row.settingsChangeCount === 0 || row.changed === false) continue;
      this.command(row.command, agent);
    }
    // Raw terminal interaction can finish without a Local Control command receipt.
    if (before?.attention.foreground_interaction_active && after && !after.attention.foreground_interaction_active
        && !finished.length && !current.results.some(row => row.state === 'pending-interaction'))
      this.invalidate(undefined, agent);
  }

  private command(command: string, agent?: string) {
    switch (command.trim().split(/\s+/)[0]) {
      case '/run-mode': return this.invalidate(['run_mode']);
      case '/provider': return this.invalidate(['provider']);
      case '/account': return this.invalidate(['account'], agent);
      case '/model': return this.invalidate(['model', 'reasoning_effort', 'service_tier'], agent);
      case '/settings': return this.invalidate(undefined, agent);
    }
  }

  private invalidate(settings?: Setting[], agent?: string) {
    let changed = false;
    for (const id of new Set([...this.records.keys(), ...this.errors.keys(), ...this.pending])) {
      const [field, owner] = JSON.parse(id);
      if (settings && !settings.includes(field) || agent && owner && owner !== agent) continue;
      this.records.delete(id);
      this.errors.delete(id);
      if (this.pending.has(id)) this.invalidated.add(id);
      changed = true;
    }
    if (changed) this.publish();
  }

  async load(control: DefaultControl, scope: Scope, refresh = false) {
    const id = key(scope);
    if (this.pending.has(id) || !refresh && (this.records.has(id) || this.errors.has(id))) return;
    this.pending.add(id);
    this.publish();
    try {
      const reply = await dispatch(control, { ...scope, api_version: 1, operation: 'startup_defaults.inspect' });
      if (this.invalidated.has(id)) return;
      if (reply.status !== 'accepted' || reply.warning || reply.outcome_unknown) throw Error(diagnostic(reply));
      this.records.set(id, reply);
      this.errors.delete(id);
    } catch (error) {
      this.records.delete(id);
      if (!this.invalidated.has(id)) this.errors.set(id, String(error));
    } finally {
      this.invalidated.delete(id);
      this.pending.delete(id);
      this.publish();
    }
  }

  async change(control: DefaultControl, scope: Scope, edit: Edit): Promise<Decision | undefined> {
    const id = key(scope);
    if (scope.setting === 'run_mode' && (!selectableMode(edit.value)
      || !control.snapshot.features?.startupDefaults?.run_modes.includes(edit.value))) return;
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
      if (this.invalidated.delete(id)) this.records.delete(id);
      if (scope.setting === 'model' || scope.setting === 'reasoning_effort')
        this.invalidate([scope.setting === 'model' ? 'reasoning_effort' : 'model'], scope.agent_id);
      if (failure) {
        await this.load(control, scope, true);
        this.errors.set(id, [failure, this.errors.get(id)].filter(Boolean).join(' · '));
      }
      this.publish();
    }
  }
}

function diagnostic(reply: Reply & { diagnostics?: string[] }) {
  const details = reply.diagnostics?.length ? reply.diagnostics : [reply.actual_result, reply.recommended_next_action];
  return [reply.code, reply.warning?.warning_code, reply.warning?.actual_result, reply.warning?.recommended_next_action,
    ...details].filter(Boolean).join(' · ')
    || 'STARTUP_DEFAULT_UNCONFIRMED';
}
