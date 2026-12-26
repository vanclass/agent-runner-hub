import { useEffect } from 'react';
import { useHubTranslation } from './i18n';
import { DiagnosticDetails, PresentationDiagnostics } from './ProjectDiagnostic';
import { operationDiagnostic, operationLabel, operationPresentationDiagnostics, outcomeLabel, progressLabel } from './ProjectOperationDetails';
import { isSettingsApply, projectKey, type Operation, type ProjectIdentity } from './projectManagement';
import { asRecord, projectFailure } from './projectManagementResults';
import type { ProjectOperationAttempt } from './ProjectOperationObservation';
import type { useProjectManagement } from './useProjectManagement';

export function latestProjectActivity(projects: ProjectIdentity[], attempts: Iterable<ProjectOperationAttempt>) {
  const ordered = [...attempts].filter(({ operation }) => operation.sequence != null &&
    (isSettingsApply(operation.operation) || ['project_update', 'publication_retry'].includes(operation.operation)))
    .sort((a, b) => b.operation.sequence! - a.operation.sequence!);
  const names = new Map(projects.flatMap(item => item.owner === 'Project' ? [[item.project, item] as const] : []));
  const identities = new Map(projects.flatMap(item => item.owner === 'Project' && item.registration_id
    ? [[item.registration_id, item] as const] : []));
  const latest = new Map<string, ProjectOperationAttempt>();
  const unmatched = new Map<string, ProjectOperationAttempt>();
  for (const attempt of ordered) {
    const item = attempt.operation;
    if (item.owner === 'Workspace') {
      const key = projectKey({ owner: item.owner });
      if (!latest.has(key)) latest.set(key, attempt);
      continue;
    }
    const result = asRecord(item.result);
    const settingsApply = item.operation === 'settings_apply';
    const checkpoint = settingsApply
      ? item.evidence?.filter(event => event.boundary === 'identity_rename_completed').at(-1) : undefined;
    const renamed = settingsApply && item.project && ((result.renamed_from === item.project &&
      typeof result.project_identity === 'string' && result.project_identity) || asRecord(checkpoint?.payload).identity);
    const currentName = typeof renamed === 'string' ? renamed : item.project;
    const identity = item.registration_id ?? result.registration_id;
    const project = typeof identity === 'string' ? identities.get(identity) : currentName && names.get(currentName);
    if (settingsApply && item.project && !names.has(item.project) && !unmatched.has(item.project)) {
      unmatched.set(item.project, attempt);
    }
    if (!project) continue;
    const key = projectKey(project);
    if (!latest.has(key)) latest.set(key, attempt);
  }
  return { latest, unmatched };
}

function displayedTime(operation: Operation) {
  const timestamp = operation.terminal ? operation.completed_at :
    operation.state === 'running' ? operation.started_at : operation.accepted_at;
  if (!timestamp) return;
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return;
  const pad = (value: number) => String(value).padStart(2, '0');
  const day = [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-');
  return { timestamp, label: day + ' ' + [pad(date.getHours()), pad(date.getMinutes())].join(':') };
}

export function ProjectActivityOverview({ model, openDetails }: {
  model: ReturnType<typeof useProjectManagement>; openDetails: (id: string) => void;
}) {
  const { t } = useHubTranslation();
  const connected = model.methods.includes('operations.list');
  const { latest, unmatched } = latestProjectActivity(model.projects, model.observer.attempts.values());
  useEffect(() => {
    if (!connected || !model.methods.includes('operations.get') || model.pending) return;
    if (model.projects.some(item => item.owner === 'Project')) {
      for (const attempt of unmatched.values()) {
        const { operation } = attempt;
        if (!attempt.detailed && !model.projects.some(project => project.owner === 'Project' &&
          operation.registration_id && project.registration_id === operation.registration_id)) {
          void model.observer.fillLatest(attempt.key);
        }
      }
    }
    for (const attempt of latest.values()) {
      const { operation, events } = attempt;
      const outcome = operation.outcome ?? operation.state;
      const diagnostic = operationDiagnostic(operation, events);
      const needsReason = projectFailure(outcome) &&
        (!diagnostic?.actual_result || !diagnostic.recommended_next_action);
      if ((operation.terminal && !operation.outcome) || needsReason) {
        void model.observer.fillLatest(attempt.key);
      }
    }
  });
  return <section aria-labelledby="project-activity-heading">
    <header className="project-content-heading">
      <h2 id="project-activity-heading">{t('project.latestActivity')}</h2>
      <button disabled={!connected || model.pending} onClick={model.refreshOverview}>{t('project.refreshActivity')}</button>
    </header>
    {!connected && !model.connectionIssue && <p>{t('project.connecting')}</p>}
    {connected && <p className="project-muted">{t('project.select')}</p>}
    {connected && !model.projects.some(item => item.owner === 'Project') && <p>{t('project.noRegisteredProjects')}</p>}
    <table className="project-activity-list" aria-labelledby="project-activity-heading">
      <thead><tr>
        <th scope="col">{t('project.activityProject')}</th>
        <th scope="col">{t('project.activityTask')}</th>
        <th scope="col">{t('project.activityState')}</th>
        <th scope="col">{t('project.activityTime')}</th>
      </tr></thead>
      {model.projects.flatMap(project => {
      const key = projectKey(project);
      const attempt = latest.get(key);
      if (!attempt && project.owner === 'Workspace') return [];
      const name = project.owner === 'Workspace' ? t('project.workspace') : project.project;
      if (!attempt) return [<tbody key={key}><tr><th scope="row"><strong>{name}</strong></th>
        <td colSpan={3} className="project-muted">{t('project.noHistory')}</td></tr></tbody>];
      const { operation, events } = attempt;
      const outcome = operation.outcome ?? operation.state;
      const time = displayedTime(operation);
      const diagnostic = operationDiagnostic(operation, events);
      const presentation = operationPresentationDiagnostics(operation);
      const progress = operation.last_progress ?? [...events].reverse().find(event => event.event === 'progress');
      const required = attempt.requirement?.requirement;
      return [<tbody key={key} data-operation-id={operation.request_id}
        data-operation-outcome={outcome} data-operation-terminal={operation.terminal}>
        <tr className="project-activity-summary">
          <th scope="row"><strong>{name}</strong></th>
          <td>{operationLabel(operation.operation, t)}
            {!operation.terminal && progress && <p role="status">{progressLabel(progress, t)}</p>}
          </td>
          <td><span className="project-outcome" data-outcome={outcome} data-required={!!required}>
            {outcomeLabel(outcome, t)}
          </span></td>
          <td>{time ? <time dateTime={time.timestamp}>{time.label}</time> : t('project.timeUnavailable')}</td>
        </tr>
        {projectFailure(outcome) || outcome === 'cancelled' || !operation.terminal || presentation.length > 0 || required
          ? <tr><td colSpan={4} className="project-activity-detail">
              {diagnostic && <DiagnosticDetails diagnostic={diagnostic} />}
              <PresentationDiagnostics items={presentation} />
              {attempt.requirement?.requirement && <p role="status">{String(attempt.requirement.requirement.message ??
                t('project.actionRequired'))}</p>}
              <button onClick={() => openDetails(attempt.key)}>{t('project.diagnostics')}</button>
            </td></tr>
          : null}
      </tbody>];
    })}</table>
  </section>;
}
