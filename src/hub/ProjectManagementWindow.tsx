
import { useEffect, useRef, useState } from 'react';
import { emitTo, listen } from '@tauri-apps/api/event';
import { useHubTranslation } from './i18n';
import { managementDestinationEvent, projectKey, projectManagementAvailable, readManagementDestination,
  type ManagementDestination, type ProjectIdentity } from './projectManagement';
import { outcomeLabel, ProjectOperationDetails } from './ProjectOperationDetails';
import { ProjectRegistrationView, registrationLabels } from './ProjectRegistrationView';
import type { RegistrationEntryPoint } from './useProjectRegistration';
import { ProjectSettingsView, type SettingsInputMemory } from './ProjectSettingsView';
import { useProjectManagement } from './useProjectManagement';
import { DiagnosticDetails } from './ProjectDiagnostic';
import { ProjectManagementLog } from './ProjectManagementLog';
import { projectFailure, projectResultText, projectUpdate, projectUpdateEvent } from './projectManagementResults';
import './hub.css';
import './projectManagement.css';

const registrationEntries: RegistrationEntryPoint[] = ['new', 'link', 'reconnect', 'unlink'];
const registrationMethods = ['open', 'view', 'invoke', 'submit', 'back'];

export function ProjectManagement() {
  const { t, tr } = useHubTranslation();
  const model = useProjectManagement();
  const [query, setQuery] = useState('');
  const [showRegistration, setShowRegistration] = useState(false);
  const settingsInputs = useRef<SettingsInputMemory>(new Map());
  const [destination, setDestination] = useState<ManagementDestination>();
  const [requestDiagnostic, setRequestDiagnostic] = useState<string>();
  const diagnosticPanel = useRef<HTMLElement>(null);
  const [logShown, setLogShown] = useState(false);
  const [logOperation, setLogOperation] = useState<string>();
  const announced = useRef(new Map<string, string>());
  const published = useRef('');
  const main = useRef<HTMLElement>(null);
  const [dropTarget, setDropTarget] = useState<string>();
  const dragged = useRef<string>();
  const connected = model.methods.includes('projects.list');
  const canOrder = model.methods.includes('projects.order.capture') && model.methods.includes('projects.order.apply');
  const name = (item: ProjectIdentity) => item.owner === 'Workspace' ? t('project.workspace') : item.project;
  const visible = model.projects.filter(item => name(item).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const status = (value: string) => outcomeLabel(value, t);
  const activity = model.activity;
  const operationRows = [...model.observer.attempts.values()];
  const canRegister = registrationMethods.every(method => model.methods.includes('registration.' + method));
  const registrationActive = model.registration && !model.registration.closed;
  const requestIssue = requestDiagnostic && model.observer.requestIssues.get(requestDiagnostic);
  function openLog(id: string) { setLogOperation(id); setLogShown(true); }
  useEffect(() => {
    if (!projectManagementAvailable()) return;
    let disposed = false;
    async function read() {
      if (disposed) return;
      const next = await readManagementDestination();
      if (next && !disposed) setDestination(next);
    }
    const subscription = listen(managementDestinationEvent, () => { void read().catch(() => {}); });
    void subscription.then(read).catch(() => {});
    return () => { disposed = true; void subscription.then(stop => stop()).catch(() => {}); };
  }, []);

  useEffect(() => {
    if (!destination) return;
    if (destination.page !== 'diagnostic') setRequestDiagnostic(undefined);
    if (destination.page === 'diagnostic') {
      const issue = model.observer.requestIssues.get(destination.requestNoticeId);
      if (issue) {
        if (model.registration?.draft_id === issue.draftId) setShowRegistration(true);
        else if (model.selectSettingsDraft(issue.draftId)) setShowRegistration(false);
        setRequestDiagnostic(issue.identity);
      }
    } else if (destination.page === 'operations') {
      const id = destination.operationId;
      const attempt = id ? model.observer.attempts.get(id) : undefined;
      const draftId = attempt?.binding?.draftId;
      if (attempt?.requirement && draftId && !projectFailure(attempt.operation.outcome ?? '')) {
        if (model.registration?.draft_id === draftId) setShowRegistration(true);
        else if (model.selectSettingsDraft(draftId)) setShowRegistration(false);
      }
      if (id) openLog(id); else setLogShown(true);
      const operations = main.current?.querySelector<HTMLDetailsElement>('.management-operations');
      if (operations) {
        operations.open = true;
        const row = id && [...operations.querySelectorAll<HTMLElement>('[data-operation-id]')]
          .find(item => item.dataset.operationId === id);
        (row || operations).scrollIntoView({ block: 'nearest' });
        if (row) row.focus({ preventScroll: true });
      }
    } else {
      if (!canRegister || model.pending) return;
      setShowRegistration(true);
      if (!registrationActive) void model.openRegistration(destination.page);
    }
    setDestination(undefined);
  }, [destination, canRegister, model.pending]);

  useEffect(() => {
    if (requestIssue) diagnosticPanel.current?.focus();
  }, [requestIssue]);

  useEffect(() => {
    for (const attempt of operationRows) {
      const item = attempt.operation;
      const outcome = item.outcome ?? '';
      const attention = (item.terminal || outcome === 'unverified') && projectFailure(outcome);
      const start = attempt.binding?.effect && !announced.current.has(item.request_id);
      if (start || (attention && announced.current.get(item.request_id) !== outcome)) {
        announced.current.set(item.request_id, outcome);
        openLog(item.request_id);
      }
    }
    if (!projectManagementAvailable()) return;
    const update = projectUpdate(operationRows, model.observer.streamDrained, model.observer.requestIssues.values());
    const signature = JSON.stringify(update);
    if (signature === published.current) return;
    published.current = signature;
    void emitTo({ kind: 'WebviewWindow', label: 'main' }, projectUpdateEvent, update).catch(() => {
      if (published.current === signature) published.current = '';
    });
  });
  return <main ref={main} className="hub project-management" data-theme={model.appearance.theme}>
    <header className="management-header"><h1>{t('project.title')}</h1></header>
    {requestIssue && <section ref={diagnosticPanel} tabIndex={-1} className="management-feedback"
      data-request-diagnostic={requestIssue.identity}>
      <p>{projectResultText(requestIssue.effect, requestIssue.project ?? '', requestIssue.outcome)}</p>
      <DiagnosticDetails diagnostic={requestIssue.diagnostic} />
    </section>}
    {(model.connectionIssue || model.issue || model.diagnostic || model.outcome) && <div className="management-feedback">
      {model.connectionIssue && <p role="alert">{t('project.connectionProblem')} {tr(model.connectionIssue)}</p>}
      {model.issue && <p role="alert">{tr(model.issue)}</p>}
      {model.diagnostic && <DiagnosticDetails diagnostic={model.diagnostic} />}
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
            disabled={model.pending || !canRegister} edit={model.editRegistration}
            openLog={model.registration.operation_id ? () => openLog(model.registration!.operation_id!) : undefined} />
        </div>}
        <div hidden={showRegistration && !!model.registration}>
        {model.selected && <h2>{name(model.selected)}</h2>}
        {model.view ? <ProjectSettingsView view={model.view} disabled={model.pending || !connected} edit={model.edit}
          inputMemory={settingsInputs.current}
          openLog={model.view.operation_id ? () => openLog(model.view!.operation_id!) : undefined} />
          : <p>{!connected && !model.connectionIssue ? t('project.connecting') : connected ? t('project.select') : ''}</p>}
        {activity && <div className="management-activity" role="status">
          {activity.requirement && <p>{activity.requirement.message as string || activity.requirement.kind}</p>}
          {activity.message || activity.label || (activity.outcome && status(activity.outcome))}
          {activity.next_action && <p>{activity.next_action}</p>}
          {activity.diagnostic && !model.view?.diagnostic && <DiagnosticDetails diagnostic={activity.diagnostic}
            openLog={activity.operation_id ? () => openLog(activity.operation_id!) : undefined} />}
        </div>}
        {model.view?.busy && !model.view.operation_id && model.view.interaction_id && model.methods.includes('settings.cancel_action') &&
          <button disabled={model.pending || !connected} onClick={() => model.edit('settings.cancel_action',
            { interaction_id: model.view!.interaction_id })}>{t('project.cancelAction')}</button>}
        </div>
        <details className="management-operations" open>
          <summary>{t('project.operations')}</summary>
          {!operationRows.length && <p>{t('project.noOperations')}</p>}
          <ul>{operationRows.map(({ operation, events }) => <ProjectOperationDetails key={operation.request_id}
            operation={operation} events={events} openLog={() => openLog(operation.request_id)}
            disabled={!connected || model.pending || !model.canInspect(operation.request_id)}
            inspect={() => void model.inspect(operation.request_id)} cancel={() => void model.cancel(operation.request_id)} />)}</ul>
        </details>
      </div>
    </div>
    <ProjectManagementLog rows={operationRows} shown={logShown} onShow={setLogShown}
      selected={logOperation} onSelect={setLogOperation} />
  </main>;
}
