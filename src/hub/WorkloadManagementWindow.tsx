import { useEffect, useRef, useState } from 'react';
import { initializeHubLanguage, useHubTranslation } from './i18n';
import { Review } from './ProjectDiagnostic';
import type { Appearance, Diagnostic } from './projectManagement';
import { WorkloadManagementLog, WorkloadStatus } from './WorkloadManagementLog';
import { useWorkloadManagementPresentation } from './WorkloadManagementPresentation';
import { useWorkloadOperations, type Activity } from './useWorkloadOperations';
import { WorkloadActionStatus, WorkloadConfirmation } from './WorkloadActionPresentation';
import { WorkloadDecisionDialog as DecisionDialog, WorkloadExportDialog } from './WorkloadExportDialog';
import { useWorkloadExport } from './useWorkloadExport';
import { useWorkloadInventory } from './useWorkloadInventory';
import { filterWorkloadRows, WorkloadFilters, WorkloadKinds, useWorkloadDiscovery } from './WorkloadDiscovery';
import { WorkloadInventoryList, presentWorkload } from './WorkloadInventoryList';
import { CandidateEvidence, WorkloadCleanup, WorkloadSelection, type WorkloadControl } from './WorkloadSelection';
import { WorkloadDiagnostics, WorkloadUnavailable } from './WorkloadDiagnostics';
import {
  actionDelivery, actionLabels, actionOperations, candidateKey, candidateStatus, connectWorkloads, identityKey, kindLabels, listenWorkload, openWorkloadFolder,
  readWorkloadAppearance, readWorkloadDestination, supportsScope, workloadDiagnostic,
  type Action, type Candidate, type Candidates, type Connection, type InventoryRow, type Selector, type Target,
} from './workloadManagement';
import './projectManagement.css';
import './workloadManagement.css';

type Decision = { origin: Connection; requestId: string } & (
  | { kind: 'cleanup'; target: Selector; label: string; row?: InventoryRow; policy?: string }
  | { kind: 'tag'; target: Selector; label: string; tag: string }
  | { kind: 'resolve'; label: string; action: Action; target: Selector; result: Candidates });
export function WorkloadManagement() {
  const { t } = useHubTranslation();
  const [appearance, setAppearance] = useState<Appearance>({ language: 'en', theme: 'light' });
  const [connection, setConnection] = useState<Connection>();
  const [connectionIssue, setConnectionIssue] = useState<Diagnostic>();
  const [connecting, setConnecting] = useState(true);
  const discovery = useWorkloadDiscovery(connection);
  const { kind, filter, roleIndex, projectIndex } = discovery;
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [logShown, setLogShown] = useState(false);
  const [activity, setActivity] = useState<number>();
  const [decisions, setDecisions] = useState<Decision[]>([]);
  const decision = decisions[0];
  const offerDecision = (item: Decision) => {
    if (item.kind === 'cleanup') presentation.decide(item.policy ? 'cleanup.bulk' : 'cleanup.start', item);
    if (item.kind === 'tag') presentation.decide('tag.write', item);
    setDecisions(previous => [...previous, item]);
  };
  const takeDecision = () => setDecisions(previous => previous.filter(item => item !== decision));
  const closeDecision = () => {
    if (decision) presentation.abandon(decision.requestId);
    takeDecision();
  };
  const [folderIssue, setFolderIssue] = useState<{ key?: string; path: string; detail: Diagnostic }>();
  const link = useRef<Connection>();
  const inventoryState = useWorkloadInventory(connection, filter, kind, projectIndex, roleIndex);
  const { action, scope, key, projects, issue, observation, inventory, candidates, records } = inventoryState;

  const presentation = useWorkloadManagementPresentation((requestId, token) =>
    operations.cancelFromPanel(requestId, token, cancelActivity));
  const operations = useWorkloadOperations(connection, inventoryState.apply, presentation.observe);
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
      discovery.navigate(destination);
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

  const rows = (observation?.rows ?? []).map(row => presentWorkload(row, records, reservations));
  const { statuses, activeStatus, visible } = filterWorkloadRows(rows, discovery, appearance.language);
  const row = visible.find(item => key && item.key === selected[key]) ?? visible[0];
  const targetName = (target: Target) => target.owner === 'Workspace' ? t('project.workspace') : target.project ?? '';
  const scopeName = scope?.project ? targetName(scope.project) : scope?.role_id
    ? connection?.catalog.roles[roleIndex]?.name ?? scope.role_id : t(kindLabels[kind]);
  const allows = (method: string) => connection?.methods.includes(method) === true;
  const capability = connection?.catalog.kinds.find(entry => entry.kind === kind);
  const visibleFolderIssue = folderIssue?.key === key &&
    (folderIssue?.path === row?.inventory?.folder || folderIssue?.path === connection?.catalog.export_folder)
    ? folderIssue?.detail : undefined;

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
    else if (item.target) cancelWaiting(item.origin, item.target, item.identity, item.requestId);
  }

  function cancelWaiting(origin: NonNullable<Activity['origin']>, target: Selector, identity: string, parentRequestId?: string) {
    void perform(() => run(origin, { method: 'cleanup.cancel', target, identity, params: target,
      requestId: parentRequestId ?? crypto.randomUUID(), presentationMethod: parentRequestId ? 'cleanup.start' : undefined }, true));
  }

  function resolve(origin: Connection, action: Action, selector: Selector, label: string) {
    const requestId = crypto.randomUUID();
    void perform(async () => {
      const response = await run<Candidates>(origin, { method: 'actions.resolve', target: selector, identity: label,
        requestId, presentationMethod: actionOperations[action], params: { ...selector, action } });
      if (response.result) offerDecision({ kind: 'resolve', origin, action, label, result: response.result, target: selector, requestId });
      else presentation.abandon(requestId);
    });
  }

  function execute(origin: Connection, action: Action, candidate: Candidate, scope: Selector['scope'], label: string, requestId?: string) {
    if (link.current?.id !== origin.id || !candidate.workload) {
      if (requestId) presentation.abandon(requestId);
      return;
    }
    startAction(origin, action, candidate, { scope, workload: candidate.workload }, requestId, label);
  }

  const primary: WorkloadControl[] = [];
  const additional: WorkloadControl[] = [];
  let directAction: WorkloadControl | undefined;
  if (connection && scope && row) {
    const chosen = row.inventory;
    const title = row.title ?? t('workloads.unavailable');
    if (chosen) {
      const target = { scope, workload: chosen.workload };
      if (row.history && allows('export.prepare') && allows('export.start')) {
        const selector = { scope, workload: row.history.workload };
        primary.push({ label: 'workloads.exportZip', run: () => {
          const requestId = crypto.randomUUID();
          presentation.prepareExport({ requestId, label: title, target: selector });
          void perform(() => exports.prepare({ selection: { selector }, label: title, requestId }, () => connection));
        } });
      }
      if (chosen.folder) primary.push({ label: 'workloads.openFolder', run: () => void folder(chosen.folder) });
      if (row.history && allows('actions.resolve')) {
        for (const next of ['recover', 'reissue', 'settle'] as const) {
          if (next !== action && supportsScope(next, kind)) additional.push({
            label: actionLabels[next], run: () => resolve(connection, next, target, title),
          });
        }
      }
      if (row.history && kind === 'direct-run' && allows('tag.write')) additional.push({
        label: 'workloads.editTag', run: () =>
          offerDecision({ kind: 'tag', origin: connection, target, tag: row.tag ?? '', label: title, requestId: crypto.randomUUID() }),
      });
      if (capability?.cleanup && allows('cleanup.start')) additional.push({
        label: 'workloads.cleanSelected', run: () =>
          offerDecision({ kind: 'cleanup', origin: connection, target, row: chosen, label: title, requestId: crypto.randomUUID() }),
      });
      if (row.reservation?.can_cancel && allows('cleanup.cancel')) additional.push({
        label: 'workloads.cancelWaiting', run: () => cancelWaiting(connection, target, chosen.workload.identity),
      });
    }
    const candidate = row.candidate;
    if (candidate && action && actionDelivery(action, candidate)) directAction = {
      label: actionLabels[action], disabled: !actionReady, run: () => execute(connection, action, candidate, scope, title),
    };
  }

  const empty = connecting ? 'workloads.connecting'
    : !observation ? 'workloads.loading'
    : !visible.length ? (rows.length ? 'workloads.noMatch' : observation.complete ? 'workloads.empty' : 'workloads.incompleteEmpty')
    : undefined;
  const diagnosticKey = JSON.stringify([connection?.id, key]);
  return <main className="hub workload-management" data-theme={appearance.theme}>
    <header className="workload-header"><h1>{t('workloads.title')}</h1></header>
    <div className="workload-layout">
      <WorkloadKinds kind={kind} options={discovery.availableKinds} choose={discovery.chooseKind} />
      <div className="workload-main">
        <WorkloadFilters discovery={discovery} projects={projects} roles={connection?.catalog.roles}
          statuses={statuses} activeStatus={activeStatus} count={observation && visible.length} refreshing={connecting} refresh={refresh}>
          <button type="button" disabled={!connection} onClick={() => {
            if (connection) void folder(connection.catalog.export_folder);
          }}>{t('workloads.exportFolder')}</button>
          {connection && scope && <WorkloadCleanup key={key} scope={scope}
            bulk={!!capability?.bulk_cleanup && allows('cleanup.bulk')}
            cancel={allows('cleanup.cancel')}
            onCleanup={policy => offerDecision({ kind: 'cleanup', origin: connection, target: { scope }, label: scopeName,
              policy, requestId: crypto.randomUUID() })}
            onCancel={() => cancelWaiting(connection, { scope }, scopeName)} />}
        </WorkloadFilters>
        <WorkloadDiagnostics key={diagnosticKey} inventory={inventory} candidates={candidates}
          folderIssue={visibleFolderIssue} issue={connection && observation ? issue : undefined}
          requesting={log.some(item => item.outcome === 'pending' && !item.operation)} />
        <WorkloadInventoryList observationKey={observation && key} rows={visible} selected={row} language={appearance.language}
          select={item => { if (key) setSelected(previous => ({ ...previous, [key]: item.key })); }}>
          {!connecting && (!connection || (issue && !observation))
            ? <WorkloadUnavailable key={diagnosticKey} issue={connectionIssue ?? issue} />
            : empty && <div className="workload-empty" role="status">{t(empty)}</div>}
        </WorkloadInventoryList>
        {row && scope && (connection || row.candidate) && <WorkloadSelection key={JSON.stringify([key, row.key])} row={row}
          action={directAction} primary={primary} additional={additional} />}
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
    {exports.decision && !decision && !confirmation && <WorkloadExportDialog key={exports.decision.requestId} decision={exports.decision}
      close={() => {
        const item = exports.decision!;
        if (exports.dismiss(item) && item.requestId) presentation.abandon(item.requestId);
      }}
      choose={strategy => {
        const item = exports.decision!;
        void perform(async () => {
          if (await exports.choose(item, strategy)) { setActivity(undefined); setLogShown(true); }
        });
      }} />}
    {decision && !confirmation && <DecisionDialog title={decision.kind === 'resolve' ? t(actionLabels[decision.action])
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
            takeDecision();
            void perform(async () => {
              await run(decision.origin, { method: decision.policy ? 'cleanup.bulk' : 'cleanup.start',
                identity: decision.target.workload?.identity ?? decision.label, target: decision.target,
                requestId: decision.requestId, displayTarget: decision.label,
                params: { ...decision.target, ...(decision.policy ? { policy: decision.policy } : {}) } }, true);
              setActivity(undefined); setLogShown(true);
            });
          }}>{t(decision.policy ? 'workloads.cleanScope' : 'workloads.cleanSelected')}</button></div>
      </>}
      {decision.kind === 'tag' && <form onSubmit={event => {
        event.preventDefault();
        takeDecision();
        void perform(() => run(decision.origin, { method: 'tag.write', target: decision.target,
          identity: decision.target.workload!.identity, requestId: decision.requestId, displayTarget: decision.label,
          params: { ...decision.target, tag: decision.tag } }, true));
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
          {decision.result.rows.map((item, index) => {
            const exact = item.workload && decision.target.workload
              && identityKey(item.workload) === identityKey(decision.target.workload);
            const label = exact ? decision.label : item.title || item.workload?.identity || t('workloads.unavailable');
            return <div className="workload-candidate-option" key={candidateKey(item) + ':' + index}>
              <details open={decision.result.rows.length === 1}>
                <summary>{label} <WorkloadStatus status={candidateStatus(item)} /></summary>
                <CandidateEvidence candidate={item} />
              </details>
              {actionDelivery(decision.action, item) && <button type="button" className="workload-primary"
                disabled={!actionReady || decision.origin.id !== connection?.id}
                onClick={() => {
                  takeDecision();
                  execute(decision.origin, decision.action, item, decision.target.scope, label, decision.requestId);
                }}>{t(actionLabels[decision.action])}</button>}
            </div>;
          })}
        </div>
        {decision.result.diagnostics && <details><summary>{t('project.diagnostics')}</summary><Review value={decision.result.diagnostics} /></details>}
        <div className="workload-dialog-buttons"><button onClick={closeDecision}>{t('workloads.close')}</button></div>
      </>}
    </DecisionDialog>}
  </main>;
}
