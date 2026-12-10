import { useRef, useState, type MutableRefObject } from 'react';
import { useHubTranslation } from './i18n';
import { draftKey, projectKey, type ProjectIdentity } from './projectManagement';
import { ProjectActivityOverview } from './ProjectActivityOverview';
import { DiagnosticDetails } from './ProjectDiagnostic';
import { operationPresentationDiagnostic, outcomeLabel, ProjectOperationDetails, ProjectResultSummary } from './ProjectOperationDetails';
import { ProjectSettingsView, type SettingsInputMemory } from './ProjectSettingsView';
import type { useProjectManagement } from './useProjectManagement';

export function ProjectSettingsScreen({ model, active, openDetails, windowGeneration }: {
  model: ReturnType<typeof useProjectManagement>; active: boolean; openDetails: (id: string, showLog?: boolean) => void;
  windowGeneration: MutableRefObject<number>;
}) {
  const { t, tr } = useHubTranslation();
  const [query, setQuery] = useState('');
  const [dropTarget, setDropTarget] = useState<string>();
  const dragged = useRef<string>();
  const settingsInputs = useRef<SettingsInputMemory>(new Map());
  const connected = model.methods.includes('projects.list');
  const canOrder = model.methods.includes('projects.order.capture') && model.methods.includes('projects.order.apply');
  const name = (item: ProjectIdentity) => item.owner === 'Workspace' ? t('project.workspace') : item.project;
  const visible = model.projects.filter(item => name(item).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const activity = model.activity;
  const activityDiagnostic = model.releaseDiagnostic ?? (model.view?.diagnostic ? undefined : activity?.diagnostic);
  const status = (value: string) => outcomeLabel(value, t);
  const operationId = model.view?.operation_id ?? model.view?.recovery?.request_id;
  const attempt = operationId ? model.observer.attempts.get(operationId) : undefined;
  const openLog = (id: string) => openDetails(id, true);
  return <div className="management-main" hidden={!active}>
      <aside className="management-projects" aria-label={t('project.list')}>
        <input type="search" aria-label={t('project.search')} placeholder={t('project.searchPlaceholder')} value={query}
          onChange={event => setQuery(event.target.value)} />
        <ul>{visible.map((item, index) => {
          const key = projectKey(item);
          const reorder = connected && canOrder && !model.pending;
          return <li key={key} data-project-key={key} data-drop-target={dropTarget === key} draggable={reorder}
            onDragStart={event => {
              dragged.current = key;
              event.dataTransfer.effectAllowed = 'move';
              event.dataTransfer.setData('text/plain', key);
            }}
            onDragOver={event => {
              if (!reorder || !dragged.current || dragged.current === key) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = 'move';
              setDropTarget(key);
            }}
            onDragLeave={() => setDropTarget(current => current === key ? undefined : current)}
            onDragEnd={() => { dragged.current = undefined; setDropTarget(undefined); }}
            onDrop={event => {
              event.preventDefault();
              if (reorder && dragged.current) void model.reorder(dragged.current, key);
              dragged.current = undefined;
              setDropTarget(undefined);
            }}>
            <button type="button" disabled={!connected || model.pending} title={name(item)}
              aria-current={model.selected && projectKey(model.selected) === key ? 'true' : undefined}
              onClick={() => void model.openSettings(item)} onKeyDown={event => {
                if (!reorder || !event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
                const other = visible[index + (event.key === 'ArrowUp' ? -1 : 1)];
                if (other) { event.preventDefault(); void model.reorder(key, projectKey(other)); }
              }}>
              {name(item)}
            </button>
          </li>;
        })}</ul>
      </aside>
      <div className="management-content" aria-busy={model.pending}>
        {model.selected ? <>
          <button className="project-return" onClick={() => { model.deselect(); model.clearFeedback(); }}>
            ← {t('project.latestActivity')}
          </button>
          {model.view?.workspaceApplied ? <section className="management-settings" aria-label={t('project.settings')}>
            <p role="status">{t('project.workspaceSettingsSaved')}</p>
            <button disabled={model.pending || !connected} onClick={() => void model.openSettings(model.selected!)}>
              {t('project.reopenSettings')}
            </button>
          </section> : model.view ? <ProjectSettingsView key={draftKey(model.view.workerId, model.view.draft_id)}
            view={model.view} projectName={name(model.selected)} active={active} windowGeneration={windowGeneration}
            disabled={model.pending || !connected} edit={model.edit}
            inputMemory={settingsInputs.current} openLog={operationId ? () => openLog(operationId) : undefined} />
            : <p role="status">{model.pending ? t('project.working') : t('project.settingsUnavailable')}</p>}
          {model.view?.closed && model.view.operation_id && !model.view.workspaceApplied &&
            <button disabled={model.pending || !connected} onClick={() => void model.openSettings(model.selected!)}>
              {t('project.reopenSettings')}
            </button>}
          {attempt && (attempt.operation.terminal || attempt.operation.outcome === 'unverified') &&
            <ProjectResultSummary operation={attempt.operation} />}
          {attempt && operationId && (model.view?.recovery?.request_id === operationId ||
            !attempt.operation.terminal || attempt.operation.diagnostic || operationPresentationDiagnostic(attempt.operation)) &&
            <details className="management-operations">
              <summary>{t('project.progress')} · {status(attempt.operation.outcome ?? attempt.operation.state)}</summary>
              <button type="button" onClick={() => openDetails(operationId)}>{t('project.diagnostics')}</button>
              <ul><ProjectOperationDetails operation={attempt.operation} events={attempt.events}
                disabled={!connected || !model.canInspect(operationId)}
                inspect={() => void model.inspect(operationId)} cancel={() => void model.cancel(operationId)}
                openLog={() => openLog(operationId)} /></ul>
            </details>}
          {model.cancelSettings && <button data-settings-cancel disabled={!connected} onClick={model.cancelSettings}>
            {t('project.cancelAction')}
          </button>}
          {model.settingsJobDetail && <p role="alert">{tr(model.settingsJobDetail)}</p>}
          {activity && <div className="management-activity" role="status">
            {activity.requirement && <p>{activity.requirement.message as string || t('project.actionRequired')}</p>}
            {activity.message || activity.label || (activity.outcome && status(activity.outcome))}
            {activity.next_action && <p>{activity.next_action}</p>}
          </div>}
          {activityDiagnostic &&
            <DiagnosticDetails key={activity?.interaction_id} diagnostic={activityDiagnostic}
              openLog={activity?.operation_id ? () => openLog(activity.operation_id!) : undefined} />}
        </> : active && <ProjectActivityOverview model={model} openDetails={openDetails} />}
      </div>
    </div>;
}
