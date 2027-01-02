import { useEffect, useId, useMemo, useState, useSyncExternalStore } from 'react';
import { useContext } from 'react';
import { ShortcutContext } from './shortcuts';
import { ConfirmationDialog } from './ConfirmationDialog';
import { copyManagementText } from './ProjectDiagnostic';
import { HubContextMenu, type ContextMenuAnchor, type ContextMenuChild, type ContextMenuItem } from './HubContextMenu';
import { t, type MessageKey } from './i18n';
import type { RunnerSession } from './RunnerSession';
import type { RunnerSessions } from './RunnerSessions';
import { detachTabWork, interruptContext, runTabFinalize, runTabWork } from './runnerTabWork';
import type { DetachDecision, DetachInspection } from './RunnerDetach';
import { same } from './runnerConfigContract';
import type { DetachedRecovery, RecoveryReference } from './RunnerRecovery';
import type { AuthenticatedRunnerConnection } from './runnerControlTransport';
import { projectManagementAvailable } from './projectManagement';
import { exportSelectionLabel, type ExportRequest, type SettlementSource } from './workloadManagement';

const icons = {
  stop: 'M6 6h12v12H6z',
  start: 'M8 5l12 7-12 7z',
  move: 'M3 7h17m-5-5 5 5-5 5M21 17H4m5-5-5 5 5 5',
  run: 'M8 5l12 7-12 7z',
  interrupt: 'M6 6h12v12H6z',
  resume: 'M8 5l12 7-12 7z',
  finalize: 'M5 12l4 4L19 6M5 21h14',
  report: 'M5 3h10l4 4v14H5zM14 3v5h5M8 12h8M8 16h6',
  settle: 'M4 12h4l2 3h4l2-3h4M4 12l3-6h10l3 6v7H4z',
  detach: 'M8 5H4v14h4m8-14h4v14h-4M8 12h8m-3-3 3 3-3 3',
  copyTermination: 'M9 9h12v12H9zM5 15H3V3h12v2',
  retryTermination: 'M4 12a8 8 0 1 1 2 5M4 5v7h7',
  retryDetach: 'M4 12a8 8 0 1 1 2 5M4 5v7h7',
  export: 'M12 3v12m-4-4 4 4 4-4M5 16v5h14v-5',
  configure: 'M12 7v5l3 2M21 12a9 9 0 1 1-9-9',
  cancel: 'M4 4l16 16M5.6 5.6a9 9 0 0 1 12.8 12.8M3 12a9 9 0 0 0 9 9',
  ready: 'M20 7v5h-5M20 12a8 8 0 1 0-2 5',
  deferred: 'M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z',
  pending: 'M6 6l12 12M18 6 6 18',
  running: 'M20 12a8 8 0 1 1-8-8',
  recover: 'M8 6H3v5m0 0a9 9 0 1 1 1 6M3 11l5-5',
  recoverLast: 'M8 6H3v5m0 0a9 9 0 1 1 1 6M3 11l5-5',
  rename: 'm4 16-1 5 5-1L20 8l-4-4L4 16zm9-9 4 4',
  duplicate: 'M8 8h12v13H8zM5 16H3V3h12v2',
  close: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7',
};

export type RunnerTabControls = Pick<RunnerSessions, 'get' | 'getFailure' | 'retryFailure' | 'dismissFailure'
  | 'restarts' | 'recentWork' | 'duplicate' | 'subscribe' | 'revision'>;
const closed = () => () => {};
type Confirmation = { session: RunnerSession; invoker: HTMLElement }
  & ({ kind: 'interrupt'; context: string; name: string }
    | { kind: 'finalize'; name: string; task: string; connection: AuthenticatedRunnerConnection;
        reference: Extract<RecoveryReference, { family: 'task-run' }> }
    | { kind: 'detach'; inspection: DetachInspection });

function icon(id: keyof typeof icons) {
  return <svg viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <path d={icons[id]} />
  </svg>;
}

function item(id: keyof typeof icons, key: MessageKey, select: () => void, disabled?: boolean): ContextMenuItem {
  return { id, label: t(key), select, disabled, icon: icon(id) };
}

type ExportWork = (root: string, request: ExportRequest) => void;
type RecentWork = { root: string; selection?: ExportRequest['selection'] };

function exportItem(name: string, eligible: () => RecentWork | undefined, onExport: ExportWork) {
  const recent = projectManagementAvailable() ? eligible() : undefined;
  if (!recent?.selection) return;
  return {
    ...item('export', 'tabMenu.exportRecentWorkload', () => {
      const current = eligible();
      if (!current?.selection) return;
      onExport(current.root, { id: crypto.randomUUID(), selection: current.selection, sourceTabName: name });
    }),
    secondaryText: exportSelectionLabel(recent.selection),
  };
}

export type TabMenuAnchor = ContextMenuAnchor & {
  destinations?: ContextMenuChild[];
};

export function RetainedTabMenu({ runner, session, anchor, controls, onDismiss, onSelect, onExport }: {
  runner: RunnerSessions['failures'][number]; session: RunnerSession; anchor?: ContextMenuAnchor;
  controls: Pick<RunnerTabControls, 'getFailure' | 'retryFailure' | 'dismissFailure' | 'duplicate'>;
  onDismiss: () => void; onSelect: (id: string) => void; onExport: ExportWork;
}) {
  const { id, name } = runner;
  const [confirm, setConfirm] = useState<HTMLElement>();
  const [copy, setCopy] = useState<'ok' | 'failed'>();
  const descriptionId = useId();
  const current = () => controls.getFailure(id) === session;
  if (!current()) return null;
  if (confirm) return <ConfirmationDialog title={t('tabMenu.close')} invoker={confirm} describedBy={descriptionId}
    description={<p id={descriptionId}>{t('lifecycle.dismissWarning', { name })}</p>}
    cancelLabel={t('menu.cancel')} confirmLabel={t('tabMenu.close')}
    onCancel={() => setConfirm(undefined)} onConfirm={() => controls.dismissFailure(id, session)} />;
  if (!anchor) return copy && <span role="status">{t(copy === 'ok' ? 'operations.copied' : 'preview.copyFailed')}</span>;
  const recent = exportItem(name, () => current() && projectManagementAvailable()
    ? { root: session.installationRoot, selection: session.retiredTab?.workload } : undefined, onExport);
  const lifecycle = [item('copyTermination', 'lifecycle.copyTermination', async () => {
    if (!current()) return;
    try {
      await copyManagementText(session.terminationInformation(id, name));
      if (current()) setCopy('ok');
    } catch {
      if (current()) setCopy('failed');
    }
  })];
  if (runner.retryable) lifecycle.push(item('retryTermination', 'lifecycle.retryTermination', () => {
    if (current()) controls.retryFailure(id);
  }));
  return <TabCommands {...{ id, name, anchor, controls, onSelect, lifecycle }} retained={session}
    onDismiss={() => { setCopy(undefined); onDismiss(); }} workload={recent ? [recent] : []}
    onClose={() => { if (current()) setConfirm(anchor.invoker); }} />;
}

export function RunnerTabMenu({ id, name, anchor, controls, onDismiss, onRename, onRemove, onSelect, onExport, onSettle }: {
  id: string; name: string; anchor?: TabMenuAnchor;
  controls: RunnerTabControls; onDismiss: () => void; onRename: () => void;
  onRemove: (invoker: HTMLElement) => void; onSelect: (tab?: string) => void;
  onExport: ExportWork;
  onSettle: (source: SettlementSource) => void;
}) {
  const entryShortcut = useContext(ShortcutContext)?.shortcuts.entry;
  const [confirmation, setConfirmation] = useState<Confirmation>();
  const [attempt, retry] = useState(0);
  const [detach, setDetach] = useState<{ anchor: ContextMenuAnchor; session: RunnerSession; key: string; decision: DetachDecision }>();
  const [manualRecovery, setManualRecovery] = useState<{
    anchor: ContextMenuAnchor; candidate: DetachedRecovery; connection: string;
  }>();
  const descriptionId = useId();
  // The items depend on session state that the row does not present.
  useSyncExternalStore(anchor ? controls.subscribe : closed, () => anchor ? controls.revision(id) : 0);
  const session = controls.get(id);
  const candidate = session?.actions.recoveryIdle
    ? session.control.recovery.recoverableLast : undefined;
  const authenticated = session?.control.authenticatedConnection;
  const origin = useMemo(() => ({ session, authenticated, report: session?.actions.work?.report, binding: session?.control.typedRun.currentDesignBinding }), [anchor, id]);
  const recoveryConnection = authenticated && JSON.stringify(authenticated);
  const connection = anchor && !session?.control.detachments.pending && session?.control.detachments.key;
  useEffect(() => {
    if (!anchor || !session || !connection) return;
    let open = true;
    void session.control.detachments.inspectDetach().then(decision => {
      if (open && decision && controls.get(id) === session && session.control.detachments.key === connection)
        setDetach({ anchor, session, decision, key: connection });
    });
    return () => { open = false; };
  }, [anchor, session, connection, attempt, id, controls]);
  useEffect(() => {
    if (!anchor || !session || !candidate || !recoveryConnection) return;
    let open = true;
    void session.control.recovery.inspectLast(candidate).then(available => {
      if (open && available) setManualRecovery({ anchor, candidate, connection: recoveryConnection });
    });
    return () => { open = false; };
  }, [anchor, session, candidate, recoveryConnection]);
  const closeConfirmation = () => setConfirmation(undefined);
  if (confirmation) {
    const { session, invoker } = confirmation;
    const current = () => controls.get(id) === session;
    if (confirmation.kind === 'finalize') return <ConfirmationDialog
      title={t('tabMenu.finalizeTitle')} describedBy={descriptionId} invoker={invoker}
      description={<div id={descriptionId}>
        <dl className="tab-close-target">
          <dt>{t('tabMenu.targetRunner')}</dt><dd>{confirmation.name}</dd>
          <dt>{t('tabMenu.targetTask')}</dt><dd>{confirmation.task}</dd>
        </dl>
        <p>{t('tabMenu.finalizeWarning')}</p>
        <p>{t('tabMenu.finalizePermanent')}</p>
      </div>}
      cancelLabel={t('hubExit.cancel')} confirmLabel={t('tabMenu.finalize')} onCancel={closeConfirmation}
      onConfirm={() => {
        closeConfirmation();
        if (same(confirmation.reference, session.control.recovery.connectedReference))
          void runTabFinalize(session, confirmation.connection, current);
      }} />;
    if (confirmation.kind === 'detach') return <ConfirmationDialog
      title={t(confirmation.inspection.reconcile ? 'tabMenu.reconcile' : 'tabMenu.detach')} describedBy={descriptionId} invoker={invoker}
      description={<p id={descriptionId}>{t(confirmation.inspection.reconcile ? 'tabMenu.reconcileDetail' : 'tabMenu.detachDetail',
        { name, workload: confirmation.inspection.selection.workload_id })}</p>}
      cancelLabel={t('tabMenu.no')} confirmLabel={t(confirmation.inspection.reconcile ? 'tabMenu.reconcile' : 'tabMenu.detach')} onCancel={closeConfirmation}
      onConfirm={() => {
        closeConfirmation();
        if (current()) void detachTabWork(session, confirmation.inspection, controls.recentWork.eligible(id)?.selection);
      }} />;
    return <ConfirmationDialog title={t('tabMenu.interruptTitle')} describedBy={descriptionId} invoker={invoker}
      description={<div id={descriptionId}><dl className="tab-close-target">
        <dt>{t('tabs.target')}</dt><dd>{confirmation.name}</dd>
      </dl><p>{t('tabMenu.interruptDetail')}</p></div>}
      cancelLabel={t('tabMenu.no')} confirmLabel={t('tabMenu.yes')} onCancel={closeConfirmation}
      onConfirm={() => {
        closeConfirmation();
        if (current() && interruptContext(session) === confirmation.context) void runTabWork(session, 'interrupt');
      }} />;
  }
  if (!anchor) return null;
  const current = () => controls.get(id) === session && same(authenticated, session?.control.authenticatedConnection);
  const restart = controls.restarts.state(id);
  const work = session?.actions.work;
  const workItems: ContextMenuItem[] = [];
  let settlement: ContextMenuItem | undefined;
  const workload: ContextMenuItem[] = [];
  const lifecycle: ContextMenuItem[] = [];
  if (session && work) {
    const product = session.control.typedRun.currentDesignBinding;
    const sameProduct = () => !product && !origin.binding || origin.session === session
      && same(origin.authenticated, authenticated) && !!product && product === origin.binding
      && product === session.control.typedRun.currentDesignBinding
      && same(origin.authenticated, session.control.authenticatedConnection)
      && !session.references.hasUncertainMutation;
    if (work.run && authenticated && sameProduct()) workItems.push(item('run', product ? 'tabMenu.productRun' : 'tabMenu.run', () => {
      if (current() && sameProduct()) void runTabWork(session, 'run');
    }));
    if (work.resume) workItems.push(item('resume', 'tabMenu.resume', () => { if (current()) void runTabWork(session, 'resume'); }));
    if (work.configure) workItems.push(item('configure', 'tabMenu.autoResume', () => {
      if (!current()) return;
      onSelect();
      void runTabWork(session, 'configure');
    }));
    if (work.cancel) workItems.push(item('cancel', 'tabMenu.cancelAutoResume', () => { if (current()) void runTabWork(session, 'cancel'); }));
    if (work.interrupt) workItems.push(item('interrupt', 'tabMenu.interrupt', () =>
      setConfirmation({ kind: 'interrupt', name, session, context: interruptContext(session), invoker: anchor.invoker })));
    if (authenticated) {
      const ownsTab = () => controls.get(id) === session;
      const selectTaskAction = (action: () => void) => {
        if (!ownsTab() || !same(authenticated, session.control.authenticatedConnection)) return;
        onSelect();
        action();
      };
      if (work.finalize) workItems.push({
        ...item('finalize', 'tabMenu.finalize', () => selectTaskAction(() => {
          const reference = session.control.recovery.connectedReference;
          if (reference?.family !== 'task-run') return;
          const recent = controls.recentWork.eligible(id)?.selection;
          const task = reference.repository_namespace === 'workspace-agent-workspace'
            ? `agent-workspace #${reference.task_number}`
            : recent && 'taskNumber' in recent && recent.repositoryNamespace === reference.repository_namespace
              && recent.taskNumber === reference.task_number && recent.workloadId === reference.task_workload_id
              ? exportSelectionLabel(recent) : `#${reference.task_number}`;
          setConfirmation({ kind: 'finalize', session, name, task, reference: { ...reference },
            connection: authenticated, invoker: anchor.invoker });
        })),
        secondaryText: t('tabMenu.finalizeConsequence'),
      });
      const detached = work.settle;
      if (detached) settlement = item('settle', 'tabMenu.settle', () => selectTaskAction(() =>
        onSettle({ tab: id, connection: authenticated, detached })));
    }
    if (work.report && origin.session === session && origin.report === work.report && same(origin.authenticated, authenticated))
      workItems.push(item('report', 'tabMenu.report', () => {
        if (current() && session.actions.work?.report === origin.report) void runTabWork(session, 'report');
      }));
  }
  const owner = session?.control.detachments;
  if (session && owner?.applicable) {
    const decision = detach?.anchor === anchor && detach.key === connection && detach.session === session
      ? detach.decision : undefined;
    const inspection = decision?.kind === 'eligible' ? decision.inspection : undefined;
    const { activity, observation } = session.control.snapshot;
    const execution = observation?.execution;
    const active = activity === 'running' || activity === 'mixed' || execution?.owned_execution_alive
      || execution?.task_phase_active || execution?.lifecycle_state === 'TASK_STARTING';
    if (inspection && (inspection.reconcile || !active) && session.actions.canDetach(inspection)) {
      workload.push(item('detach', inspection.reconcile ? 'tabMenu.reconcile' : 'tabMenu.detach', () => {
        if (current() && session.actions.canDetach(inspection))
          setConfirmation({ kind: 'detach', session, inspection, invoker: anchor.invoker });
      }));
    }
    if (decision?.kind === 'failed') workload.push({
      ...item('retryDetach', 'tabMenu.retryDetach', () => {
        owner.invalidate();
        setDetach(undefined);
        retry(value => value + 1);
      }), keepOpen: true,
    });
  }
  if (session && authenticated && candidate && manualRecovery?.anchor === anchor && manualRecovery.candidate === candidate
    && manualRecovery.connection === recoveryConnection && restart !== 'running') {
    const connection = authenticated;
    workload.push(item('recoverLast', 'tabMenu.recoverLast', () => {
      const current = () => controls.get(id) === session && same(connection, session.control.authenticatedConnection);
      if (!current() || !session.actions.recoveryIdle) return;
      void session.control.recovery.recoverLast(candidate, connection.connectionGeneration, current, () =>
        session.actions.recoveryIdle).then(detail => {
        if (current()) session.quick.feedback.showCommandDetail(detail, undefined,
          typeof detail === 'object' && detail.key === 'tabMenu.recoverLastUnknown' ? 'warning' : 'error');
      });
    }));
  }
  const recent = exportItem(name, () => controls.recentWork.eligible(id), onExport);
  if (recent) workload.unshift(recent);
  const ownsSession = () => controls.get(id) === session;
  if (session && (session.stopped || session.view.status === 'running')) {
    lifecycle.push(item(session.stopped ? 'start' : 'stop', session.stopped ? 'tabMenu.start' : 'tabMenu.stop',
      () => { if (current()) void controls.restarts.changeProcess(session); }, !controls.restarts.canChangeProcess(session)));
  }
  if (restart === 'ready') lifecycle.push(item('ready', 'tabMenu.restart', () => ownsSession() && controls.restarts.restart(id)));
  if (restart === 'deferred') lifecycle.push(item('deferred', 'tabMenu.scheduleRestart', () => ownsSession() && controls.restarts.restart(id)));
  if (restart === 'pending') lifecycle.push(item('pending', 'tabMenu.cancelRestart', () => ownsSession() && controls.restarts.cancel(id)));
  if (restart === 'running') lifecycle.push(item('running', 'tabMenu.restarting', () => {}, true));
  if (session?.actions.recover && restart !== 'running') lifecycle.push(item('recover', 'tabMenu.recover', () => {
    if (ownsSession()) controls.restarts.recover(id);
  }));
  if (settlement) workload.push(settlement);
  const tabs: ContextMenuItem[] = [{
    ...item('rename', 'sidebar.rename', onRename), shortcut: entryShortcut === 'F2' ? undefined : 'F2',
  }];
  if (anchor.destinations) tabs.push({
    id: 'move', label: t('tabMenu.move'), icon: icon('move'),
    children: anchor.destinations, disabled: !anchor.destinations.length,
  });
  return <TabCommands {...{ id, name, anchor, controls, onDismiss, onSelect, tabs, workItems, workload, lifecycle }}
    onClose={() => onRemove(anchor.invoker)} />;
}

export function duplicateTab(controls: Pick<RunnerTabControls, 'duplicate'>, id: string,
  onSelect: (id: string) => void, retained?: RunnerSession) {
  const copy = controls.duplicate(id, retained);
  if (copy) onSelect(copy);
}

function TabCommands({ id, name, anchor, controls, onDismiss, onSelect, tabs = [], workItems = [],
  workload, lifecycle, onClose, retained }: {
  id: string; name: string; anchor: ContextMenuAnchor; controls: Pick<RunnerTabControls, 'duplicate'>;
  onDismiss: () => void; onSelect: (id: string) => void; retained?: RunnerSession;
  tabs?: ContextMenuItem[]; workItems?: ContextMenuItem[]; workload: ContextMenuItem[];
  lifecycle: ContextMenuItem[]; onClose: () => void;
}) {
  const bindings = useContext(ShortcutContext)?.shortcuts;
  const tabItems = [...tabs];
  if (!retained || retained.retiredTab) {
    tabItems.push({
      ...item('duplicate', retained ? 'tabMenu.duplicateRetained' : 'tabMenu.duplicate',
        () => duplicateTab(controls, id, onSelect, retained)),
      shortcut: bindings?.duplicate,
    });
  }
  return <HubContextMenu anchor={anchor} label={t('tabMenu.label', { name })}
    groups={[
      { heading: t('tabMenu.groups.work'), items: workItems },
      { heading: t('tabMenu.groups.workload'), items: workload },
      { heading: t('tabMenu.groups.runner'), items: lifecycle },
      { heading: t('tabMenu.groups.tab'), items: tabItems },
      [item('close', 'tabMenu.close', onClose)],
    ]} onDismiss={onDismiss} />;
}
