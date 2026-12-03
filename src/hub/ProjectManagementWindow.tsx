
import { useRef, useState } from 'react';
import { useHubTranslation } from './i18n';
import { projectKey, type ProjectIdentity } from './projectManagement';
import { outcomeLabel, ProjectOperationDetails } from './ProjectOperationDetails';
import { ProjectRegistrationView, registrationLabels } from './ProjectRegistrationView';
import type { RegistrationEntryPoint } from './useProjectRegistration';
import { ProjectSettingsView } from './ProjectSettingsView';
import { diagnosticText, useProjectManagement } from './useProjectManagement';
import './hub.css';
import './projectManagement.css';

const registrationEntries: RegistrationEntryPoint[] = ['new', 'link', 'reconnect', 'unlink'];
const registrationMethods = ['open', 'view', 'invoke', 'submit', 'back'];

export function ProjectManagement() {
  const { t, tr } = useHubTranslation();
  const model = useProjectManagement();
  const [query, setQuery] = useState('');
  const [showRegistration, setShowRegistration] = useState(false);
  const [dropTarget, setDropTarget] = useState<string>();
  const dragged = useRef<string>();
  const connected = model.methods.includes('projects.list');
  const canOrder = model.methods.includes('projects.order.capture') && model.methods.includes('projects.order.apply');
  const name = (item: ProjectIdentity) => item.owner === 'Workspace' ? t('project.workspace') : item.project;
  const visible = model.projects.filter(item => name(item).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const status = (value: string) => outcomeLabel(value, t);
  const activity = model.activity;
  const operationRows = Object.values(model.operations);
  const canRegister = registrationMethods.every(method => model.methods.includes('registration.' + method));
  const registrationActive = model.registration && !model.registration.closed;
  return <main className="hub project-management" data-theme={model.appearance.theme}>
    <header className="management-header"><h1>{t('project.title')}</h1></header>
    {(model.connectionIssue || model.issue || model.outcome) && <div className="management-feedback">
      {model.connectionIssue && <p role="alert">{t('project.connectionProblem')} {tr(model.connectionIssue)}</p>}
      {model.issue && <p role="alert">{tr(model.issue)}</p>}
      {model.outcome && <p role="status">{status(model.outcome)}</p>}
      {model.connectionIssue && !connected &&
        <button onClick={model.connect} disabled={model.pending}>{t('project.reconnect')}</button>}
    </div>}
    {canRegister && <nav className="management-registration-actions management-buttons" aria-label={t('project.registration')}>
      {registrationEntries.map(kind => <button key={kind} type="button" data-registration-kind={kind}
        aria-pressed={showRegistration && kind === model.registrationEntryPoint && !!model.registration}
        disabled={model.pending || (!!registrationActive && model.registrationEntryPoint !== kind)}
        onClick={() => {
          setShowRegistration(true);
          if (!registrationActive) void model.openRegistration(kind);
        }}>{t(registrationLabels[kind])}</button>)}
    </nav>}
    {model.registrationUncertain && <div className="management-feedback"><p role="alert">
      {t('project.registrationUncertain')}
    </p></div>}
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
              onClick={() => { setShowRegistration(false); void model.openSettings(item); }} onKeyDown={event => {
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
        {model.registration && model.registrationEntryPoint && <div hidden={!showRegistration}>
          <ProjectRegistrationView view={model.registration} entryPoint={model.registrationEntryPoint}
            disabled={model.pending || !canRegister} edit={model.editRegistration} />
        </div>}
        <div hidden={showRegistration && !!model.registration}>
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
        </div>
        {operationRows.length > 0 && <details className="management-operations" open>
          <summary>{t('project.operations')}</summary>
          <ul>{operationRows.map(operation => <ProjectOperationDetails key={operation.request_id}
            operation={operation} events={model.operationEvents[operation.request_id] ?? []}
            disabled={!connected || model.pending || !model.canInspect(operation.request_id)}
            inspect={() => void model.inspect(operation.request_id)} cancel={() => void model.cancel(operation.request_id)} />)}</ul>
        </details>}
      </div>
    </div>
  </main>;
}
