
import { useEffect, useRef, useState } from 'react';
import { emitTo, listen } from '@tauri-apps/api/event';
import { useHubTranslation } from './i18n';
import { managementDestinationEvent, projectManagementAvailable, readManagementDestination, setManagementTitle,
  draftKey,
  type ManagementDestination, type ProjectScreen } from './projectManagement';
import { ProjectOperationDetails, outcomeLabel } from './ProjectOperationDetails';
import { registrationLabels } from './ProjectRegistrationView';
import { ProjectRegistrationScreen } from './ProjectRegistrationScreen';
import { ProjectRegistrationActivity } from './ProjectRegistrationActivity';
import type { RegistrationEntryPoint } from './useProjectRegistration';
import { ProjectSettingsScreen } from './ProjectSettingsScreen';
import { useProjectManagement } from './useProjectManagement';
import { DiagnosticDetails, distinctDiagnostics } from './ProjectDiagnostic';
import { ProjectManagementLog } from './ProjectManagementLog';
import { projectFailure, projectResultText, projectUpdate, projectUpdateEvent, registrationExecutionResult } from './projectManagementResults';
import './hub.css';
import './projectManagement.css';
import './projectScreens.css';
import { GodotContext } from './useGodot';
import { GodotManagement } from './GodotManagement';

const registrationEntries: RegistrationEntryPoint[] = ['new', 'link', 'unlink'];

export function ProjectManagement() {
  const { t, tr } = useHubTranslation();
  const model = useProjectManagement();
  const [page, setPage] = useState<ProjectScreen | 'godot'>('management');
  const [needsProjects, setNeedsProjects] = useState(false);
  useEffect(() => {
    if (model.ready && needsProjects) void model.connect();
  }, [model.ready, needsProjects]);
  const [destination, setDestination] = useState<ManagementDestination>();
  const [diagnosticId, setDiagnosticId] = useState<string>();
  const [operationId, setOperationId] = useState<string>();
  const [settlement, setSettlement] = useState<{ id: string; completedAt: string }>();
  const [inspectedSettlement, setInspectedSettlement] = useState<typeof settlement>();
  const [logShown, setLogShown] = useState(false);
  const published = useRef('');
  const diagnostics = useRef<HTMLElement>(null);
  const windowGeneration = useRef(0);
  const connected = model.methods.includes('projects.list');
  const wizard = page !== 'management' && page !== 'godot';
  const canRegister = wizard && model.canRegister(page);
  const title = t(wizard ? registrationLabels[page] : page === 'godot' ? 'godot.title' : 'project.title');
  const requestIssue = diagnosticId ? model.observer.requestIssues.get(diagnosticId) : undefined;
  const detail = operationId ? settlement ? model.observer.settlement(operationId, settlement.completedAt)
    : model.observer.attempts.get(operationId) : undefined;
  const operations = [...model.observer.attempts.values()];
  const registration = wizard ? model.registrations[page] : undefined;
  const registrationRefreshing = wizard && model.registrationRefreshing[page];
  const currentDraft = page === 'management' ? model.view : registration;
  const language = model.appearance.language;
  useEffect(() => {
    if (!connected || operationId || model.pending || registrationRefreshing || !currentDraft ||
        currentDraft.busy || currentDraft.closed || (currentDraft.language ?? 'en') === language) return;
    const request = page === 'management' && model.view
      ? model.localizeSettings(model.view, language)
      : wizard && model.registrations[page]
        ? model.localizeRegistration(page, model.registrations[page]!, language) : undefined;
    void request?.catch(() => {});
  }, [connected, operationId, model.pending, registrationRefreshing, page, currentDraft, language]);
  const interrupted = !currentDraft && page !== 'management' ? [...operations].reverse().find(attempt =>
    attempt.binding?.entryPoint === page && attempt.operation.outcome === 'unverified') : undefined;
  const registrationOperation = registration && model.observer.registrationAttempt(registration);
  const request = wizard ? model.registrationRequests[page] : undefined;
  const notice = request?.noticeId ? model.observer.requestIssues.get(request.noticeId) : undefined;
  const registrationRequest = request?.noticeId ? (notice && { ...request, diagnostic: notice.diagnostic }) : request;
  const [requestDetails, setRequestDetails] = useState<string>();
  const showingRequest = !requestIssue && !!registrationRequest && requestDetails === registrationRequest.id;
  const registrationActivity = registrationRequest ? undefined : registrationOperation ?? interrupted;
  const settingsOperation = model.view?.operation_id ?? model.view?.recovery?.request_id;
  const logRow = operationId ? detail : page === 'management'
    ? (settingsOperation ? model.observer.attempts.get(settingsOperation) : undefined)
    : (registration ? model.observer.registrationLog(registration) : interrupted);

  function openDetails(id: string, showLog = false, completedAt?: string) {
    setOperationId(id);
    setSettlement(completedAt ? { id, completedAt } : undefined);
    setLogShown(showLog);
    const attempt = model.observer.attempts.get(id);
    if (!completedAt && connected && model.canInspect(id) && attempt && !attempt.detailed) void model.observer.fillLatest(id);
  }

  useEffect(() => {
    if (!operationId || !settlement) return;
    let current = true;
    void model.observer.inspect(settlement.id, settlement.completedAt).then(() => {
      if (current) setInspectedSettlement(settlement);
    });
    return () => { current = false; };
  }, [model.observer, operationId, settlement]);

  useEffect(() => {
    if (!projectManagementAvailable()) return;
    let disposed = false;
    async function read() {
      if (disposed) return;
      const next = await readManagementDestination();
      if (disposed) return;
      if (next) setDestination(next);
      if (next?.page !== 'godot' && (next || !windowGeneration.current)) setNeedsProjects(true);
    }
    const subscription = listen(managementDestinationEvent, () => {
      ++windowGeneration.current;
      void read().catch(() => {});
    });
    const hidden = listen('project-management-hidden', () => { ++windowGeneration.current; });
    void subscription.then(read).catch(() => {});
    return () => {
      disposed = true;
      for (const event of [subscription, hidden]) void event.then(stop => stop()).catch(() => {});
    };
  }, []);

  useEffect(() => {
    if (!destination) return;
    if (model.pending && destination.page !== 'operations' && destination.page !== 'diagnostic') return;
    model.clearFeedback();
    setDiagnosticId(undefined);
    setRequestDetails(undefined);
    setOperationId(undefined);
    setLogShown(false);

    function showDraft(id?: string | null, workerId?: number) {
      const kind = model.registrationEntryForDraft(id, workerId);
      if (kind) setPage(kind);
      else {
        setPage('management');
        if (!id || !model.selectSettingsDraft(id, workerId)) model.deselect();
      }
    }

    if (destination.page === 'godot') {
      setPage('godot');
    } else if (destination.page === 'diagnostic') {
      const issue = model.observer.requestIssues.get(destination.requestNoticeId);
      showDraft(issue?.draftId, issue?.workerId);
      if (issue) setDiagnosticId(issue.identity);
    } else if (destination.page === 'operations') {
      const id = destination.operationId;
      const attempt = id ? model.observer.attempts.get(id) : undefined;
      if (attempt?.binding?.entryPoint) setPage(attempt.binding.entryPoint);
      else showDraft(attempt?.binding?.draftId ?? attempt?.operation.draft_id, attempt?.workerId);
      if (id) openDetails(id, true, destination.completedAt);
    } else if (destination.page === 'management' || registrationEntries.includes(destination.page)) {
      setPage(destination.page);
      if (destination.page !== 'management') {
        if (model.canRegister(destination.page)) void model.openRegistration(destination.page, true);
        else if (model.pending) return;
        else if (!connected && !model.connectionIssue) return;
      }
    }
    setDestination(undefined);
  }, [destination, canRegister, connected, model.pending, model.connectionIssue]);

  useEffect(() => {
    if (requestIssue || detail) diagnostics.current?.focus({ preventScroll: true });
  }, [diagnosticId, operationId]);

  useEffect(() => {
    document.title = title;
    if (projectManagementAvailable()) void setManagementTitle(title, model.appearance.language).catch(() => {});
  }, [title, model.appearance]);

  useEffect(() => {
    if (!projectManagementAvailable()) return;
    const update = projectUpdate(operations, model.observer.streamDrained, model.observer.requestIssues.values(),
      Object.values(model.jobs));
    const signature = JSON.stringify(update);
    if (signature === published.current) return;
    published.current = signature;
    void emitTo({ kind: 'WebviewWindow', label: 'main' }, projectUpdateEvent, update).catch(() => {
      if (published.current === signature) published.current = '';
    });
  });

  const feedback = model.outcome && (projectFailure(model.outcome) || model.outcome === 'cancelled');
  const [requestDiagnostic] = distinctDiagnostics([model.diagnostic], [requestIssue?.diagnostic, model.view?.diagnostic,
    model.view?.component_currency?.diagnostic, ...(model.view?.presentation_diagnostics ?? [])]);
  return <main className="hub project-management project-screens" data-theme={model.appearance.theme} data-project-screen={page}>
    <header className="management-header"><h1>{title}</h1></header>
    {requestIssue && <section ref={diagnostics} tabIndex={-1} className="management-feedback"
      data-request-diagnostic={requestIssue.identity}>
      <p>{projectResultText(requestIssue.effect, requestIssue.project ?? '', requestIssue.outcome)}</p>
      <DiagnosticDetails diagnostic={requestIssue.diagnostic} />
    </section>}
    {(model.connectionIssue || (page === 'management' && (model.issue || requestDiagnostic || feedback))) && <div className="management-feedback">
      {model.connectionIssue && <p role="alert">{t('project.connectionProblem')} {tr(model.connectionIssue)}</p>}
      {page === 'management' && model.issue && <p role="alert">{tr(model.issue)}</p>}
      {page === 'management' && requestDiagnostic && <DiagnosticDetails diagnostic={requestDiagnostic} />}
      {page === 'management' && feedback && <p role="status">{outcomeLabel(model.outcome!, t)}</p>}
      {model.connectionIssue &&
        <button onClick={model.connect} disabled={model.pending}>{t('project.reconnect')}</button>}
    </div>}
    {page === 'godot' && model.ready && <GodotManagement godot={model.godot} />}
    <GodotContext.Provider value={model.methods.includes('godot.product') ? model.godot : undefined}>
    <ProjectSettingsScreen model={model} active={page === 'management' && !operationId}
      windowGeneration={windowGeneration} openDetails={openDetails} />
    {registrationEntries.map(kind => {
      const view = model.registrations[kind];
      return view && <ProjectRegistrationScreen key={draftKey(view.workerId, view.draft_id)} kind={kind} view={view}
        attempt={model.observer.registrationAttempt(view)}
        active={page === kind && !operationId && !showingRequest} windowGeneration={windowGeneration}
        disabled={model.pending || !model.canRegister(kind) || !!model.registrationRefreshing[kind]}
        navigate={!!model.registrationNavigation?.includes(kind)}
        fieldEdit={!!model.registrationFieldEdit?.includes(kind)}
        edit={(method, params, expected = view) => model.editRegistration(kind, method, params, expected)}
        isCurrent={candidate => model.registrationCurrent(kind, candidate)}
        refresh={model.canRefreshRegistration(kind) ? () => model.refreshRegistration(kind) : undefined}
        retry={() => void model.openRegistration(kind)}
        returnToManagement={closedSelector => {
          if (!closedSelector || model.leaveClosedRegistrationSelector(kind, closedSelector)) {
            setDestination({ page: 'management' });
          }
        }} />;
    })}
    </GodotContext.Provider>
    {wizard && !model.registrations[page] && !operationId && !showingRequest && <section className="management-content">
      {!model.pending && (canRegister
        ? <button onClick={() => model.openRegistration(page)}>{t(registrationLabels[page])}</button>
        : connected && <p role="status">{t('project.registrationUnavailable')}</p>)}
    </section>}
    {operationId && <section ref={diagnostics} tabIndex={-1} className="management-content project-operation-screen">
      <header className="project-content-heading">
        <h2>{t('project.diagnostics')}</h2>
        <button onClick={() => { setOperationId(undefined); setLogShown(false); }}>{t('menu.back')}</button>
      </header>
      {detail ? <ul className="management-operations"><ProjectOperationDetails
        operation={detail.operation} events={detail.events}
        summarized={detail.operation.terminal || detail.operation.outcome === 'unverified'}
        openLog={() => setLogShown(true)}
        disabled={!connected || !model.canInspect(operationId)}
        inspect={() => void model.inspect(operationId)} cancel={() => void model.cancel(operationId)} /></ul>
        : <p role="status">{t(!settlement ? 'project.noOperations'
          : inspectedSettlement === settlement
            ? 'project.updateSettlementUnavailable' : 'project.inspectingSettlement')}</p>}
    </section>}
    {showingRequest && <section className="management-content project-operation-screen"
      data-request-diagnostic={registrationRequest.id}>
      <header className="project-content-heading"><h2>{t('project.diagnostics')}</h2>
        <button autoFocus onClick={() => setRequestDetails(undefined)}>{t('menu.back')}</button>
      </header>
      <p role="status">{outcomeLabel(registrationRequest.outcome, t)}</p>
      {registrationRequest.issue && <p role="alert">{tr(registrationRequest.issue)}</p>}
      {registrationRequest.diagnostic && <DiagnosticDetails diagnostic={registrationRequest.diagnostic} />}
    </section>}
    {wizard && !operationId && !showingRequest && !requestIssue && <ProjectRegistrationActivity
      operation={registrationActivity?.operation}
      request={registrationRequest}
      processing={!!registration?.busy || model.pending || !!registrationRefreshing}
      uncertain={!!registration?.unavailable && !registrationActivity?.operation.terminal}
      summarized={!!registrationExecutionResult(registrationOperation)}
      checkResult={registrationRequest && (registrationRequest.diagnostic || registrationRequest.issue)
        ? () => setRequestDetails(registrationRequest.id)
        : registrationActivity ? () => openDetails(registrationActivity.key) : undefined}
      openLog={registrationActivity ? () => setLogShown(true) : undefined}
      cancel={registrationActivity && model.canInspect(registrationActivity.key)
        ? () => void model.cancel(registrationActivity.key) : undefined} />}
    <ProjectManagementLog visible={wizard || !!operationId || !!logRow}
      row={logRow} shown={logShown} onShow={setLogShown} />
  </main>;
}
