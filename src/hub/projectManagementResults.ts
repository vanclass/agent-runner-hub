import { t, type MessageKey } from './i18n';
import type { HubEvent } from './HubLog';
import type { Json, Operation } from './projectManagement';
import type { ProjectOperationAttempt, ProjectRequestIssue } from './ProjectOperationObservation';

export type ProjectEffect = 'create' | 'link' | 'reconnect' | 'unlink' | 'settings';
export type ProjectResult = {
  operationId: string; effect: ProjectEffect; project: string; outcome: string;
  code?: string;
};
type ProjectRequestResult = Omit<ProjectResult, 'operationId'> & { requestNoticeId: string };
export type ProjectAttention = (ProjectResult | ProjectRequestResult) & { identity: string };
export type ProjectUpdate = { active: number; results: ProjectResult[]; requests: ProjectAttention[];
  requestFailures: ProjectRequestResult[]; drained: boolean };
export const projectUpdateEvent = 'project-management-update';

const safeProject = (value: unknown): value is string =>
  typeof value === 'string' && /^[\p{L}\p{N}_. /-]{1,256}$/u.test(value);
const safeCode = (code?: string) => code && /^[A-Z][A-Z0-9_]{0,127}$/.test(code) ? code : undefined;

export function projectUpdate(attempts: Iterable<ProjectOperationAttempt>, drained: boolean,
  issues: Iterable<ProjectRequestIssue>): ProjectUpdate {
  const requestFailures = [...issues].map(item => ({ requestNoticeId: item.identity, effect: item.effect,
    project: safeProject(item.project) ? item.project : '', outcome: item.outcome, code: safeCode(item.diagnostic.failure_code) }));
  const update: ProjectUpdate = { active: 0, results: [], requests: [], requestFailures, drained };
  for (const attempt of attempts) {
    const item = attempt.operation;
    if (!item.terminal && item.outcome !== 'unverified' &&
      (attempt.binding?.effect || ['settings_apply', 'publication_retry'].includes(item.operation))) update.active++;
    const completed = completedEffect(attempt);
    const effect = completed ?? (attempt.requirement && attempt.binding?.effect);
    if (!effect) continue;
    const result = asRecord(item.result);
    const project = [result.project_identity, result.project_id, item.project, attempt.binding?.project]
      .find(safeProject) ?? '';
    const context = { operationId: item.request_id, effect, project, code: safeCode(item.diagnostic?.failure_code) };
    if ((item.terminal || item.outcome === 'unverified') && item.outcome && completed) {
      update.results.push({ ...context, outcome: item.outcome });
    } else if (item.outcome !== 'unverified' && attempt.requirement?.requirement) {
      const event = attempt.requirement;
      update.requests.push({ ...context, outcome: 'required',
        identity: JSON.stringify([item.request_id, event.interaction_id, event.activity_id, event.requirement?.kind]) });
    }
  }
  return update;
}

function completedEffect(attempt: ProjectOperationAttempt) {
  if (!attempt.binding?.live || !attempt.responseBound) return;
  const operation = attempt.operation;
  if (attempt.binding.effect !== 'settings' && operation.outcome === 'success') {
    return attempt.binding.effect ? registrationEffect(operation) : undefined;
  }
  return attempt.binding.effect;
}

export function asRecord(value: Json | undefined) {
  return value != null && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function registrationEffect(item: Operation): ProjectEffect | undefined {
  const result = asRecord(item.result);
  // Success requires a registration receipt. Other registration outcomes use the bound action intent.
  if (item.outcome !== 'success' || typeof result.project_id !== 'string' || !result.project_id) return;
  if (item.operation === 'new') return 'create';
  if (item.operation === 'reconnect' || result.reactivated === true) return 'reconnect';
  if (item.operation === 'link') return 'link';
  if (item.operation === 'unlink' && result.registration_state === 'detached') return 'unlink';
}

export const projectFailure = (outcome: string) => ['failed', 'rejected', 'blocked', 'partial', 'unverified'].includes(outcome);
export const projectResultKey = (result: ProjectResult | ProjectRequestResult) => 'requestNoticeId' in result
  ? result.requestNoticeId : JSON.stringify([result.operationId, result.outcome]);
export function projectLogEvent(result: ProjectResult | ProjectRequestResult): HubEvent {
  return { component: 'project', operation: result.effect, runner: '', target: result.project,
    expected: 'requestNoticeId' in result ? 'request-admission' : 'confirmed-outcome',
    actual: result.outcome, code: result.code ?? '', nextAction: '' };
}

const effects: Record<ProjectEffect, MessageKey> = {
  create: 'project.effectCreate', link: 'project.effectLink', reconnect: 'project.effectReconnect',
  unlink: 'project.effectUnlink', settings: 'project.effectSettings',
};
const outcomes: Record<string, MessageKey> = {
  unchanged: 'project.unchanged', failed: 'project.failed', blocked: 'project.blocked',
  rejected: 'project.rejected', partial: 'project.partial', unverified: 'project.unverified',
  cancelled: 'project.cancelled', required: 'project.actionRequired',
  unsent: 'project.requestUnsent',
};
export function projectResultText(effect: string, project: string, outcome: string) {
  const label = t(effects[effect as ProjectEffect] ?? 'project.operations');
  return outcome === 'success' ? t('project.effectCompleted', { project, effect: label })
    : [project, label, t(outcomes[outcome] ?? 'project.unverified')].filter(Boolean).join(' · ');
}

