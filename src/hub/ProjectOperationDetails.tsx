import { i18n, useHubTranslation, type MessageKey } from './i18n';
import type { Diagnostic, ManagementEvent, Operation } from './projectManagement';
import { asRecord as record, registrationCompletion, registrationEffect } from './projectManagementResults';
import type { ProjectOperationAttempt } from './ProjectOperationObservation';
import { DiagnosticDetails, distinctDiagnostics, PresentationDiagnostics, ResultEvidence } from './ProjectDiagnostic';

const outcomes: Record<string, MessageKey> = {
  accepted: 'project.accepted', success: 'project.success', completed: 'project.completed',
  running: 'project.working', started: 'project.working', waiting: 'project.waiting', claimed: 'project.waiting', unchanged: 'project.unchanged',
  rejected: 'project.rejected', blocked: 'project.blocked', failed: 'project.failed', partial: 'project.partial',
  cancelled: 'project.cancelled', unverified: 'project.unverified', unsent: 'project.requestUnsent',
};
export const readableLabel = (value: string) => value.replace(/[_-]+/g, ' ');
const operations: Record<string, MessageKey> = {
  workspace_components: 'project.reviewFields.component_operations',
  settings_apply: 'project.effectSettings', project_update: 'project.effectUpdate', publication_retry: 'project.effectRetry',
  new: 'project.effectCreate', link: 'project.effectLink', reconnect: 'project.effectReconnect', unlink: 'project.effectUnlink',
};
export const operationLabel = (value: string, translate: (key: MessageKey) => string) =>
  operations[value] ? translate(operations[value]) : readableLabel(value);

export function operationPresentationDiagnostics(operation: Operation) {
  const value = record(operation.result).presentation_diagnostic;
  return distinctDiagnostics([...(operation.presentation_diagnostics ?? []), operation.presentation_diagnostic,
    value != null && typeof value === 'object' && !Array.isArray(value) ? value as Diagnostic : undefined,
    ...(operation.evidence ?? []).flatMap(({ boundary, payload }) =>
      boundary === 'presentation_diagnostic' ? [record(payload) as Diagnostic] : [])]);
}

export function operationResultEvidence(operation: Operation) {
  const result = record(operation.result);
  if (!result.presentation_diagnostic) return operation.result ?? null;
  const { presentation_diagnostic, ...rest } = result;
  return rest;
}

export function operationDiagnostic(operation: Operation, events: ManagementEvent[]) {
  const result = record(operation.result);
  const completion = [...events].reverse().find(event => event.event === 'completion');
  const publication = record(result.publication);
  const diagnostic = operation.diagnostic
    ?? (typeof result.failure_code === 'string' ? operationResultEvidence(operation) as Diagnostic
      : result.diagnostic as Diagnostic | undefined)
    ?? [...events].reverse().find(event => event.diagnostic)?.diagnostic;
  if (!diagnostic && ['success', 'unchanged'].includes(operation.outcome ?? '')) return;
  const actual = diagnostic?.actual_result || result.failure_reason || completion?.message ||
    publication.actual_result || publication.reason;
  const next = diagnostic?.recommended_next_action || completion?.next_action ||
    publication.recommended_next_action || publication.next_action;
  if (!diagnostic && !actual && !next) return;
  return { ...diagnostic, actual_result: actual, recommended_next_action: next };
}
export const outcomeLabel = (value: string, translate: (key: MessageKey) => string) =>
  outcomes[value] ? translate(outcomes[value]) : readableLabel(value);

export function progressLabel(event: ManagementEvent, translate: (key: MessageKey) => string) {
  if (event.message || event.label || event.labels?.length) return event.message || event.label || event.labels?.join(' · ');
  const { event: state, work, domain } = record(event.observation);
  const labels = [event.stage, domain, work, state, event.boundary].filter(
    (value): value is string => typeof value === 'string' && !!value);
  return labels.length ? labels.map(readableLabel).join(' · ') :
    outcomeLabel(event.outcome ?? event.event, translate);
}

export const elapsedLabel = (seconds: number) => new Intl.NumberFormat(i18n.language, {
  style: 'unit', unit: 'second', maximumFractionDigits: 1,
}).format(seconds);

export function ProjectResultSummary({ operation, reviewed, duration = operation.elapsed_seconds }: {
  operation: Operation; reviewed?: NonNullable<ProjectOperationAttempt['binding']>['reviewed']; duration?: number;
}) {
  const { t } = useHubTranslation();
  const result = record(operation.result);
  const outcome = operation.outcome ?? operation.state;
  const effect = registrationEffect(operation);
  const heading = effect === 'create' ? t('project.created') : effect === 'link' ? t('project.linked')
    : effect === 'unlink' ? t('project.unlinked')
      : operation.operation === 'reconnect' && outcome === 'success' ? t('project.reconnected')
      : outcomeLabel(outcome, t);
  const strings = (...values: unknown[]) => [...new Set(values.filter(
    (value): value is string => typeof value === 'string' && !!value.trim()))];
  const folders = strings(result.project_folder, result.project_root, result.source_root, result.git_root);
  const adoption = record(result.configuration_adoption);
  const repository = strings(result.origin, reviewed?.repository ?? adoption.repository_name)
    .filter(value => !folders.includes(value));
  const rows: [MessageKey, string[]][] = [
    ['project.reviewFields.project_id', strings(registrationCompletion(operation)?.project_id ??
      result.project_identity ?? result.project_id ?? result.target_project ?? operation.project)],
    ['project.projectType', strings(result.project_type ?? reviewed?.project_type)],
    ['project.reviewFields.project_folder', folders],
    ['project.reviewFields.repository', repository],
    ['project.reviewFields.scm', strings(result.scm ?? reviewed?.scm)],
    ['project.scmMode', strings(result.management_mode ?? reviewed?.scm_mode).map(mode =>
      mode === 'local' ? t('project.scmLocal') : mode === 'remote' ? t('project.scmRemote') : mode)],
    ['project.elapsed', duration == null ? [] : [elapsedLabel(duration)]],
  ];
  return <section className="management-review project-result" data-result-outcome={outcome}>
    <h3 className="project-outcome" data-outcome={outcome}>{heading}</h3>
    {rows.some(([, values]) => values.length > 0) && <dl>{rows.filter(([, values]) => values.length).map(([label, values]) =>
      <div key={label}><dt>{t(label)}</dt>{values.map(value => <dd key={value}>{value}</dd>)}</div>)}</dl>}
  </section>;
}

export function ProjectOperationDetails({ operation, events, disabled, inspect, cancel, openLog, summarized = false,
  shown = [] }: {
  operation: Operation; events: ManagementEvent[]; disabled: boolean;
  inspect: () => void; cancel: () => void; openLog: () => void;
  summarized?: boolean; shown?: (Diagnostic | undefined)[];
}) {
  const { t } = useHubTranslation();
  const elapsed = elapsedLabel;
  const progress = events.length ? events : [operation.last_progress, operation.last_checkpoint]
    .filter((event): event is ManagementEvent => event != null)
    .sort((a, b) => (a.elapsed_seconds ?? 0) - (b.elapsed_seconds ?? 0));
  const stage = [...progress].reverse().find(event => event.event === 'progress') ?? operation.last_progress;
  const duration = operation.elapsed_seconds ?? progress.at(-1)?.elapsed_seconds;
  const outcome = operation.outcome ?? operation.state;
  const showState = outcome !== operation.state && (operation.terminal || outcome !== 'unverified');
  const [diagnostic] = distinctDiagnostics([operationDiagnostic(operation, events)], shown);
  const presentation = distinctDiagnostics(operationPresentationDiagnostics(operation), shown);
  const evidence = operation.evidence?.filter(item => item.boundary !== 'presentation_diagnostic');
  const name = [operation.project, operationLabel(operation.operation, t)].filter(Boolean).join(' · ');
  const updateRecovery = operation.operation === 'project_update' && operation.project &&
    operation.state !== 'completed' && outcome !== 'completed' && outcome !== 'success' &&
    ([operation.state, outcome].some(value => ['failed', 'cancelled', 'blocked', 'unverified'].includes(value)) ||
      (!operation.terminal && operation.owner_presence === 'dead'));
  const quote = (value: string) => "'" + value.replaceAll("'", "''") + "'";
  return <li tabIndex={-1} data-operation-id={operation.request_id} data-operation-terminal={operation.terminal}
    data-operation-outcome={outcome} data-operation-state={operation.state}>
    {summarized ? <ProjectResultSummary operation={operation} duration={duration} /> : <>
      <strong>{name}</strong>
      <span>{outcomeLabel(outcome, t)}{showState && ' · ' + outcomeLabel(operation.state, t)}</span>
    </>}
    <button disabled={disabled} onClick={inspect}>{t('project.checkResult')}</button>
    {operation.cancellable && !operation.terminal &&
      <button disabled={disabled} onClick={cancel}>{t('project.cancelOperation')}</button>}
    <div className="management-operation-detail">
      {!summarized && (stage || operation.stage) && <small>{t('project.stage')}: {
        stage ? progressLabel(stage, t) : readableLabel(operation.stage!)
      }</small>}
      {!summarized && duration != null && <small>{t('project.elapsed')}: {elapsed(duration)}</small>}
      {diagnostic && <DiagnosticDetails diagnostic={diagnostic} openLog={openLog} />}
      <PresentationDiagnostics items={presentation} openLog={openLog} />
      {updateRecovery && <details>
        <summary>{t('project.recovery')}</summary>
        <p>{t('project.updateRecoveryOwners')}</p>
        <code>{'runner project update --repo-root ' + quote('<original Workspace root>') +
          ' --source-root ' + quote('<original Runner source root>') +
          ' --target-project ' + quote(operation.project!) + ' --resume-request ' + quote(operation.request_id)}</code>
      </details>}
      {!!progress.length && <details><summary>{t('project.progress')}</summary>
        <ol>{progress.map((event, index) => <li key={index}>
          {event.elapsed_seconds != null && <time>{elapsed(event.elapsed_seconds)}</time>}
          <span>{progressLabel(event, t)}</span>
          {event.evidence != null && <ResultEvidence value={event.evidence} />}
        </li>)}</ol>
      </details>}
      {operation.result != null && <details><summary>{t('project.result')}</summary>
        <ResultEvidence value={operationResultEvidence(operation)} />
      </details>}
      {operation.recovery != null && <details><summary>{t('project.recovery')}</summary>
        <ResultEvidence value={operation.recovery} />
      </details>}
      {(!!evidence?.length || !!operation.completed_effect_ids?.length || operation.remaining != null ||
        !!operation.remaining_effect_ids?.length) && <details><summary>{t('project.evidence')}</summary>
        <ResultEvidence value={{ completed_effect_ids: operation.completed_effect_ids ?? [],
          remaining_effect_ids: operation.remaining_effect_ids ?? [] }} />
        {operation.remaining != null && <ResultEvidence value={operation.remaining} />}
        {!!evidence?.length && <ol>{evidence.map((item, index) =>
          <li key={index}><span>{readableLabel(item.boundary)}</span><ResultEvidence value={item.payload} /></li>)}</ol>}
      </details>}
    </div>
  </li>;
}
