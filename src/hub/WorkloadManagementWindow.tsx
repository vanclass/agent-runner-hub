import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { initializeHubLanguage, useHubTranslation } from './i18n';
import { DiagnosticDetails, Review } from './ProjectDiagnostic';
import type { Appearance, Diagnostic } from './projectManagement';
import { WorkloadManagementLog, WorkloadStatus } from './WorkloadManagementLog';
import { useWorkloadOperations, type Activity } from './useWorkloadOperations';
import { WorkloadActionStatus, WorkloadConfirmation } from './WorkloadActionPresentation';
import { WorkloadDecisionDialog as DecisionDialog, WorkloadExportDialog } from './WorkloadExportDialog';
import { useWorkloadExport } from './useWorkloadExport';
import { useWorkloadInventory } from './useWorkloadInventory';
import {
  actionDelivery, candidateKey, candidateStatus, connectWorkloads, identityKey, kindLabels, kinds, listenWorkload, openWorkloadFolder,
  pageLabels, readWorkloadAppearance, readWorkloadDestination, statusLabels, supportsScope, workloadDiagnostic,
  type Action, type Candidate, type Candidates, type Connection, type Destination,
  type InventoryRow, type Kind, type Page, type Selector, type Target,
} from './workloadManagement';
import './projectManagement.css';
import './workloadManagement.css';

type Decision = { origin: Connection } & (
  | { kind: 'cleanup'; target: Selector; label: string; row?: InventoryRow; policy?: string }
  | { kind: 'tag'; target: Selector; label: string; tag: string }
  | { kind: 'resolve'; label: string; action: Action; scope: Selector['scope']; result: Candidates });
const pages: Page[] = ['manage', 'recover', 'reissue', 'settle', 'export', 'cleanup'];
const rowKey = (row: InventoryRow | Candidate) => 'eligible' in row ? candidateKey(row) : identityKey(row.workload);
const recordedStatus = (row: InventoryRow | Candidate) => 'eligible' in row
  ? candidateStatus(row) : row.classification;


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
  const [status, setStatus] = useState('');
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [logShown, setLogShown] = useState(false);
  const [activity, setActivity] = useState<number>();
  const [decisions, setDecisions] = useState<Decision[]>([]);
  const decision = decisions[0];
  const offerDecision = (item: Decision) => setDecisions(previous => [...previous, item]);
  const closeDecision = () => setDecisions(previous => previous.filter(item => item !== decision));
  const [folderIssue, setFolderIssue] = useState<{ key?: string; path: string; detail: Diagnostic }>();
  const list = useRef<HTMLDivElement>(null);
  const scrollPositions = useRef(new Map<string, number>());
  const link = useRef<Connection>();
  const inventoryState = useWorkloadInventory(connection, page, kind, projectIndex, roleIndex);
  const { action, view, scope, key, projects, issue, observation, inventory, candidates } = inventoryState;

  useLayoutEffect(() => {
    if (key && observation && list.current) list.current.scrollTop = scrollPositions.current.get(key) ?? 0;
  }, [key, observation]);

  const operations = useWorkloadOperations(connection, inventoryState.apply);
  const { log, reservations, run, local, actions, actionReady, startAction, respondAction } = operations;
  const exports = useWorkloadExport(operations);
  const confirming = actions.find(item => item.update.interaction);
  const confirmation = confirming?.update.interaction;

  async function connect() {
    setConnecting(true);
    setConnectionIssue(undefined);
    try {
      const next = await connectWorkloads();
      link.current = next;
      setConnection(next);
      return next;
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
    }
    const appearance = listenWorkload<Appearance>('appearance', appearanceChanged);
    const dest = listenWorkload('destination', () => { void destinationChanged().catch(() => {}); });
    const events = listenWorkload<{ kind: string; connectionId?: number; failure?: unknown }>('event', notice => {
      if (!live || notice.kind !== 'failure' || notice.connectionId !== link.current?.id) return;
      link.current = undefined;
      setConnection(undefined);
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


  async function folder(path: string) {
    try {
      await openWorkloadFolder(path);
      setFolderIssue(issue => issue?.key === key && issue?.path === path ? undefined : issue);
    } catch (error) {
      setFolderIssue({ key, path, detail: workloadDiagnostic(error) });
      local('folder', path, error);
      setLogShown(true);
    }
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
  const selectedReservation = chosen && reservations.get(identityKey(chosen.workload));
  const capability = connection?.catalog.kinds.find(entry => entry.kind === kind);
  const canClean = (view === 'cleanup' || page === 'manage') && capability?.cleanup;
  const bulkPolicies = view === 'cleanup' && capability?.bulk_cleanup && allows('cleanup.bulk') ? ['default', 'extended'] : [];
  const canCancelProject = view === 'cleanup' && !!scope?.project && allows('cleanup.cancel');
  const visibleFolderIssue = folderIssue?.key === key &&
    (folderIssue?.path === chosen?.folder || folderIssue?.path === connection?.catalog.export_folder) ? folderIssue : undefined;

  async function perform(work: () => Promise<unknown>) {
    try { await work(); }
    catch { setActivity(undefined); setLogShown(true); }
  }

  async function refresh() {
    const origin = connection ?? await connect();
    if (origin) inventoryState.refresh(origin);
  }

  function cancelActivity(item: Activity) {
    if (!item.origin || !item.operation) return;
    if (item.method === 'export.start') void perform(() => exports.cancel(item));
    else if (item.target) cancelWaiting(item.origin, item.target, item.identity);
  }

  function cancelWaiting(origin: NonNullable<Activity['origin']>, target: Selector, identity: string) {
    void perform(() => run(origin, { method: 'cleanup.cancel', target, identity, params: target }, true));
  }

  function resolve(origin: Connection, action: Action, selector: Selector, label: string) {
    void perform(async () => {
      const response = await run<Candidates>(origin, { method: 'actions.resolve', target: selector, identity: label, params: { ...selector, action } });
      if (response.result) offerDecision({ kind: 'resolve', origin, action, label, result: response.result, scope: selector.scope });
    });
  }

  function execute(origin: Connection, action: Action, candidate: Candidate, scope: Selector['scope']) {
    if (link.current?.id !== origin.id || !candidate.workload) return;
    startAction(origin, action, candidate, { scope, workload: candidate.workload });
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
            onClick={() => { setKind(item); setStatus(''); }}>{t(kindLabels[item])}</button>)}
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
        {visibleFolderIssue && <div className="workload-problem"><DiagnosticDetails diagnostic={visibleFolderIssue.detail} /></div>}
        {log.some(item => item.outcome === 'pending' && !item.operation) &&
          <div className="workload-progress" role="status">{t('workloads.requesting')}</div>}
        {issue && observation && <div className="workload-problem"><DiagnosticDetails diagnostic={issue} /></div>}
        {connection && scope && (bulkPolicies.length > 0 || canCancelProject) &&
          <div className="workload-bulk">
            {bulkPolicies.map(policy =>
              <button type="button" key={policy}
                onClick={() => offerDecision({ kind: 'cleanup', origin: connection, target: { scope }, label: scopeName, policy })}>
                {t(policy === 'extended' ? 'workloads.cleanExtended' : 'workloads.cleanScope')}
              </button>)}
            {canCancelProject && <button type="button"
              onClick={() => cancelWaiting(connection, { scope }, scopeName)}>{t('workloads.cancelProject')}</button>}
          </div>}
        <div ref={list} className="workload-list" aria-label={t('workloads.inventory')}
          onScroll={event => { if (key && observation) scrollPositions.current.set(key, event.currentTarget.scrollTop); }}>
          {connecting ? <div className="workload-empty" role="status">{t('workloads.connecting')}</div>
            : !connection || (issue && !observation) ?
              <div className="workload-empty"><strong>{t('workloads.unavailable')}</strong>
                {(connectionIssue ?? issue) && <DiagnosticDetails diagnostic={(connectionIssue ?? issue)!} />}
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
        {chosen && target && connection && <section className="workload-selection" aria-label={t('workloads.selection')}>
          <div className="workload-selected-title"><strong title={chosen.title}>{chosen.title || chosen.workload.identity}</strong>
            {chosen.classification && <WorkloadStatus status={chosen.classification} />}
            {selectedReservation?.position != null && <small>{t('workloads.position', { position: selectedReservation.position })}</small>}
          </div>
          {chosen.title !== chosen.workload.identity &&
            <div className="workload-identity workload-selection-id" title={chosen.workload.identity}>{chosen.workload.identity}</div>}
          <div className="management-buttons">
            {view === 'export' && allows('export.prepare') && allows('export.start') && <button type="button" className="workload-primary"
              onClick={() => void perform(() =>
                exports.prepare({ selection: { selector: target }, label: chosen.title || chosen.workload.identity },
                  () => connection))}>{t('workloads.exportZip')}</button>}
            {view === 'export' && kind === 'direct-run' && allows('tag.write') && <button type="button" onClick={() =>
              offerDecision({ kind: 'tag', origin: connection, tag: chosen.tag ?? '', target,
                label: chosen.title || chosen.workload.identity })}>{t('workloads.editTag')}</button>}
            {chosen.folder && <button type="button" onClick={() => void folder(chosen.folder)}>{t('workloads.openFolder')}</button>}
            {canClean && allows('cleanup.start') && <button type="button"
              onClick={() => offerDecision({ kind: 'cleanup', origin: connection, target, row: chosen,
                label: chosen.title || chosen.workload.identity })}>
              {t('workloads.cleanSelected')}</button>}
            {canClean && selectedReservation?.can_cancel && allows('cleanup.cancel') &&
              <button type="button" onClick={() => cancelWaiting(connection, target, chosen.workload.identity)}>
                {t('workloads.cancelWaiting')}</button>}
            {page === 'manage' && supportsScope('recover', kind) && allows('actions.resolve') && <button type="button"
              onClick={() => resolve(connection, 'recover', target, chosen.title || chosen.workload.identity)}>{t('workloads.recover')}</button>}
            {page === 'manage' && (kind === 'issue_runs' || kind === 'task-run') && allows('actions.resolve') &&
              <button type="button" onClick={() => resolve(connection, kind === 'issue_runs' ? 'reissue' : 'settle',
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
              disabled={!connection || !actionReady}
              onClick={() => { if (connection) execute(connection, action, candidate, scope); }}>{t(pageLabels[action])}</button>}
          </div>
        </section>}
      </div>
    </div>
    {actions.map(item => <WorkloadActionStatus key={item.update.id} item={item.item} update={item.update}
      showDetails={() => { setActivity(item.item.id); setLogShown(true); }} />)}
    <WorkloadManagementLog log={log} shown={logShown} selected={activity} toggle={() => setLogShown(!logShown)}
      select={setActivity} cancel={cancelActivity} openArchiveFolder={archive => {
        const separator = Math.max(archive.lastIndexOf('/'), archive.lastIndexOf('\\'));
        if (separator >= 0) void folder(archive.slice(0, separator + 1));
      }} />
    {confirmation && confirming && <DecisionDialog key={confirming.update.id} title={t('workloads.confirmation')}
      close={() => { if (confirmation.actions.includes('cancel')) respondAction(confirming.update.id, { action: 'cancel' }); }}>
      <WorkloadConfirmation key={confirmation.interaction_id} interaction={confirmation}
        runner={confirming.update.runner} pending={confirming.inputPending === true}
        respond={input => respondAction(confirming.update.id, input)} />
    </DecisionDialog>}
    {exports.decision && !decision && !confirmation && <WorkloadExportDialog decision={exports.decision}
      close={() => exports.dismiss(exports.decision!)}
      choose={strategy => {
        const item = exports.decision!;
        void perform(async () => {
          if (await exports.choose(item, strategy)) { setActivity(undefined); setLogShown(true); }
        });
      }} />}
    {decision && !confirmation && <DecisionDialog title={decision.kind === 'resolve' ? t(pageLabels[decision.action])
      : t(decision.kind === 'cleanup' ? 'workloads.cleanup' : 'workloads.editTag')}
      close={closeDecision}>
      <p className="workload-decision-label">{decision.label}</p>
      {decision.kind === 'cleanup' && <>
        <p>{t(decision.policy === 'extended' ? 'workloads.extendedConsequence' :
          decision.policy === 'default' ? 'workloads.bulkConsequence' : 'workloads.cleanupConsequence')}</p>
        {decision.target.scope.kind === 'subagent-run' && <p>{t('workloads.referenceImpact')}</p>}
        {decision.row && <p className="workload-path">{decision.row.folder}</p>}
        <div className="workload-dialog-buttons"><button onClick={closeDecision}>{t('workloads.cancel')}</button>
          <button className="workload-danger" onClick={() => {
            closeDecision();
            void perform(async () => {
              await run(decision.origin, { method: decision.policy ? 'cleanup.bulk' : 'cleanup.start',
                identity: decision.target.workload?.identity ?? decision.label, target: decision.target,
                params: { ...decision.target, ...(decision.policy ? { policy: decision.policy } : {}) } }, true);
              setActivity(undefined); setLogShown(true);
            });
          }}>{t(decision.policy ? 'workloads.cleanScope' : 'workloads.cleanSelected')}</button></div>
      </>}
      {decision.kind === 'tag' && <form onSubmit={event => {
        event.preventDefault();
        closeDecision();
        void perform(() => run(decision.origin, { method: 'tag.write', target: decision.target,
          identity: decision.target.workload!.identity, params: { ...decision.target, tag: decision.tag } }, true));
      }}>
        <label className="workload-tag-input">{t('workloads.tag')}
          <input autoFocus value={decision.tag} onChange={event => {
            const tag = event.target.value;
            setDecisions(previous => previous.map(item => item === decision ? { ...decision, tag } : item));
          }} /></label>
        <small>{t('workloads.clearTag')}</small>
        <div className="workload-dialog-buttons"><button type="button" onClick={closeDecision}>{t('workloads.cancel')}</button>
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
              disabled={!actionReady || decision.origin.id !== connection?.id}
              onClick={() => {
                closeDecision();
                execute(decision.origin, decision.action, item, decision.scope);
              }}>{t(pageLabels[decision.action])}</button>}
          </div>)}
        </div>
        {decision.result.diagnostics && <details><summary>{t('project.diagnostics')}</summary><Review value={decision.result.diagnostics} /></details>}
        <div className="workload-dialog-buttons"><button onClick={closeDecision}>{t('workloads.close')}</button></div>
      </>}
    </DecisionDialog>}
  </main>;
}

function CandidateEvidence({ candidate }: { candidate: Candidate }) {
  return <Review value={{ workload: candidate.workload, ...(candidate.reference ? { reference: candidate.reference } : {}),
    ...(candidate.selection ? { selection: candidate.selection } : {}), ...(candidate.display ? { details: candidate.display } : {}),
    ...(candidate.unavailable ? { unavailable: candidate.unavailable } : {}) }} />;
}
