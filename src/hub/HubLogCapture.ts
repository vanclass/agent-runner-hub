import { listen } from '@tauri-apps/api/event';
import type { HubText } from './i18n';
import { isInputAttempt } from './runnerWork';
import type { RunnerSessions } from './RunnerSessions';
import type { HubEvent, HubLog } from './HubLog';
import { projectLogEvent, projectResultKey } from './projectManagementResults';

export function captureProjectResults(log: HubLog) {
  const seen = new Set<string>();
  return (result: Parameters<typeof projectLogEvent>[0]) => {
    const key = projectResultKey(result);
    if (seen.has(key)) return;
    seen.add(key);
    void log.record(projectLogEvent(result));
  };
}

const token = (value: unknown) => typeof value === 'string' && /^[a-zA-Z0-9_.:/ -]{1,256}$/.test(value) ? value : '';
const diagnosticCode = (value: unknown) => typeof value === 'string' && /^[A-Z][A-Z0-9_]{0,127}$/.test(value) ? value : '';
// Raw error text, translated interpolation, instructions, account and file data never cross this projection.
function code(value: HubText | undefined): string {
  if (!value || typeof value === 'string') return value ? 'DETAIL_REDACTED' : '';
  const nested = Object.values(value.values ?? {}).filter(item => item && typeof item === 'object') as HubText[];
  return [value.key, diagnosticCode(value.values?.code), ...nested.map(code)].filter(Boolean).join('/').slice(0, 256);
}
type Source = Pick<RunnerSessions, 'subscribe' | 'subscribeLifecycle' | 'getSnapshot' | 'get' | 'getFailure' | 'failures'>;
export function createHubLogCapture(log: HubLog) {
  const previous = new Map<string, string>();
  const seen = new Set<string>();
  const instances = new WeakMap<object, number>();
  let nextInstance = 0;
  const identity = (value: object) => {
    if (!instances.has(value)) instances.set(value, ++nextInstance);
    return instances.get(value)!;
  };
  return (source: Source) => {
  const observe = (stream: string, event: HubEvent) => {
    const signature = JSON.stringify(event);
    if (previous.get(stream) === signature) return;
    previous.set(stream, signature);
    void log.record(event);
  };
  const once = (stream: string, event: HubEvent) => {
    if (seen.has(stream)) return;
    seen.add(stream);
    void log.record(event);
  };
  const refresh = () => {
    for (const view of [...source.getSnapshot(), ...source.failures]) {
      const id = view.id, session = source.get(id) ?? source.getFailure(id);
      if (!session) continue;
      const instance = identity(session), runner = token(view.name);
      const event = (component: string, operation: string, actual: string, diagnostic = actual): HubEvent => ({
        component, operation, runner, target: destination, expected: 'confirmed-outcome', actual,
        code: diagnostic, nextAction: 'inspect-operation-status' });
      const snapshot = session.control.snapshot;
      const target = snapshot.observation?.target;
      const destination = target?.binding_state === 'bound' ? token(`${target.owner}/${target.project}`) : '';
      if (['running', 'failed', 'exited'].includes(view.status))
        once(`${instance}:lifetime:${view.status}`, event('system', 'runner-lifecycle', view.status, code(view.detail) || view.status));
      if (snapshot.state !== 'connecting') observe(`${instance}:connection`,
        event('system', 'connection', snapshot.state, code(snapshot.detail) || snapshot.state));
      const recovery = session.control.recovery.failure;
      if (recovery) {
        const uncertain = ['partial', 'unverified'].includes(recovery.outcome);
        once(`${instance}:recovery:${identity(recovery)}`, event('system',
          uncertain ? 'runner-recovery-unconfirmed' : 'runner-recovery-failed',
          uncertain ? 'unknown' : 'failed', diagnosticCode(recovery.code) || recovery.outcome));
      }
      const run = session.control.typedRun.settlement;
      if (run) once(`${instance}:typed-run:${identity(run)}`, event('delivery', 'typed-run', run.state,
        run.state === 'accepted' ? 'request_accepted' : code(run.detail) || run.state));
      for (const result of snapshot.results) {
        if (result.phase === 'completed' || result.state === 'outcome-unknown')
          once(`${instance}:command:${snapshot.features?.generation}:${result.id}:${result.state}`,
            event('delivery', 'command', result.state, diagnosticCode(result.code) || result.state));
      }
      for (const application of session.control.config.applications) {
        const receipt = application.receipt;
        const outcome = application.result?.outcome_unknown ? 'unknown' : application.result?.apply_status
          ?? (['rejected', 'failure', 'not-sent'].includes(receipt.state) ? receipt.state : 'unknown');
        once(`${instance}:apply:${identity(application)}:${outcome}`, event('settings', 'configuration-apply', outcome,
          diagnosticCode(receipt.code) || outcome));
      }
      for (const attempt of session.control.work.attempts) {
        const work = attempt.work, key = `${instance}:work:${identity(attempt)}`;
        if (work) {
          if (isInputAttempt(attempt)) {
            once(`${key}:input:${work.state}`, event('delivery', 'work-input', work.state, diagnosticCode(work.code) || work.state));
            continue;
          }
          if (work.admission === 'admitted') once(`${key}:admitted`, event('task', 'work-admitted', 'admitted'));
          if (work.started_event_id > 0) once(`${key}:started`, event('task', 'work-started', 'started'));
          if (attempt.completion) once(`${key}:${attempt.completion}`,
            event('task', 'work-completion', 'succeeded', attempt.completion));
          if (work.terminal || ['unknown', 'incomplete', 'interrupted', 'rejected'].includes(work.state))
            once(`${key}:${work.state}:${work.outcome}`, event('task', 'work-outcome', work.state, token(work.outcome)));
        } else if (attempt.submission && ['rejected', 'failure', 'outcome-unknown', 'not-sent'].includes(attempt.submission.state)) {
          const receipt = attempt.submission;
          once(`${key}:${receipt.state}`, event(isInputAttempt(attempt) ? 'delivery' : 'task',
            'work-submission', receipt.state, diagnosticCode(receipt.code) || receipt.state));
        }
      }
    }
  };
  const stopLifecycle = source.subscribeLifecycle(event => {
    void log.record({ component: 'system', operation: event.operation, runner: token(event.runner), target: '',
      expected: 'confirmed-outcome', actual: event.actual ?? (event.operation.endsWith('failed') ? 'failed' : 'succeeded'),
      code: code(event.detail) || event.operation, nextAction: 'inspect-runner-status' });
  });
  void log.start(); refresh();
  const stop = source.subscribe(refresh);
  // Age cleanup continues even when no event or view change occurs.
  const timer = setInterval(() => { void log.prune(); }, 3_600_000);
  const native = '__HUB_RENDER__' in window
    ? listen('hub-view-log-changed', () => { void log.prune(); }) : undefined;
  return () => {
    stop();
    stopLifecycle();
    clearInterval(timer);
    void native?.then(unlisten => unlisten()).catch(console.error);
  };
  };
}
