import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { initializeHubLanguage, useHubTranslation } from './i18n';
import { DiagnosticDetails, Review } from './ProjectDiagnostic';
import type { Appearance, Diagnostic } from './projectManagement';
import { WorkloadManagementLog, WorkloadStatus, activeActivity } from './WorkloadManagementLog';
import { useWorkloadOperations, type Activity } from './useWorkloadOperations';
import { WorkloadActionStatus, WorkloadConfirmation } from './WorkloadActionPresentation';
import {
  actionDelivery, candidateAction, candidateKey, candidateStatus, connectWorkloads, identityKey, kindLabels, kinds, listenWorkload, openWorkloadFolder,
  pageLabels, readWorkloadAppearance, readWorkloadDestination, statusLabels, supportsScope, workloadDiagnostic,
  workloadResult, WorkloadRequestError, type Action, type Candidate, type Candidates, type Connection, type Destination, type ExportPlan,
  type ExportRequest, type Inventory, type InventoryRow, type Kind, type Page, type Selector, type Target,
} from './workloadManagement';
import './projectManagement.css';
import './workloadManagement.css';

type Observation = Inventory | Candidates;
type Decision =
  | { kind: 'export'; plan: ExportPlan; target: Selector; label: string; connectionId: number; request?: ExportRequest }
  | { kind: 'cleanup'; target: Selector; label: string; row?: InventoryRow; policy?: string }
  | { kind: 'tag'; target: Selector; label: string; tag: string }
  | { kind: 'resolve'; label: string; action: Action; scope: Selector['scope']; connectionId: number; result: Candidates };
const pages: Page[] = ['manage', 'recover', 'reissue', 'settle', 'export', 'cleanup'];
const rowKey = (row: InventoryRow | Candidate) => 'eligible' in row ? candidateKey(row) : identityKey(row.workload);
const recordedStatus = (row: InventoryRow | Candidate) => 'eligible' in row
  ? candidateStatus(row) : row.reservation ?? row.classification;

function DecisionDialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return <dialog ref={dialog} className="workload-dialog" onCancel={event => { event.preventDefault(); close(); }}
    aria-labelledby="workload-dialog-title">
    <h2 id="workload-dialog-title">{title}</h2>{children}
  </dialog>;
}

export function WorkloadManagement() {
  const { t } = useHubTranslation();
  const [appearance, setAppearance] = useState<Appearance>({ language: 'en', theme: 'light' });
  const [connection, setConnection] = useState<Connection>();
  const [connectionIssue, setConnectionIssue] = useState<Diagnostic>();
  const [connecting, setConnecting] = useState(true);
  const [page, setPage] = useState<Page>('manage');
  const destinationPage = useRef<Page>('manage');
  const [kind, setKind] = useState<Kind>('direct-run');
  const [projectIndex, setProjectIndex] = useState(0);
  const [roleIndex, setRoleIndex] = useState(0);
  const [projects, setProjects] = useState<Target[]>();
  const [projectsIssue, setProjectsIssue] = useState<Diagnostic>();
  const [status, setStatus] = useState('');
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [cache, setCache] = useState(new Map<string, Observation>());
  const [issue, setIssue] = useState<{ key: string; detail: Diagnostic }>();
  const [logShown, setLogShown] = useState(false);
  const [activity, setActivity] = useState<number>();
  const [decision, setDecision] = useState<Decision>();
  const [effectIssue, setEffectIssue] = useState<Diagnostic>();
  const [busy, setBusy] = useState(false);
  const busyGuard = useRef(false);
  const pendingExport = useRef<ExportRequest>();
  const [exportRequest, setExportRequest] = useState<ExportRequest>();
  const seenExports = useRef(new Set<string>());
  const projectsRequest = useRef<{ id: number; result: Promise<{ projects: Target[] }> }>();
  const inFlight = useRef(new Map<string, Promise<Observation>>());
  const scopeRevision = useRef(new Map<string, number>());
  const list = useRef<HTMLDivElement>(null);
  const scrollPositions = useRef(new Map<string, number>());
  const link = useRef<Connection>();
  const action = candidateAction(page);
  const view = page === 'cleanup' ? 'cleanup' : 'export';
  const scope = kind === 'task-run' ? projects?.[projectIndex] && { kind, project: projects[projectIndex] }
    : kind === 'subagent-run' ? connection?.catalog.roles[roleIndex] && { kind, role_id: connection.catalog.roles[roleIndex].role_id }
    : { kind };
  const scopeKey = scope && JSON.stringify(scope);
  const revision = scopeKey ? scopeRevision.current.get(scopeKey) ?? 0 : 0;
  const key = scopeKey && JSON.stringify([scopeKey, action ?? view]);
  const observation = key ? cache.get(key) : undefined;
  const inventory = observation && 'bulk_cleanup' in observation ? observation : undefined;
  const candidates = observation && 'diagnostics' in observation ? observation : undefined;

  useLayoutEffect(() => {
    if (key && observation && list.current) list.current.scrollTop = scrollPositions.current.get(key) ?? 0;
  }, [key, observation]);

  function invalidate(request: { method: string; target?: Selector }, outcome: string) {
    if (!request.target || outcome === 'outcome_unknown' || request.method.startsWith('export.')) return;
    const scope = JSON.stringify(request.target.scope);
    scopeRevision.current.set(scope, (scopeRevision.current.get(scope) ?? 0) + 1);
    setCache(previous => new Map([...previous].filter(([key]) => JSON.parse(key)[0] !== scope)));
    setIssue(current => current && JSON.parse(current.key)[0] === scope ? undefined : current);
  }
  const { log, reservations, run, local, selectedAction, actionReady, startAction, respondAction, operationBusy } =
    useWorkloadOperations(connection, invalidate);
  const actionBusy = !!selectedAction && selectedAction.update.stage !== 'finished';
  const confirmation = selectedAction?.update.interaction;

  async function connect() {
    setConnecting(true);
    setConnectionIssue(undefined);
    try {
      const next = await connectWorkloads();
      if (link.current?.id !== next.id) {
        setCache(new Map());
        setIssue(undefined);
        setProjects(undefined);
        setProjectsIssue(undefined);
      }
      link.current = next;
      setConnection(next);
    } catch (error) { setConnectionIssue(workloadDiagnostic(error)); }
    finally { setConnecting(false); }
  }

  function navigate({ page: next }: Destination) {
    if (next === destinationPage.current) return;
    destinationPage.current = next;
    setPage(next);
    setKind(previous => supportsScope(next, previous) ? previous
      : next === 'reissue' ? 'issue_runs' : next === 'settle' ? 'task-run' : 'direct-run');
    setStatus('');
    setEffectIssue(undefined);
  }

  useEffect(() => {
    let live = true;
    function appearanceChanged(next: Appearance) {
      if (!live || !next) return;
      setAppearance(next);
      initializeHubLanguage(next.language);
    }
    async function destinationChanged() {
      if (!live) return;
      const destination = await readWorkloadDestination();
      if (!live || !destination) return;
      navigate(destination);
      const request = destination.page === 'export' ? destination.exportRequest : undefined;
      if (!request || seenExports.current.has(request.id)) return;
      seenExports.current.add(request.id);
      if (pendingExport.current) {
        exportFailure(request, 'WORKLOAD_EXPORT_BUSY');
        return;
      }
      pendingExport.current = request;
      setExportRequest(request);
    }
    const appearance = listenWorkload<Appearance>('appearance', appearanceChanged);
    const dest = listenWorkload('destination', () => { void destinationChanged().catch(() => {}); });
    const events = listenWorkload<{ kind: string; failure?: unknown }>('event', notice => {
      if (!live || notice.kind !== 'failure') return;
      link.current = undefined;
      setConnection(undefined);
      setDecision(undefined);
      setConnectionIssue(workloadDiagnostic(notice.failure));
    });
    void appearance.then(readWorkloadAppearance).then(appearanceChanged).catch(() => {});
    void dest.then(destinationChanged).catch(() => {});
    void events.then(() => { if (live) return connect(); }).catch(error => {
      if (live) { setConnecting(false); setConnectionIssue(workloadDiagnostic(error)); }
    });
    return () => {
      live = false;
      for (const subscription of [appearance, dest, events]) void subscription.then(stop => stop()).catch(() => {});
    };
  }, []);

  useEffect(() => {
    if (!connection || kind !== 'task-run' || projects || projectsIssue) return;
    let live = true;
    if (projectsRequest.current?.id !== connection.id) {
      projectsRequest.current = { id: connection.id, result: workloadResult(connection.id, 'projects') };
    }
    void projectsRequest.current.result.then(result => {
      if (live) {
        setProjects(result.projects);
        setProjectIndex(previous => previous < result.projects.length ? previous : 0);
      }
    }, error => { if (live) setProjectsIssue(workloadDiagnostic(error)); });
    return () => { live = false; };
  }, [connection, kind, projects, projectsIssue]);

  useEffect(() => {
    if (!connection || !scope || !scopeKey || !key || observation || issue?.key === key) return;
    let live = true;
    const requestKey = JSON.stringify([connection.id, key, revision]);
    let request = inFlight.current.get(requestKey);
    if (!request) {
      request = workloadResult<Observation>(connection.id, action ? 'actions.discover' : 'inventory',
        action ? { scope, action } : { scope, view }).finally(() => inFlight.current.delete(requestKey));
      inFlight.current.set(requestKey, request);
    }
    void request.then(result => {
      if (link.current?.id === connection.id && (scopeRevision.current.get(scopeKey) ?? 0) === revision)
        setCache(previous => new Map(previous).set(key, result));
    }, error => { if (live) setIssue({ key, detail: workloadDiagnostic(error) }); });
    return () => { live = false; };
  }, [connection, key, observation, issue, revision]);

  async function folder(path: string) {
    try { await openWorkloadFolder(path); }
    catch (error) { setEffectIssue(workloadDiagnostic(error)); local('folder', path, error); setLogShown(true); }
  }

  const rows = observation?.rows ?? [];
  const rowStatus = (row: InventoryRow | Candidate) =>
    ('eligible' in row ? undefined : reservations.get(identityKey(row.workload))?.state) ?? recordedStatus(row);
  const statuses = [...new Set(rows.map(rowStatus).filter((item): item is string => !!item))];
  const activeStatus = statuses.includes(status) ? status : '';
  const visible = rows.filter(row => !activeStatus || rowStatus(row) === activeStatus);
  const row = visible.find(item => key && rowKey(item) === selected[key]) ?? visible[0];
  const chosen = row && !('eligible' in row) ? row : undefined;
  const candidate = row && 'eligible' in row ? row : undefined;
  const target = scope && chosen ? { scope, workload: chosen.workload } : undefined;
  const targetName = (target: Target | null | undefined) => target?.owner === 'Workspace' ? t('project.workspace') : target?.project ?? '';
  const scopeName = scope?.project ? targetName(scope.project) : scope?.role_id
    ? connection?.catalog.roles[roleIndex]?.name ?? scope.role_id : t(kindLabels[kind]);
  const methods = connection?.methods ?? [];
  const allows = (method: string) => methods.includes(method);
  const has = (action: string) => chosen?.actions.includes(action) && (action === 'open_folder' || allows(action));
  const selectedReservation = chosen && reservations.get(identityKey(chosen.workload));
  const isExporting = log.some(item => item.method === 'export.start' && activeActivity(item));
  const scopeCleaning = log.some(item => item.method.startsWith('cleanup.') && item.target &&
    JSON.stringify(item.target.scope) === scopeKey && activeActivity(item));
  const cannotAct = busy || !connection || !observation;
  const canClean = view === 'cleanup' || page === 'manage';
  const manageActions = !action && !!scope && !!connection && !!observation;

  async function perform(work: (link: Connection) => Promise<void>) {
    if (!connection || busyGuard.current) return;
    busyGuard.current = true;
    setBusy(true);
    setEffectIssue(undefined);
    try { await work(connection); }
    catch (error) { setEffectIssue(workloadDiagnostic(error)); setLogShown(true); }
    finally { busyGuard.current = false; setBusy(false); }
  }

  function refresh() {
    if (!connection) { void connect(); return; }
    if (projectsIssue) { projectsRequest.current = undefined; setProjectsIssue(undefined); }
    if (!key) return;
    setCache(previous => { const next = new Map(previous); next.delete(key); return next; });
    setIssue(undefined);
    setEffectIssue(undefined);
  }

  async function startExport(link: Connection, item: Extract<Decision, { kind: 'export' }>, strategy?: string) {
    const response = await run<ExportPlan>(link, { method: 'export.start', target: item.target, identity: item.label,
      requestId: item.request?.id, sourceTabName: item.request?.sourceTabName,
      params: { ...item.target, ...(strategy ? { strategy } : {}) } }, true);
    if (response.outcome === 'decision_required' && response.result && item.connectionId === currentLinkId())
      setDecision({ ...item, plan: response.result });
    else { setActivity(undefined); setLogShown(true); }
  }

  function exportStart(item: Extract<Decision, { kind: 'export' }>, strategy?: string) {
    setDecision(undefined);
    if (item.connectionId === currentLinkId()) void perform(link => startExport(link, item, strategy));
  }

  const currentLinkId = () => link.current?.id;
  async function prepareExport(origin: Connection, target: Selector, label: string, request?: ExportRequest) {
    if (origin.id !== currentLinkId() || !target.workload) return;
    const response = await run<ExportPlan>(origin, { method: 'export.prepare', identity: target.workload.identity, params: target });
    if (!response.result || origin.id !== currentLinkId()) return;
    const item = { kind: 'export' as const, plan: response.result, target, label, request, connectionId: origin.id };
    if (request && !item.plan.collision) await startExport(origin, item);
    else setDecision(item);
  }

  function exportFailure(request: ExportRequest, code: string) {
    const error = new WorkloadRequestError('not_sent', { failure_code: code });
    local('export.prepare', request.sourceTabName, error);
    setEffectIssue(workloadDiagnostic(error));
    setLogShown(true);
  }

  async function taskExportSelector(link: Connection, { scope, taskNumber }: Extract<ExportRequest['selection'], { taskNumber: string }>) {
    const scopeKey = JSON.stringify(scope);
    const key = JSON.stringify([scopeKey, 'export']);
    const matching = (observation?: Observation) => observation && 'bulk_cleanup' in observation
      ? observation.rows.filter(({ workload }) => workload.kind === 'task-run' && workload.identity === taskNumber
        && typeof workload.target_folder === 'string' && workload.target_folder.trim()) : [];
    let rows = matching(cache.get(key));
    if (!rows.length) {
      const requestKey = JSON.stringify([link.id, key, scopeRevision.current.get(scopeKey) ?? 0]);
      rows = matching(await (inFlight.current.get(requestKey) ??
        workloadResult<Inventory>(link.id, 'inventory', { scope, view: 'export' })));
    }
    if (rows.length === 1) return { scope, workload: rows[0].workload };
  }

  useEffect(() => {
    if (!exportRequest || pendingExport.current !== exportRequest || (!connection && connecting)) return;
    pendingExport.current = undefined;
    setExportRequest(undefined);
    if (!connection) { exportFailure(exportRequest, 'WORKLOAD_EXPORT_CONNECTION_UNAVAILABLE'); return; }
    if (busyGuard.current || operationBusy() || decision) { exportFailure(exportRequest, 'WORKLOAD_EXPORT_BUSY'); return; }
    const { selection } = exportRequest;
    void perform(async link => {
      if (!link.methods.includes('export.prepare') || !link.methods.includes('export.start')) {
        exportFailure(exportRequest, 'WORKLOAD_EXPORT_UNAVAILABLE');
        return;
      }
      const selector = 'selector' in selection ? selection.selector : await taskExportSelector(link, selection);
      if (selector) await prepareExport(link, selector, selector.workload.identity, exportRequest);
      else exportFailure(exportRequest, 'WORKLOAD_SELECTION_UNAVAILABLE');
    });
  }, [exportRequest, connection, connecting]);

  function cancelActivity(item: Activity) {
    if (item.connectionId !== connection?.id || !item.operation) return;
    if (item.method === 'export.start') void perform(async link => {
      await run(link, { method: 'export.cancel', identity: item.identity, params: { operation_id: item.operation!.operation_id } }, true);
    });
    else if (item.target) cancelWaiting(item.target, item.identity);
  }

  function cancelWaiting(target: Selector, identity: string) {
    void perform(async link => { await run(link, { method: 'cleanup.cancel', target, identity, params: target }, true); });
  }

  function resolve(action: Action, selector: Selector, label: string) {
    void perform(async origin => {
      const response = await run<Candidates>(origin, { method: 'actions.resolve', identity: label, params: { ...selector, action } });
      if (response.result && origin.id === link.current?.id)
        setDecision({ kind: 'resolve', action, label, result: response.result, scope: selector.scope, connectionId: origin.id });
    });
  }

  function execute(action: Action, candidate: Candidate, scope: Selector['scope'], connectionId?: number) {
    if (!link.current || link.current.id !== connectionId || !candidate.workload || !actionDelivery(action, candidate)) return;
    setDecision(undefined);
    startAction(link.current, action, candidate, { scope, workload: candidate.workload });
  }

  const documentDate = (value: string) => {
    const date = new Date(value);
    return Number.isNaN(date.valueOf()) ? value : date.toLocaleString(appearance.language, { dateStyle: 'medium', timeStyle: 'short' });
  };

  return <main className="hub workload-management" data-theme={appearance.theme}>
    <header className="workload-header">
      <h1>{t('workloads.title')}</h1>
      <div className="workload-pages" role="group" aria-label={t('workloads.views')}>
        {pages.map(item => <button key={item} type="button" aria-pressed={page === item} onClick={() => navigate({ page: item })}>
          {t(item === 'manage' ? 'workloads.inventory' : pageLabels[item])}
        </button>)}
      </div>
    </header>
    <div className="workload-layout">
      <nav className="workload-scopes" aria-label={t('workloads.scopes')}>
        {kinds.filter(item => !connection || connection.catalog.kinds.some(entry => entry.kind === item))
          .map(item => <button key={item} type="button" disabled={!supportsScope(page, item)} aria-current={item === kind}
            onClick={() => { setKind(item); setStatus(''); setEffectIssue(undefined); }}>{t(kindLabels[item])}</button>)}
      </nav>
      <div className="workload-main">
        <div className="workload-toolbar">
          <div className="workload-heading"><h2>{t(kindLabels[kind])}</h2>
            {observation && <small>{t('workloads.count', { count: visible.length })}</small>}
          </div>
          <div className="workload-filters">
            {kind === 'task-run' && <select aria-label={t('workloads.project')} disabled={!projects?.length}
              value={projectIndex} onChange={event => { setProjectIndex(Number(event.target.value)); setStatus(''); }}>
              {!projects?.length && <option value={0}>{t('workloads.project')}</option>}
              {projects?.map((project, index) => <option key={index} value={index}>{targetName(project)}</option>)}
            </select>}
            {kind === 'subagent-run' && <select aria-label={t('workloads.role')} disabled={!connection}
              value={roleIndex} onChange={event => { setRoleIndex(Number(event.target.value)); setStatus(''); }}>
              {connection?.catalog.roles.map((role, index) => <option key={role.role_id} value={index}>{role.name}</option>)}
            </select>}
            <select aria-label={t('workloads.status')} disabled={!statuses.length} value={activeStatus}
              onChange={event => setStatus(event.target.value)}>
              <option value="">{t('workloads.allStatuses')}</option>
              {statuses.map(item => <option key={item} value={item}>{statusLabels[item] ? t(statusLabels[item]) : item}</option>)}
            </select>
            <button type="button" onClick={refresh} disabled={connecting}>{t('workloads.refresh')}</button>
            {view === 'export' && !action && <button type="button" disabled={!connection} onClick={() => {
              if (connection) void folder(connection.catalog.export_folder);
            }}>{t('workloads.exportFolder')}</button>}
          </div>
        </div>
        {observation && !observation.complete && <details className="workload-incomplete">
          <summary>{t('workloads.incomplete')}</summary>
          {inventory?.omitted_failures ? <p>{t('workloads.omitted', { count: inventory.omitted_failures })}</p> : null}
          <Review value={inventory?.failures ?? candidates?.diagnostics ?? null} />
          <p>{t('workloads.incompleteHelp')}</p>
        </details>}
        {candidates?.complete && Array.isArray(candidates.diagnostics) && candidates.diagnostics.length > 0 &&
          <details className="workload-incomplete"><summary>{t('project.diagnostics')}</summary>
            <Review value={candidates.diagnostics} />
          </details>}
        {effectIssue && <div className="workload-problem"><DiagnosticDetails diagnostic={effectIssue} /></div>}
        {busy && <div className="workload-progress" role="status">{t('workloads.requesting')}</div>}
        {inventory && (inventory.bulk_cleanup.length > 0 || inventory.cancel_project_waiting) && scope &&
          <div className="workload-bulk">
            {inventory.bulk_cleanup.filter(policy => policy === 'default' || policy === 'extended').map(policy =>
              <button type="button" key={policy} disabled={cannotAct || scopeCleaning || !allows('cleanup.bulk')}
                onClick={() => setDecision({ kind: 'cleanup', target: { scope }, label: scopeName, policy })}>
                {t(policy === 'extended' ? 'workloads.cleanExtended' : 'workloads.cleanScope')}
              </button>)}
            {inventory.cancel_project_waiting && <button type="button" disabled={cannotAct || !allows('cleanup.cancel')}
              onClick={() => cancelWaiting({ scope }, scopeName)}>{t('workloads.cancelProject')}</button>}
          </div>}
        <div ref={list} className="workload-list" aria-label={t('workloads.inventory')}
          onScroll={event => { if (key && observation) scrollPositions.current.set(key, event.currentTarget.scrollTop); }}>
          {connecting ? <div className="workload-empty" role="status">{t('workloads.connecting')}</div>
            : !connection || projectsIssue || issue?.key === key && issue ?
              <div className="workload-empty"><strong>{t('workloads.unavailable')}</strong>
                {(connectionIssue ?? projectsIssue ?? issue?.detail) &&
                  <DiagnosticDetails diagnostic={(connectionIssue ?? projectsIssue ?? issue?.detail)!} />}
              </div>
            : !observation ? <div className="workload-empty" role="status">{t('workloads.loading')}</div>
            : !visible.length ? <div className="workload-empty">
              {t(rows.length ? 'workloads.noMatch' : observation.complete ? 'workloads.empty' : 'workloads.incompleteEmpty')}
            </div>
            : visible.map((item, index) => {
              const identity = item.workload?.identity;
              const title = item.title || identity || t('workloads.unavailable');
              const state = rowStatus(item);
              const candidateDisplay = 'display' in item && item.display && typeof item.display === 'object' &&
                !Array.isArray(item.display) ? item.display : undefined;
              const used = 'last_used' in item ? item.last_used :
                typeof candidateDisplay?.last_used === 'string' ? candidateDisplay.last_used : undefined;
              return <button type="button" className="workload-row" key={rowKey(item) + ':' + index} data-workload-id={identity}
                aria-pressed={item === row} onClick={() => key && setSelected(previous => ({ ...previous, [key]: rowKey(item) }))}>
                <span className="workload-row-title" title={title}>{title}</span>
                {state && <WorkloadStatus status={state} />}
                <span className="workload-row-meta">
                  {identity && identity !== title && <span className="workload-identity" title={identity}>{identity}</span>}
                  {item.origin && <span>{targetName(item.origin)}</span>}
                  {used && <time dateTime={used}>{documentDate(used)}</time>}
                  {'classification' in item && item.classification && item.classification !== state &&
                    <span>{statusLabels[item.classification] ? t(statusLabels[item.classification]) : item.classification}</span>}
                  {'tag' in item && item.tag && <span className="workload-tag" title={item.tag}>{item.tag}</span>}
                  {'eligible' in item && item.unavailable && <span title={item.unavailable.reason}>{item.unavailable.reason || item.unavailable.code}</span>}
                </span>
              </button>;
            })}
        </div>
        {chosen && target && manageActions && <section className="workload-selection" aria-label={t('workloads.selection')}>
          <div className="workload-selected-title"><strong title={chosen.title}>{chosen.title || chosen.workload.identity}</strong>
            {chosen.classification && <WorkloadStatus status={chosen.classification} />}
            {selectedReservation?.position != null && <small>{t('workloads.position', { position: selectedReservation.position })}</small>}
          </div>
          {chosen.title !== chosen.workload.identity &&
            <div className="workload-identity workload-selection-id" title={chosen.workload.identity}>{chosen.workload.identity}</div>}
          <div className="management-buttons">
            {has('export.prepare') && allows('export.start') && <button type="button" className="workload-primary"
              disabled={cannotAct || isExporting} onClick={() => void perform(link =>
                prepareExport(link, target, chosen.title || chosen.workload.identity))}>{t('workloads.exportZip')}</button>}
            {has('tag.write') && has('tag.read') && <button type="button" disabled={cannotAct} onClick={() => void perform(async link => {
              const response = await run<{ tag: string }>(link, { method: 'tag.read', identity: chosen.workload.identity, params: target });
              if (response.result) setDecision({ kind: 'tag', tag: response.result.tag, target, label: chosen.title || chosen.workload.identity });
            })}>{t('workloads.editTag')}</button>}
            {has('open_folder') && <button type="button" disabled={cannotAct} onClick={() => void folder(chosen.folder)}>{t('workloads.openFolder')}</button>}
            {canClean && !selectedReservation && has('cleanup.start') && <button type="button" disabled={cannotAct || log.some(item =>
              item.method === 'cleanup.start' && activeActivity(item) && item.target?.workload &&
              identityKey(item.target.workload) === identityKey(chosen.workload))}
              onClick={() => setDecision({ kind: 'cleanup', target, row: chosen, label: chosen.title || chosen.workload.identity })}>
              {t('workloads.cleanSelected')}</button>}
            {canClean && (selectedReservation ? selectedReservation.can_cancel && allows('cleanup.cancel') : has('cleanup.cancel')) &&
              <button type="button" disabled={cannotAct} onClick={() => cancelWaiting(target, chosen.workload.identity)}>
                {t('workloads.cancelWaiting')}</button>}
            {page === 'manage' && supportsScope('recover', kind) && allows('actions.resolve') && <button type="button" disabled={cannotAct}
              onClick={() => resolve('recover', target, chosen.title || chosen.workload.identity)}>{t('workloads.recover')}</button>}
            {page === 'manage' && (kind === 'issue_runs' || kind === 'task-run') && allows('actions.resolve') &&
              <button type="button" disabled={cannotAct} onClick={() => resolve(kind === 'issue_runs' ? 'reissue' : 'settle',
                target, chosen.title || chosen.workload.identity)}>{t(kind === 'issue_runs' ? 'workloads.reissue' : 'workloads.settle')}</button>}
          </div>
        </section>}
        {candidate && scope && action && <section className="workload-selection">
          <div className="workload-selected-title"><strong>{candidate.title || candidate.workload?.identity || t('workloads.unavailable')}</strong>
            <WorkloadStatus status={candidateStatus(candidate)} /></div>
          {candidate.unavailable && <div className="workload-path">{[candidate.unavailable.code, candidate.unavailable.reason].filter(Boolean).join(' · ')}</div>}
          <div className="management-buttons">
            <details><summary>{t('workloads.candidateDetails')}</summary><CandidateEvidence candidate={candidate} /></details>
            {actionDelivery(action, candidate) && <button type="button" className="workload-primary workload-action-button"
              disabled={cannotAct || connecting || actionBusy || !actionReady}
              onClick={() => execute(action, candidate, scope, connection?.id)}>{t(pageLabels[action])}</button>}
          </div>
        </section>}
      </div>
    </div>
    {selectedAction && <WorkloadActionStatus item={selectedAction.item} update={selectedAction.update}
      showDetails={() => { setActivity(selectedAction.item.id); setLogShown(true); }} />}
    <WorkloadManagementLog log={log} shown={logShown} selected={activity} toggle={() => setLogShown(!logShown)}
      select={setActivity} cancel={cancelActivity} openArchiveFolder={archive => {
        const separator = Math.max(archive.lastIndexOf('/'), archive.lastIndexOf('\\'));
        if (separator >= 0) void folder(archive.slice(0, separator + 1));
      }} />
    {confirmation && selectedAction && <DecisionDialog title={t('workloads.confirmation')}
      close={() => { if (confirmation.actions.includes('cancel')) respondAction({ action: 'cancel' }); }}>
      <WorkloadConfirmation key={confirmation.interaction_id} interaction={confirmation}
        runner={selectedAction.update.runner} pending={selectedAction.inputPending === true} respond={respondAction} />
    </DecisionDialog>}
    {decision && !confirmation && <DecisionDialog title={decision.kind === 'resolve' ? t(pageLabels[decision.action])
      : t(decision.kind === 'export' ? 'workloads.exportZip' : decision.kind === 'cleanup' ? 'workloads.cleanup' : 'workloads.editTag')}
      close={() => setDecision(undefined)}>
      <p className="workload-decision-label">{decision.label}</p>
      {decision.kind === 'export' && <>
        <p>{t(decision.plan.collision ? 'workloads.collision' : 'workloads.exportConsequence')}</p>
        <p className="workload-path">{decision.plan.base_archive}</p>
        <div className="workload-dialog-buttons">
          <button onClick={() => setDecision(undefined)}>{t('workloads.cancel')}</button>
          {decision.plan.collision ? decision.plan.strategies.filter(value => value === 'overwrite' || value === 'numbered')
            .map(value => <button key={value} className={value === 'numbered' ? 'workload-primary' : 'workload-danger'}
              onClick={() => exportStart(decision, value)}>{t(value === 'numbered' ? 'workloads.numbered' : 'workloads.overwrite')}</button>)
            : <button className="workload-primary" onClick={() => exportStart(decision)}>{t('workloads.exportZip')}</button>}
        </div>
      </>}
      {decision.kind === 'cleanup' && <>
        <p>{t(decision.policy === 'extended' ? 'workloads.extendedConsequence' :
          decision.policy === 'default' ? 'workloads.bulkConsequence' : 'workloads.cleanupConsequence')}</p>
        {decision.target.scope.kind === 'subagent-run' && <p>{t('workloads.referenceImpact')}</p>}
        {decision.row && <p className="workload-path">{decision.row.folder}</p>}
        <div className="workload-dialog-buttons"><button onClick={() => setDecision(undefined)}>{t('workloads.cancel')}</button>
          <button className="workload-danger" onClick={() => {
            setDecision(undefined);
            void perform(async link => {
              await run(link, { method: decision.policy ? 'cleanup.bulk' : 'cleanup.start',
                identity: decision.target.workload?.identity ?? decision.label, target: decision.target,
                params: { ...decision.target, ...(decision.policy ? { policy: decision.policy } : {}) } }, true);
              setActivity(undefined); setLogShown(true);
            });
          }}>{t(decision.policy ? 'workloads.cleanScope' : 'workloads.cleanSelected')}</button></div>
      </>}
      {decision.kind === 'tag' && <form onSubmit={event => {
        event.preventDefault();
        setDecision(undefined);
        void perform(async link => { await run(link, { method: 'tag.write', target: decision.target,
          identity: decision.target.workload!.identity, params: { ...decision.target, tag: decision.tag } }, true); });
      }}>
        <label className="workload-tag-input">{t('workloads.tag')}
          <input autoFocus value={decision.tag} onChange={event => setDecision({ ...decision, tag: event.target.value })} /></label>
        <small>{t('workloads.clearTag')}</small>
        <div className="workload-dialog-buttons"><button type="button" onClick={() => setDecision(undefined)}>{t('workloads.cancel')}</button>
          <button className="workload-primary" type="submit">{t('workloads.saveTag')}</button></div>
      </form>}
      {decision.kind === 'resolve' && <>
        {!decision.result.complete && <p className="workload-incomplete">{t('workloads.incomplete')}</p>}
        {!decision.result.rows.length && <>
          <p>{t(decision.result.complete ? 'workloads.noCandidates' : 'workloads.incompleteEmpty')}</p>
          {decision.result.code && <small className="workload-path">{decision.result.code}</small>}
        </>}
        <div className="workload-candidate-options">
          {decision.result.rows.map((item, index) => <div className="workload-candidate-option" key={candidateKey(item) + ':' + index}>
            <details open={decision.result.rows.length === 1}>
              <summary>{item.title || item.workload?.identity || t('workloads.unavailable')} <WorkloadStatus status={candidateStatus(item)} /></summary>
              <CandidateEvidence candidate={item} />
            </details>
            {actionDelivery(decision.action, item) && <button type="button" className="workload-primary"
              disabled={actionBusy || !actionReady || connecting || decision.connectionId !== connection?.id}
              onClick={() => execute(decision.action, item, decision.scope, decision.connectionId)}>{t(pageLabels[decision.action])}</button>}
          </div>)}
        </div>
        {decision.result.diagnostics && <details><summary>{t('project.diagnostics')}</summary><Review value={decision.result.diagnostics} /></details>}
        <div className="workload-dialog-buttons"><button onClick={() => setDecision(undefined)}>{t('workloads.close')}</button></div>
      </>}
    </DecisionDialog>}
  </main>;
}

function CandidateEvidence({ candidate }: { candidate: Candidate }) {
  return <Review value={{ workload: candidate.workload, ...(candidate.reference ? { reference: candidate.reference } : {}),
    ...(candidate.selection ? { selection: candidate.selection } : {}), ...(candidate.display ? { details: candidate.display } : {}),
    ...(candidate.unavailable ? { unavailable: candidate.unavailable } : {}) }} />;
}
