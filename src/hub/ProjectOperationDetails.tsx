import { i18n, useHubTranslation, type MessageKey } from './i18n';
import type { Diagnostic, Json, ManagementEvent, Operation } from './projectManagement';
import { Review } from './ProjectSettingsView';

const outcomes: Record<string, MessageKey> = {
  accepted: 'project.accepted', success: 'project.success', completed: 'project.completed',
  running: 'project.working', waiting: 'project.waiting', unchanged: 'project.unchanged',
  rejected: 'project.rejected', blocked: 'project.blocked', failed: 'project.failed', partial: 'project.partial',
  cancelled: 'project.cancelled', unverified: 'project.unverified',
};
export const readableLabel = (value: string) => value.replace(/[_-]+/g, ' ');
export const outcomeLabel = (value: string, translate: (key: MessageKey) => string) =>
  outcomes[value] ? translate(outcomes[value]) : readableLabel(value);

const evidenceFields = new Set([
  'status', 'state', 'outcome', 'stage', 'phase', 'project_id', 'target_project', 'project_folder', 'project_root',
  'project_identity', 'renamed_from', 'identity',
  'registration_state', 'reactivated', 'project_type', 'product_name', 'scm', 'path', 'branch', 'revision',
  'operations', 'operation', 'action', 'effect_id', 'component_id', 'component_operations', 'effects',
  'completed_effect_ids', 'remaining_effect_ids', 'completed_side_effect_ids', 'pending_side_effect_ids',
  'completed_checkpoints', 'completed_operations', 'written_paths', 'missing_configuration',
  'entry_point_publication', 'final_git_publication', 'initial_build', 'publication', 'output_path',
  'commit_created', 'published', 'failure_code', 'actual_result', 'recommended_next_action', 'diagnostic',
  'report_path', 'artifact_path', 'child_failure_code', 'child_actual_result', 'child_recommended_next_action',
  'matched', 'account_key_count', 'account_enumeration_verified', 'capability_reason',
  'authenticated_user', 'usable_local_keys', 'algorithm', 'public_line',
]);

function record(value: Json | undefined) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function displayEvidence(value: Json): Json | undefined {
  if (value == null) return;
  if (Array.isArray(value)) {
    const items = value.map(displayEvidence).filter((item): item is Json => item !== undefined);
    return items.length ? items : undefined;
  }
  if (typeof value !== 'object') return value;
  const fields: [string, Json][] = [];
  for (const [key, item] of Object.entries(value)) {
    if (!evidenceFields.has(key)) continue;
    const display = key === 'effects' && record(item) === item ? Object.keys(record(item)) : displayEvidence(item);
    if (display !== undefined) fields.push([key, display]);
  }
  return fields.length ? Object.fromEntries(fields) : undefined;
}

export function ResultEvidence({ value }: { value: Json }) {
  const content = displayEvidence(value);
  return content !== undefined ? <Review value={content} /> : null;
}

export function DiagnosticDetails({ diagnostic }: { diagnostic: Diagnostic }) {
  const { t } = useHubTranslation();
  return <dl className="management-diagnostic">
    {diagnostic.failure_code && <div><dt>{t('project.diagnosticCode')}</dt><dd>{diagnostic.failure_code}</dd></div>}
    {diagnostic.actual_result != null && <div><dt>{t('project.actualResult')}</dt>
      <dd><ResultEvidence value={diagnostic.actual_result} /></dd></div>}
    {diagnostic.recommended_next_action != null && <div><dt>{t('project.nextAction')}</dt>
      <dd><ResultEvidence value={diagnostic.recommended_next_action} /></dd></div>}
  </dl>;
}

function progressLabel(event: ManagementEvent, translate: (key: MessageKey) => string) {
  if (event.message || event.label || event.labels?.length) return event.message || event.label || event.labels?.join(' · ');
  const { event: state, work, domain } = record(event.observation);
  const labels = [event.stage, domain, work, state, event.boundary].filter(
    (value): value is string => typeof value === 'string' && !!value);
  return labels.length ? labels.map(readableLabel).join(' · ') :
    outcomeLabel(event.outcome ?? event.event, translate);
}

export function ProjectOperationDetails({ operation, events, disabled, inspect, cancel }: {
  operation: Operation; events: ManagementEvent[]; disabled: boolean; inspect: () => void; cancel: () => void;
}) {
  const { t } = useHubTranslation();
  const elapsed = (seconds: number) => new Intl.NumberFormat(i18n.language, {
    style: 'unit', unit: 'second', maximumFractionDigits: 1,
  }).format(seconds);
  const progress = events.length ? events : [operation.last_progress, operation.last_checkpoint]
    .filter((event): event is ManagementEvent => event != null)
    .sort((a, b) => (a.elapsed_seconds ?? 0) - (b.elapsed_seconds ?? 0));
  const stage = [...progress].reverse().find(event => event.event === 'progress') ?? operation.last_progress;
  const duration = operation.elapsed_seconds ?? progress.at(-1)?.elapsed_seconds;
  const outcome = operation.outcome ?? operation.state;
  const showState = outcome !== operation.state && (operation.terminal || outcome !== 'unverified');
  const result = record(operation.result);
  const diagnostic = operation.diagnostic ?? (result.diagnostic as Diagnostic | undefined)
    ?? (typeof result.failure_code === 'string' ? { failure_code: result.failure_code,
      actual_result: result.actual_result, recommended_next_action: result.recommended_next_action } : undefined)
    ?? [...events].reverse().find(event => event.diagnostic)?.diagnostic;
  const name = [operation.project, readableLabel(operation.operation), operation.action && readableLabel(operation.action)]
    .filter(Boolean).join(' · ');
  return <li data-operation-id={operation.request_id} data-operation-terminal={operation.terminal}
    data-operation-outcome={outcome} data-operation-state={operation.state}>
    <strong>{name}</strong>
    <span>{outcomeLabel(outcome, t)}{showState && ' · ' + outcomeLabel(operation.state, t)}</span>
    <button disabled={disabled} onClick={inspect}>{t('project.checkResult')}</button>
    {operation.cancellable && !operation.terminal &&
      <button disabled={disabled} onClick={cancel}>{t('project.cancelOperation')}</button>}
    <div className="management-operation-detail">
      {(stage || operation.stage) && <small>{t('project.stage')}: {
        stage ? progressLabel(stage, t) : readableLabel(operation.stage!)
      }</small>}
      {duration != null && <small>{t('project.elapsed')}: {elapsed(duration)}</small>}
      {diagnostic && <DiagnosticDetails diagnostic={diagnostic} />}
      {!!progress.length && <details><summary>{t('project.progress')}</summary>
        <ol>{progress.map((event, index) => <li key={index}>
          {event.elapsed_seconds != null && <time>{elapsed(event.elapsed_seconds)}</time>}
          <span>{progressLabel(event, t)}</span>
          {event.evidence != null && <ResultEvidence value={event.evidence} />}
        </li>)}</ol>
      </details>}
      {operation.result != null && <details open><summary>{t('project.result')}</summary>
        <ResultEvidence value={operation.result} />
      </details>}
      {operation.recovery != null && <details open><summary>{t('project.recovery')}</summary>
        <ResultEvidence value={operation.recovery} />
      </details>}
      {(!!operation.evidence?.length || !!operation.completed_effect_ids?.length || operation.remaining != null ||
        !!operation.remaining_effect_ids?.length) && <details><summary>{t('project.evidence')}</summary>
        <ResultEvidence value={{ completed_effect_ids: operation.completed_effect_ids ?? [],
          remaining_effect_ids: operation.remaining_effect_ids ?? [] }} />
        {operation.remaining != null && <ResultEvidence value={operation.remaining} />}
        {!!operation.evidence?.length && <ol>{operation.evidence.map((item, index) =>
          <li key={index}><span>{readableLabel(item.boundary)}</span><ResultEvidence value={item.payload} /></li>)}</ol>}
      </details>}
    </div>
  </li>;
}
