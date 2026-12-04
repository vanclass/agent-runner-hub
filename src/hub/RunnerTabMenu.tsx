import { useId, useState } from 'react';
import { ConfirmationDialog } from './ConfirmationDialog';
import { HubContextMenu, type ContextMenuAnchor, type ContextMenuItem } from './HubContextMenu';
import { t, type MessageKey } from './i18n';
import type { RunnerSession, RunnerSessions } from './RunnerSessions';
import { RunnerRecoveryConfirmation } from './RunnerTerminal';
import { interruptContext, runTabWork, tabWorkActions } from './runnerTabWork';
import { projectManagementAvailable } from './projectManagement';
import type { ExportRequest } from './workloadManagement';

const icons = {
  interrupt: 'M6 6h12v12H6z',
  resume: 'M8 5l12 7-12 7z',
  export: 'M12 3v12m-4-4 4 4 4-4M5 16v5h14v-5',
  configure: 'M12 7v5l3 2M21 12a9 9 0 1 1-9-9',
  cancel: 'M4 4l16 16M5.6 5.6a9 9 0 0 1 12.8 12.8M3 12a9 9 0 0 0 9 9',
  ready: 'M20 7v5h-5M20 12a8 8 0 1 0-2 5',
  deferred: 'M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z',
  pending: 'M6 6l12 12M18 6 6 18',
  running: 'M20 12a8 8 0 1 1-8-8',
  recover: 'M8 6H3v5m0 0a9 9 0 1 1 1 6M3 11l5-5',
  rename: 'm4 16-1 5 5-1L20 8l-4-4L4 16zm9-9 4 4',
  close: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7',
};

export type RunnerTabControls = Pick<RunnerSessions, 'get' | 'restartState' | 'restartRunner' | 'cancelRestart' | 'recover' | 'recentWork'>;
type Confirmation = { session: RunnerSession; invoker: HTMLElement }
  & ({ kind: 'interrupt'; context: string; name: string } | { kind: 'recover' });

function item(id: keyof typeof icons, key: MessageKey, select: () => void, disabled?: boolean): ContextMenuItem {
  return { id, label: t(key), select, disabled, icon: <svg viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <path d={icons[id]} />
  </svg> };
}

export function RunnerTabMenu({ id, name, anchor, controls, onDismiss, onRename, onRemove, onSelect, onExport }: {
  id: string; name: string; anchor?: ContextMenuAnchor;
  controls: RunnerTabControls; onDismiss: () => void; onRename: () => void;
  onRemove: (invoker: HTMLElement) => void; onSelect: () => void;
  onExport: (root: string, request: ExportRequest) => void;
}) {
  const [confirmation, setConfirmation] = useState<Confirmation>();
  const descriptionId = useId();
  const closeConfirmation = () => setConfirmation(undefined);
  if (confirmation) {
    const { session, invoker } = confirmation;
    const current = () => controls.get(id) === session;
    if (confirmation.kind === 'recover') return <RunnerRecoveryConfirmation invoker={invoker}
      onCancel={closeConfirmation} onConfirm={() => { closeConfirmation(); if (current()) controls.recover(id); }} />;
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
  const session = controls.get(id);
  const restart = controls.restartState(id);
  const work = tabWorkActions(session);
  const workItems: ContextMenuItem[] = [], lifecycle: ContextMenuItem[] = [];
  if (session && work) {
    if (work.interrupt) workItems.push(item('interrupt', 'tabMenu.interrupt', () =>
      setConfirmation({ kind: 'interrupt', name, session, context: interruptContext(session), invoker: anchor.invoker })));
    if (work.resume) workItems.push(item('resume', 'tabMenu.resume', () => void runTabWork(session, 'resume')));
    if (work.configure) workItems.push(item('configure', 'tabMenu.autoResume', () => {
      onSelect();
      void runTabWork(session, 'configure');
    }));
    if (work.cancel) workItems.push(item('cancel', 'tabMenu.cancelAutoResume', () => void runTabWork(session, 'cancel')));
  }
  const recent = projectManagementAvailable() && controls.recentWork.eligible(id);
  if (session && recent) workItems.push(item('export', 'tabMenu.exportRecentWorkload', () => {
    const current = controls.recentWork.eligible(id);
    const source = controls.get(id);
    if (!source || !current?.selection || current.key !== recent.key || current.start !== recent.start
      || current.session !== recent.session || current.generation !== recent.generation) return;
    onExport(source.installationRoot, { id: crypto.randomUUID(), selection: current.selection, sourceTabName: source.view.name });
  }));
  if (restart === 'ready') lifecycle.push(item('ready', 'tabMenu.restart', () => controls.restartRunner(id)));
  if (restart === 'deferred') lifecycle.push(item('deferred', 'tabMenu.scheduleRestart', () => controls.restartRunner(id)));
  if (restart === 'pending') lifecycle.push(item('pending', 'tabMenu.cancelRestart', () => controls.cancelRestart(id)));
  if (restart === 'running') lifecycle.push(item('running', 'tabMenu.restarting', () => {}, true));
  if (session?.canRecover && restart !== 'running') lifecycle.push(item('recover', 'tabMenu.recover', () => {
    if (session.view.status === 'running') setConfirmation({ kind: 'recover', session, invoker: anchor.invoker });
    else controls.recover(id);
  }));
  const tabs = [item('rename', 'sidebar.rename', onRename), item('close', 'tabMenu.close', () => onRemove(anchor.invoker))];
  return <HubContextMenu anchor={anchor} label={t('tabMenu.label', { name })}
    groups={[workItems, lifecycle, tabs]} onDismiss={onDismiss} />;
}
