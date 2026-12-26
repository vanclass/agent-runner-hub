import { useEffect, useState } from 'react';
import { initializeHubLanguage, useHubTranslation } from './i18n';
import { Review } from './ProjectDiagnostic';
import { agentDisplayName } from './runnerConfigContract';
import type { Appearance, Diagnostic } from './projectManagement';
import { WorkloadManagementLog, WorkloadStatus } from './WorkloadManagementLog';
import { useWorkloadManagementPresentation } from './WorkloadManagementPresentation';
import { submitWorkloadBatch, useWorkloadOperations, type Activity } from './useWorkloadOperations';
import { WorkloadActionStatus, WorkloadConfirmation } from './WorkloadActionPresentation';
import { WorkloadDecisionDialog as DecisionDialog, WorkloadBatchExportDialog, WorkloadExportDialog } from './WorkloadExportDialog';
import { useWorkloadExport } from './useWorkloadExport';
import { useWorkloadInventory } from './useWorkloadInventory';
import { filterWorkloadRows, WorkloadCleanup, WorkloadFilters, WorkloadKinds, useWorkloadDiscovery } from './WorkloadDiscovery';
import { WorkloadInventoryList, presentWorkload } from './WorkloadInventoryList';
import { CandidateEvidence, WorkloadDetails } from './WorkloadDetails';
import { rowActionGroups, type RowCommand, type WorkloadTarget } from './WorkloadRowActions';
import { WorkloadIcon } from './WorkloadIcons';
import { workloadTarget } from './WorkloadOperationPresentation';
import { WorkloadDiagnostics, WorkloadUnavailable } from './WorkloadDiagnostics';
import {
  actionDelivery, actionLabels, actionOperations, candidateKey, candidateStatus, connectWorkloads, identityKey, kindLabels, listenWorkload, openWorkloadFolder,
  matchesDetachedSettlement, readWorkloadAppearance, readWorkloadDestination, workloadDiagnostic,
  type Action, type Candidate, type Candidates, type SettlementSource, type WorkloadCatalog, type Selector, type Target,
} from './workloadManagement';
import './projectManagement.css';
import './workloadManagement.css';

type Deletion = WorkloadTarget & { requestId: string };
type Decision = { requestId: string } & (
  | { kind: 'cleanup'; target: Selector; label: string; policy: string }
  | { kind: 'delete'; items: Deletion[] }
  | { kind: 'tag'; target: Selector; label: string; tag: string }
  | { kind: 'resolve'; label: string; action: Action; target: Selector; result: Candidates; background: boolean });
export function WorkloadManagement() {
  const { t } = useHubTranslation();
  const [appearance, setAppearance] = useState<Appearance>({ language: 'en', theme: 'light' });
  const [connection, setConnection] = useState<WorkloadCatalog>();
  const [connectionIssue, setConnectionIssue] = useState<Diagnostic>();
  const [connecting, setConnecting] = useState(true);
  const [settlementSource, setSettlementSource] = useState<SettlementSource>();
  const discovery = useWorkloadDiscovery(connection);
  const { kind, filter, roleIndex, projectIndex } = discovery;
  const [details, setDetails] = useState<Extract<RowCommand, { kind: 'details' }>['row']>();
  const [logShown, setLogShown] = useState(false);
  const [activity, setActivity] = useState<number>();
  const [decisions, setDecisions] = useState<Decision[]>([]);
  const decision = decisions[0];
  const offerDecision = (item: Decision) => {
    if (item.kind === 'cleanup') presentation.submit('cleanup.bulk', [item], true);
    if (item.kind === 'delete') presentation.submit('cleanup.start', item.items, true);
    if (item.kind === 'tag') presentation.submit('tag.write', [item], true);
    setDecisions(previous => [...previous, item]);
  };
  const takeDecision = () => setDecisions(previous => previous.filter(item => item !== decision));
  const closeDecision = () => {
    if (decision?.kind === 'delete') for (const target of decision.items) presentation.abandon(target.requestId);
    else if (decision && (decision.kind !== 'resolve' ||
      decision.result.rows.some(row => row.workload && actionDelivery(decision.action, row))))
      presentation.abandon(decision.requestId);
    takeDecision();
  };
  const [folderIssue, setFolderIssue] = useState<{ key?: string; path: string; detail: Diagnostic }>();
  const [opening, setOpening] = useState(0);
  const inventoryState = useWorkloadInventory(connection, filter, kind, projectIndex, roleIndex, opening,
    (scope, value) => presentation.reconcile(scope, value));
  const { action, scope, key, projects, issue, observation, inventory, candidates, records } = inventoryState;

  const presentation = useWorkloadManagementPresentation((requestId, token) =>
    operations.cancelFromPanel(requestId, token, cancelActivity),
  ({ target, label }) => {
    const workload = target.workload;
    if (!workload || reservations.has(identityKey(workload)) || !allows('cleanup.start') ||
        decisions.some(item => item.kind === 'delete' && item.items.some(other =>
          identityKey(other.target.workload) === identityKey(workload)))) return;
    dispatch({ kind: 'delete', targets: [{ target: { ...target, workload }, label, retry: true }] });
  },
  (member, outcome, detail) => operations.recordResolution(member, outcome, detail));
  const operations = useWorkloadOperations(inventoryState.apply, presentation.observe, presentation.bind);
  const { log, reservations, run, local, actions, actionReady, startAction, respondAction } = operations;
  const exports = useWorkloadExport(operations);
  const confirming = actions.find(item => item.update.interaction && !item.inputPending);
  const confirmation = !decision && !details && !exports.batch && !exports.decision ? confirming?.update.interaction : undefined;

  async function connect() {
    setConnecting(true);
    setConnectionIssue(undefined);
    try {
      const next = await connectWorkloads();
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
      setSettlementSource(destination.settlementSource);
      discovery.navigate(destination);
      setOpening(value => value + 1);
    }
    const appearance = listenWorkload<Appearance>('appearance', appearanceChanged);
    const dest = listenWorkload('destination', () => { void destinationChanged().catch(() => {}); });
    void appearance.then(readWorkloadAppearance).then(appearanceChanged).catch(() => {});
    void dest.then(destinationChanged).catch(() => {});
    void connect();
    return () => {
      live = false;
      for (const subscription of [appearance, dest]) void subscription.then(stop => stop()).catch(() => {});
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

  const rows = (observation?.rows ?? []).map(row => {
    const presented = presentWorkload(row, records, reservations);
    if (appearance.language === 'ko' && presented.inventory?.title_kr) presented.title = presented.inventory.title_kr;
    return presented;
  });
  const deletionLabel = decision?.kind === 'delete' && decision.items.every(item => item.retry)
    ? 'workloads.retryDeletion' : 'workloads.cleanSelected';
  const origin = action === 'settle' ? settlementSource : undefined;
  const selectable = origin ? rows.filter(row => row.candidate && matchesDetachedSettlement(row.candidate, origin.detached)) : rows;
  const { statuses, activeStatus, visible } = filterWorkloadRows(selectable, discovery, appearance.language);
  const targetName = (target: Target) => target.owner === 'Workspace' ? t('project.workspace') : target.project ?? '';
  const scopeName = scope?.project ? targetName(scope.project) : scope?.role_id
    ? agentDisplayName(scope.role_id, connection?.catalog.roles[roleIndex]?.name ?? scope.role_id) : t(kindLabels[kind]);
  const allows = (method: string) => connection?.methods.includes(method) === true;
  const capability = connection?.catalog.kinds.find(entry => entry.kind === kind);
  const visibleFolderIssue = folderIssue?.key === key &&
    (visible.some(row => row.inventory?.folder === folderIssue?.path) || folderIssue?.path === connection?.catalog.export_folder)
    ? folderIssue?.detail : undefined;

  async function perform(work: () => Promise<unknown>) {
    try { await work(); }
    catch { setActivity(undefined); setLogShown(true); }
  }

  async function refresh() {
    if (connection ?? await connect()) inventoryState.refresh();
  }

  function cancelActivity(item: Activity) {
    void perform(() => operations.cancelExternal(item));
  }

  function cancelWaiting(target: Selector, identity: string, requestId?: string) {
    void perform(() => operations.cancelWaiting(target, identity, requestId));
  }

  function resolve(action: Action, selector: Selector, label: string, background: boolean, requestId = crypto.randomUUID()) {
    void perform(async () => {
      const response = await run<Candidates>({ method: 'actions.resolve', target: selector, identity: label,
        requestId, presentationMethod: actionOperations[action], params: { ...selector, action } });
      // Resolution without a deliverable candidate settles the member; its decision remains informational.
      if (response && !response.result?.rows.some(row => row.workload && actionDelivery(action, row)))
        presentation.resolveUnavailable(requestId, response.result);
      if (response?.result) offerDecision({ kind: 'resolve', action, label, result: response.result, target: selector, requestId, background });
    });
  }

  function execute(action: Action, candidate: Candidate, scope: Selector['scope'], label: string, requestId?: string, background = false) {
    if (!candidate.workload) {
      if (requestId) presentation.resolveUnavailable(requestId);
      return;
    }
    const source = action === 'settle' ? origin : undefined;
    startAction(action, candidate, { scope, workload: candidate.workload }, requestId, label, background, source);
    if (source) setSettlementSource(undefined);
  }

  function dispatch(command: RowCommand) {
    switch (command.kind) {
      case 'details': setDetails(command.row); break;
      case 'folder':
        for (const item of command.targets) if (item.folder) void folder(item.folder);
        break;
      case 'cancel': {
        const members = command.targets.map(item => ({ ...item, requestId: crypto.randomUUID() }));
        presentation.submit('cleanup.cancel', members);
        for (const { target, requestId } of members) cancelWaiting(target, target.workload.identity, requestId);
        break;
      }
      case 'tag':
        offerDecision({ kind: 'tag', ...command.item, tag: command.tag, requestId: crypto.randomUUID() });
        break;
      case 'delete':
        offerDecision({ kind: 'delete', requestId: crypto.randomUUID(),
          items: command.targets.map(item => ({ ...item, requestId: crypto.randomUUID() })) });
        break;
      case 'export': {
        const members = command.targets.map(item => ({ ...item, requestId: crypto.randomUUID() }));
        presentation.submit('export.prepare', members);
        void perform(() => exports.prepareBatch(members.map(({ target, label, requestId }) =>
          ({ selection: { selector: target }, label, requestId }))));
        break;
      }
      case 'resolve': {
        // Each history target keeps its request ID through resolution, decision and delivery.
        const members = command.targets.map(({ target, label }) => ({ target, label, requestId: crypto.randomUUID() }));
        presentation.submit(actionOperations[command.action], members);
        for (const { target, label, requestId } of members)
          resolve(command.action, target, label, members.length > 1, requestId);
        break;
      }
      case 'deliver': {
        const members = command.candidates.flatMap(({ candidate, label }) => candidate.workload
          ? [{ candidate, label, requestId: crypto.randomUUID(), target: { scope: command.scope, workload: candidate.workload } }]
          : []);
        presentation.submit(actionOperations[command.action], members);
        for (const { candidate, label, requestId } of members) {
          execute(command.action, candidate, command.scope, label, requestId, members.length > 1);
        }
        break;
      }
    }
  }

  const empty = connecting ? 'workloads.connecting'
    : !observation ? 'workloads.loading'
    : !visible.length ? (rows.length ? 'workloads.noMatch' : observation.complete ? 'workloads.empty' : 'workloads.incompleteEmpty')
    : undefined;
  const diagnosticKey = key;
  return <main className="hub workload-management" data-theme={appearance.theme}>
    <div className="workload-layout">
      <WorkloadKinds kind={kind} options={discovery.availableKinds} choose={discovery.chooseKind} />
      <div className="workload-main">
        <WorkloadFilters discovery={discovery} projects={projects} roles={connection?.catalog.roles}
          statuses={statuses} activeStatus={activeStatus} refreshing={connecting} refresh={refresh}>
          <button type="button" disabled={!connection} aria-label={t('workloads.exportFolder')} title={t('workloads.exportFolder')} onClick={() => {
            if (connection) void folder(connection.catalog.export_folder);
          }}><WorkloadIcon name="folder" /></button>
          {connection && scope && <WorkloadCleanup key={key}
            bulk={!!capability?.bulk_cleanup && allows('cleanup.bulk')}
            cancel={!!scope.project && allows('cleanup.cancel')}
            onCleanup={policy => offerDecision({ kind: 'cleanup', target: { scope }, label: scopeName,
              policy, requestId: crypto.randomUUID() })}
            onCancel={() => cancelWaiting({ scope }, scopeName)} />}
        </WorkloadFilters>
        <WorkloadDiagnostics key={diagnosticKey} inventory={inventory} candidates={candidates}
          folderIssue={visibleFolderIssue} issue={connection && observation ? issue : undefined}
          requesting={log.some(item => (item.outcome === 'pending' || item.outcome === 'queued') && !item.operation)} />
        <WorkloadInventoryList scope={scope} observationKey={observation && key} rows={visible} language={appearance.language}
          actions={rows => rowActionGroups(rows, { connection, scope, action, actionReady }, dispatch)}>
          {!connecting && (!connection || (issue && !observation))
            ? <WorkloadUnavailable key={diagnosticKey} issue={connectionIssue ?? issue} />
            : empty && <div className="workload-empty" role="status">{t(empty)}</div>}
        </WorkloadInventoryList>
      </div>
    </div>
    {!!actions.length && <div className="workload-action-results">
      {actions.map(item => <WorkloadActionStatus key={item.update.id} item={item.item} update={item.update}
        showDetails={() => { setActivity(item.item.id); setLogShown(true); }} />)}
    </div>}
    <WorkloadManagementLog log={log} groups={presentation.groups} shown={logShown} selected={activity}
      toggle={() => setLogShown(!logShown)}
      select={setActivity} cancel={cancelActivity} openArchiveFolder={archive => {
        const separator = Math.max(archive.lastIndexOf('/'), archive.lastIndexOf('\\'));
        if (separator >= 0) void folder(archive.slice(0, separator + 1));
      }} />
    {confirmation && confirming && <DecisionDialog key={confirming.update.id} title={t('workloads.confirmation')}
      close={() => { if (confirmation.actions.includes('cancel')) respondAction(confirming.update.id, { action: 'cancel' }); }}>
      <p className="workload-path">{t(actionLabels[confirming.action])} · {confirming.item.target
        ? workloadTarget(confirming.item.target) : confirming.item.identity}</p>
      <WorkloadConfirmation key={confirmation.interaction_id} interaction={confirmation}
        runner={confirming.update.runner} pending={confirming.inputPending === true}
        respond={input => respondAction(confirming.update.id, input)} />
    </DecisionDialog>}
    {details && <WorkloadDetails row={details} close={() => setDetails(undefined)} />}
    {exports.decision && !decision && !details && <WorkloadExportDialog key={exports.decision.requestId} decision={exports.decision}
      close={() => {
        const item = exports.decision!;
        if (exports.dismiss(item) && item.requestId) {
          operations.cancelExportDecision(item.requestId);
          presentation.abandon(item.requestId);
        }
      }}
      choose={strategy => {
        const item = exports.decision!;
        setActivity(undefined); setLogShown(true);
        void perform(() => exports.choose(item, strategy));
      }} />}
    {exports.batch && !exports.decision && !decision && !details &&
      <WorkloadBatchExportDialog key={exports.batch[0].requestId} batch={exports.batch} close={() => {
        const batch = exports.batch!;
        if (exports.dismissBatch(batch)) for (const item of batch) if (item.requestId) presentation.abandon(item.requestId);
      }} submit={strategies => {
        setActivity(undefined); setLogShown(true);
        void perform(() => exports.submitBatch(exports.batch!, strategies));
      }} />}
    {decision && !details && <DecisionDialog key={decision.requestId} title={decision.kind === 'resolve' ? t(actionLabels[decision.action])
      : t(decision.kind === 'cleanup' ? 'workloads.cleanup' : decision.kind === 'delete' ? deletionLabel : 'workloads.editTag')}
      close={closeDecision}>
      {'label' in decision && <p className="workload-decision-label">
        {decision.target.workload && decision.target.workload.identity !== decision.label &&
          <span className="workload-identity">{decision.target.workload.identity} · </span>}
        {decision.label}
      </p>}
      {decision.kind === 'delete' && <>
        <p>{t('workloads.cleanupConsequence')}</p>
        {decision.items[0].target.scope.kind === 'subagent-run' && <p>{t('workloads.referenceImpact')}</p>}
        <ol className="workload-batch-targets">{decision.items.map(item => <li key={item.requestId}>
          <strong>{item.label}</strong>
          <div className="workload-path">{workloadTarget(item.target)}</div>
          <div className="workload-path">{item.folder}</div>
        </li>)}</ol>
        <div className="workload-dialog-buttons"><button onClick={closeDecision}>{t('workloads.cancel')}</button>
          <button className="workload-danger" onClick={event => {
            event.currentTarget.disabled = true;
            takeDecision();
            setActivity(undefined); setLogShown(true);
            void submitWorkloadBatch(decision.items, ({ requestId, target, label, retry }, registered) =>
              run({ method: 'cleanup.start', retry, requestId, target, params: target,
                identity: target.workload.identity, displayTarget: label }, true, registered));
          }}>{t(deletionLabel)}</button></div>
      </>}
      {decision.kind === 'cleanup' && <>
        <p>{t(decision.policy === 'extended' ? 'workloads.extendedConsequence' : 'workloads.bulkConsequence')}</p>
        {decision.target.scope.kind === 'subagent-run' && <p>{t('workloads.referenceImpact')}</p>}
        <div className="workload-dialog-buttons"><button onClick={closeDecision}>{t('workloads.cancel')}</button>
          <button className="workload-danger" onClick={() => {
            takeDecision();
            setActivity(undefined); setLogShown(true);
            void perform(() => run({ method: 'cleanup.bulk',
                identity: decision.label, target: decision.target,
                requestId: decision.requestId, displayTarget: decision.label,
                params: { ...decision.target, policy: decision.policy } }, true));
          }}>{t('workloads.cleanScope')}</button></div>
      </>}
      {decision.kind === 'tag' && <form onSubmit={event => {
        event.preventDefault();
        takeDecision();
        void perform(() => run({ method: 'tag.write', target: decision.target,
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
          <button className="workload-primary" type="submit" data-hub-primary>{t('workloads.saveTag')}</button></div>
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
            const label = exact ? decision.label : item.title || item.workload?.identity || t('workloads.noTitle');
            return <div className="workload-candidate-option" key={candidateKey(item) + ':' + index}>
              <details open={decision.result.rows.length === 1}>
                <summary>{label} <WorkloadStatus status={candidateStatus(item)} />
                  {item.unavailable?.reason && <span className="workload-reason">{item.unavailable.reason}</span>}
                </summary>
                <CandidateEvidence candidate={item} />
              </details>
              {actionDelivery(decision.action, item) && <button type="button" className="workload-primary"
                disabled={!actionReady}
                onClick={() => {
                  takeDecision();
                  execute(decision.action, item, decision.target.scope, label, decision.requestId, decision.background);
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
