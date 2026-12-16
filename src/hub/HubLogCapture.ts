import { listen } from '@tauri-apps/api/event';
import type { HubText } from './i18n';
import { isInputAttempt, operationFailed } from './runnerWork';
import { record } from './runnerConfigContract';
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
  // A presentation can rebind to the same session. A replacement may reuse
  // its tab ID, but must neither inherit nor retain its event history.
  type Capture = { connection?: string; events: WeakMap<object, Set<string>> };
  const captures = new WeakMap<object, Capture>();
  return (source: Source) => {
  const refresh = () => {
    for (const view of [...source.getSnapshot(), ...source.failures]) {
      const id = view.id, session = source.get(id) ?? source.getFailure(id);
      if (!session) continue;
      const runner = token(view.name);
      let capture = captures.get(session);
      if (!capture) {
        capture = { events: new WeakMap() };
        captures.set(session, capture);
      }
      const { events } = capture;
      const once = (stream: string, event: HubEvent, owner: object = session) => {
        let seen = events.get(owner);
        if (!seen) {
          seen = new Set();
          events.set(owner, seen);
        }
        if (seen.has(stream)) return;
        seen.add(stream);
        void log.record(event);
      };
      const event = (component: string, operation: string, actual: string, diagnostic = actual): HubEvent => ({
        component, operation, runner, target: destination, expected: 'confirmed-outcome', actual,
        code: diagnostic, nextAction: 'inspect-operation-status' });
      const snapshot = session.control.snapshot;
      const target = snapshot.observation?.target;
      const destination = target?.binding_state === 'bound' ? token(`${target.owner}/${target.project}`) : '';
      if (['running', 'failed', 'exited'].includes(view.status))
        once(`lifetime:${view.status}`, event('system', 'runner-lifecycle', view.status, code(view.detail) || view.status));
      if (snapshot.state !== 'connecting') {
        const connection = event('system', 'connection', snapshot.state, code(snapshot.detail) || snapshot.state);
        const signature = JSON.stringify(connection);
        if (capture.connection !== signature) {
          capture.connection = signature;
          void log.record(connection);
        }
      }
      const recovery = session.control.recovery.failure;
      if (recovery) {
        const uncertain = ['partial', 'unverified'].includes(recovery.outcome);
        once('recovery', event('system',
          uncertain ? 'runner-recovery-unconfirmed' : 'runner-recovery-failed',
          uncertain ? 'unknown' : 'failed', diagnosticCode(recovery.code) || recovery.outcome), recovery);
      }
      const run = session.control.typedRun.settlement;
      if (run) once('typed-run', event('delivery', 'typed-run', run.state,
        run.state === 'accepted' ? 'request_accepted' : code(run.detail) || run.state), run);
      for (const result of snapshot.results) {
        if (result.phase === 'completed' || result.state === 'outcome-unknown')
          once(`command:${snapshot.features?.generation}:${result.id}:${result.state}`,
            event('delivery', 'command', result.state, diagnosticCode(result.code) || result.state));
      }
      for (const result of snapshot.features?.results ?? []) {
        if (result.feature !== 'workload_actions' && result.feature !== 'workload_detach') continue;
        const op = record(result.reply) ? result.reply.task_operation : undefined;
        const failure = record(op) && operationFailed(op) ? op : undefined;
        if (!failure && !['failure', 'rejected', 'outcome-unknown', 'not-sent'].includes(result.state)) continue;
        const state = failure ? token(failure.outcome) : result.state;
        once(`feature:${snapshot.features?.generation}:${result.id}:${state}`,
          event('task', token(result.operation), state, diagnosticCode(result.code || failure?.failure_code) || state));
      }
      for (const application of session.control.config.applications) {
        const receipt = application.receipt;
        const outcome = application.result?.outcome_unknown ? 'unknown' : application.result?.apply_status
          ?? (['rejected', 'failure', 'not-sent'].includes(receipt.state) ? receipt.state : 'unknown');
        once(`apply:${outcome}`, event('settings', 'configuration-apply', outcome,
          diagnosticCode(receipt.code) || outcome), application);
      }
      for (const attempt of session.control.work.attempts) {
        const work = attempt.work;
        if (work) {
          if (isInputAttempt(attempt)) {
            once(`input:${work.state}`, event('delivery', 'work-input', work.state, diagnosticCode(work.code) || work.state), attempt);
            continue;
          }
          if (work.admission === 'admitted') once('admitted', event('task', 'work-admitted', 'admitted'), attempt);
          if (work.started_event_id > 0) once('started', event('task', 'work-started', 'started'), attempt);
          if (attempt.completion) once(attempt.completion,
            event('task', 'work-completion', 'succeeded', attempt.completion), attempt);
          if (work.terminal || work.outcome === 'failed' || ['unknown', 'incomplete', 'interrupted', 'rejected'].includes(work.state)) {
            // Recovery can supply a code after the lifecycle already reported incomplete.
            const diagnostic = diagnosticCode(work.code) || token(work.outcome);
            once(`${work.state}:${work.outcome}:${work.owner_revision}:${work.operation_id ?? ''}:${diagnostic}`,
              event('task', 'work-outcome', work.state, diagnostic), attempt);
          }
        } else if (attempt.submission && ['rejected', 'failure', 'outcome-unknown', 'not-sent'].includes(attempt.submission.state)) {
          const receipt = attempt.submission;
          once(receipt.state, event(isInputAttempt(attempt) ? 'delivery' : 'task',
            'work-submission', receipt.state, diagnosticCode(receipt.code) || receipt.state), attempt);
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
