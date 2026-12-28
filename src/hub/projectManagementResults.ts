import { t, type HubText, type MessageKey } from './i18n';
import type { HubEvent } from './HubLog';
import { isSettingsApply, type Json, type Operation, type ProjectUpdateSettlement } from './projectManagement';
import type { ProjectOperationAttempt, ProjectRequestIssue } from './ProjectOperationObservation';

export type ProjectEffect = 'create' | 'link' | 'unlink' | 'settings' | 'publication_retry' | 'project_update';
export type ProjectResult = {
  operationId: string; effect: ProjectEffect; project: string; outcome: string;
  completedAt?: string;
  code?: string; guidance?: string; cause?: string; presentationCode?: string;
};
type ProjectRequestResult = Omit<ProjectResult, 'operationId'> & { requestNoticeId: string };
export type ProjectAttention = (ProjectResult | ProjectRequestResult) & { identity: string };
export type ProjectJobRow = {
  jobId: string; effect: ProjectEffect; project: string; status: 'pending' | 'running' | 'decision' | 'problem';
  cancellable: boolean; outcome?: string; detail?: HubText;
};
export type ProjectUpdate = { active: number; results: ProjectResult[]; requests: ProjectAttention[];
  requestFailures: ProjectRequestResult[]; drained: boolean; jobs: ProjectJobRow[] };
export const projectUpdateEvent = 'project-management-update';
export const projectCancelEvent = 'project-management-operation-cancel';

const safeProject = (value: unknown): value is string =>
  typeof value === 'string' && /^[\p{L}\p{N}_. /-]{1,256}$/u.test(value);
const safeCode = (code?: string) => code && /^[A-Z][A-Z0-9_]{0,127}$/.test(code) ? code : undefined;
const causeText = (cause: Json | undefined) => typeof cause === 'string' ? cause : undefined;

export function liveProjectUpdateResult(event: ProjectUpdateSettlement): ProjectResult | undefined {
  if (event.event !== 'project_update_settled' || event.operation !== 'project_update' ||
      !event.operation_id || !event.completed_at || !event.state ||
      !['success', 'unchanged', 'failed', 'cancelled', 'partial', 'unverified', 'rejected'].includes(event.outcome)) return;
  const diagnostic = event.diagnostic;
  return {
    operationId: event.operation_id, completedAt: event.completed_at, effect: event.operation, outcome: event.outcome,
    project: safeProject(event.project) ? event.project : '', code: safeCode(diagnostic?.failure_code),
    guidance: causeText(diagnostic?.recommended_next_action),
    cause: diagnostic?.failure_reason ?? causeText(diagnostic?.actual_result),
  };
}

export function projectUpdate(attempts: Iterable<ProjectOperationAttempt>, drained: boolean,
  issues: Iterable<ProjectRequestIssue>, jobs: ProjectJobRow[]): ProjectUpdate {
  const requestFailures = [...issues].map(item => ({ requestNoticeId: item.identity, effect: item.effect,
    project: safeProject(item.project) ? item.project : '', outcome: item.outcome,
    code: safeCode(item.diagnostic.failure_code), guidance: item.diagnostic.guidance,
    cause: causeText(item.diagnostic.actual_result) }));
  const update: ProjectUpdate = { active: jobs.filter(row => row.status !== 'problem').length,
    results: [], requests: [], requestFailures, drained, jobs };
  for (const attempt of attempts) {
    const item = attempt.operation;
    if (!item.terminal && item.outcome !== 'unverified' &&
      !jobs.some(row => row.jobId === attempt.binding?.jobId) &&
      (attempt.binding?.effect || isSettingsApply(item.operation) || item.operation === 'publication_retry')) update.active++;
    const completed = completedEffect(attempt);
    const effect = completed ?? (attempt.requirement && attempt.binding?.effect);
    if (!effect) continue;
    const result = asRecord(item.result);
    const project = [registrationCompletion(item)?.project_id, result.project_identity, result.project_id,
      item.project, attempt.binding?.project]
      .find(safeProject) ?? '';
    const presentation = item.presentation_diagnostic ?? item.presentation_diagnostics?.[0] ?? asRecord(result.presentation_diagnostic);
    const context = { operationId: attempt.key, effect, project, code: safeCode(item.diagnostic?.failure_code),
      guidance: item.diagnostic?.guidance, cause: causeText(item.diagnostic?.actual_result), presentationCode: safeCode(
        typeof presentation.failure_code === 'string' ? presentation.failure_code : undefined) };
    if ((item.terminal || item.outcome === 'unverified') && item.outcome && completed) {
      update.results.push({ ...context, outcome: item.outcome });
    } else if (item.outcome !== 'unverified' && attempt.requirement?.requirement) {
      const event = attempt.requirement;
      update.jobs = update.jobs.map(row => row.jobId === attempt.binding?.jobId
        ? { ...row, status: 'decision' } : row);
      update.requests.push({ ...context, outcome: 'required',
        identity: JSON.stringify([attempt.key, event.interaction_id, event.activity_id, event.requirement?.kind]) });
    }
  }
  return update;
}

function completedEffect(attempt: ProjectOperationAttempt) {
  if (!attempt.binding?.live || !attempt.responseBound) return;
  const { effect } = attempt.binding;
  const operation = attempt.operation;
  if (!effect || operation.outcome !== 'success') return effect;
  if (!operation.terminal) return;
  if (effect === 'settings') return isSettingsApply(operation.operation) ? effect : undefined;
  if (effect === 'publication_retry') return operation.operation === effect ? effect : undefined;
  if (registrationEffect(operation) === effect) return effect;
}

export function asRecord(value: Json | undefined) {
  return value != null && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

export function registrationCompletion(item?: Operation) {
  const receipt = item?.completion;
  if (item?.terminal && item.outcome === 'success' && receipt?.operation_id === item.request_id &&
      receipt.operation_id === item.operation_id && receipt.operation === item.operation &&
      receipt.project_id && receipt.phase_id && (receipt.operation === 'new' || receipt.operation === 'link')) {
    return receipt;
  }
}

export function registrationEffect(item?: Operation): ProjectEffect | undefined {
  const receipt = registrationCompletion(item);
  if (receipt) return receipt.operation === 'new' ? 'create' : receipt.operation;
  if (removedProject(item)) return 'unlink';
}

export function removedProject(item?: Operation) {
  if (item?.terminal && item.outcome === 'success' && item.operation === 'unlink') {
    const { project_id, registration_removed } = asRecord(item.result);
    if (registration_removed === true && typeof project_id === 'string' && project_id) return project_id;
  }
}

export function registrationExecutionResult(attempt?: ProjectOperationAttempt) {
  const operation = attempt?.operation;
  if (registrationEffect(operation) || (attempt?.binding?.effect && operation?.outcome !== 'success' &&
      (operation?.terminal || operation?.outcome === 'unverified'))) return operation;
}

export const projectFailure = (outcome: string) => ['failed', 'rejected', 'blocked', 'partial', 'unverified'].includes(outcome);
export const projectResultKey = (result: ProjectResult | ProjectRequestResult) => 'requestNoticeId' in result
  ? result.requestNoticeId : JSON.stringify(result.completedAt
    ? [result.operationId, result.completedAt, result.outcome] : [result.operationId, result.outcome]);

export function trackProjectUpdates() {
  type Latest = { time: string; unresolved?: { identity: string; key: string; revision: number } };
  const latest = new Map<string, Latest>();
  return (item: ProjectAttention) => {
    if (item.effect !== 'project_update' || !('operationId' in item) || !item.project || !item.completedAt) return {};
    // Runner emits UTC isoformat with optional microseconds. Date.parse alone loses retry ordering.
    const match = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,6}))?(?:Z|\+00:00)$/.exec(item.completedAt);
    const completedAt = Date.parse(item.completedAt);
    if (!match || !Number.isFinite(completedAt)) return {};
    const time = match[1] + (match[2] ?? '').padEnd(6, '0');
    const request = JSON.stringify([item.project, item.operationId]);
    const prior = latest.get(request);
    if (prior && time <= prior.time) return;
    const previous = prior?.unresolved;
    const replacement = {
      key: previous?.key ?? JSON.stringify(['project-update', request, item.identity]),
      revision: (previous?.revision ?? 0) + 1,
    };
    latest.set(request, { time, unresolved: item.outcome === 'success' ? undefined
      : { identity: item.identity, ...replacement } });
    return { superseded: previous?.identity, replacement, completedAt };
  };
}

export function projectLogEvent(result: ProjectResult | ProjectRequestResult): HubEvent {
  return { component: 'project', operation: result.effect, runner: '', target: result.project,
    expected: 'requestNoticeId' in result ? 'request-admission' : 'confirmed-outcome',
    actual: result.outcome, code: safeCode(result.code) ?? '',
    nextAction: safeCode(result.presentationCode) ?? (result.guidance ? 'inspect-project-operation' : '') };
}

export const effects: Record<ProjectEffect, MessageKey> = {
  create: 'project.effectCreate', link: 'project.effectLink',
  unlink: 'project.effectUnlink', settings: 'project.effectSettings',
  publication_retry: 'project.effectRetry', project_update: 'project.effectUpdate',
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

