
import { useRef, useState } from 'react';
import { useHubTranslation, type MessageKey } from './i18n';
import { projectKey, type ProjectIdentity } from './projectManagement';
import { ProjectSettingsView } from './ProjectSettingsView';
import { diagnosticText, useProjectManagement } from './useProjectManagement';
import './hub.css';
import './projectManagement.css';

const outcomes: Record<string, MessageKey> = {
  accepted: 'project.accepted', success: 'project.success', unchanged: 'project.unchanged',
  rejected: 'project.rejected', failed: 'project.failed', partial: 'project.partial',
  cancelled: 'project.cancelled', unverified: 'project.unverified',
};

export function ProjectManagement() {
  const { t, tr } = useHubTranslation();
  const model = useProjectManagement();
  const [query, setQuery] = useState('');
  const [dropTarget, setDropTarget] = useState<string>();
  const dragged = useRef<string>();
  const connected = model.methods.includes('projects.list');
  const canOrder = model.methods.includes('projects.order.capture') && model.methods.includes('projects.order.apply');
  const name = (item: ProjectIdentity) => item.owner === 'Workspace' ? t('project.workspace') : item.project;
  const visible = model.projects.filter(item => name(item).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const status = (value: string) => outcomes[value] ? t(outcomes[value]) : value;
  const activity = model.activity;
  const operationRows = Object.values(model.operations);
  return <main className="hub project-management" data-theme={model.appearance.theme}>
    <header className="management-header"><h1>{t('project.title')}</h1></header>
    {(model.connectionIssue || model.issue || model.outcome) && <div className="management-feedback">
      {model.connectionIssue && <p role="alert">{t('project.connectionProblem')} {tr(model.connectionIssue)}</p>}
      {model.issue && <p role="alert">{tr(model.issue)}</p>}
      {model.outcome && <p role="status">{status(model.outcome)}</p>}
      {model.connectionIssue && !connected &&
        <button onClick={model.connect} disabled={model.pending}>{t('project.reconnect')}</button>}
    </div>}
    <div className="management-main">
      <aside className="management-projects" aria-label={t('project.list')}>
        <input type="search" aria-label={t('project.search')} placeholder={t('project.search')} value={query}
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
        {model.selected && <h2>{name(model.selected)}</h2>}
        {model.view ? <ProjectSettingsView view={model.view} disabled={model.pending || !connected} edit={model.edit} />
          : <p>{!connected && !model.connectionIssue ? t('project.connecting') : connected ? t('project.select') : ''}</p>}
        {activity && <div className="management-activity" role="status">
          {activity.requirement && <p>{activity.requirement.message as string || activity.requirement.kind}</p>}
          {activity.message || activity.label || (activity.outcome && status(activity.outcome))}
          {activity.next_action && <p>{activity.next_action}</p>}
          {activity.diagnostic && <p>{diagnosticText(activity.diagnostic)}</p>}
        </div>}
        {model.view?.busy && !model.view.operation_id && model.view.interaction_id && model.methods.includes('settings.cancel_action') &&
          <button disabled={model.pending || !connected} onClick={() => model.edit('settings.cancel_action',
            { interaction_id: model.view!.interaction_id })}>{t('project.cancelAction')}</button>}
        {operationRows.length > 0 && <details className="management-operations" open>
          <summary>{t('project.operations')}</summary>
          <ul>{operationRows.map(operation => <li key={operation.request_id} data-operation-id={operation.request_id}
            data-operation-terminal={operation.terminal} data-operation-outcome={operation.outcome ?? operation.state}>
            <span>{operation.project ?? ''} {operation.operation} · {status(operation.outcome ?? operation.state)}</span>
            <button disabled={!connected || model.pending} onClick={() => void model.inspect(operation.request_id)}
              title={operation.request_id}>{t('project.checkResult')}</button>
            {operation.cancellable && !operation.terminal &&
              <button disabled={!connected || model.pending} onClick={() => void model.cancel(operation.request_id)}>
                {t('project.cancelOperation')}
              </button>}
            {operation.diagnostic && <small>{diagnosticText(operation.diagnostic)}</small>}
          </li>)}</ul>
        </details>}
      </div>
    </div>
  </main>;
}
