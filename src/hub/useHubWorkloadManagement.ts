import { useCallback, useEffect } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { emitTo, listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import type { HubLog } from './HubLog';
import type { ReviseHubOperation } from './HubOperations';
import { useWorkloadManagementFeed } from './WorkloadManagementPresentation';
import type { DesktopNotificationQueue } from './desktopNotifications';
import { errorText, t, tr } from './i18n';
import type { HubWorkNotifications } from './HubWorkNotifications';
import { projectManagementAvailable, type Appearance } from './projectManagement';
import { actionError, RunnerWorkloadAction } from './RunnerWorkloadAction';
import type { RunnerSessions } from './RunnerSessions';
import { methodLabels, mainWindow, syncWorkloadAppearance, workloadActionInput, workloadActionStart,
  workloadActionUpdate, workloadActionWindow, workloadResultEvent, type WorkloadActionInput,
  type WorkloadActionStart, type WorkloadActionUpdate, type WorkloadResultNotice } from './workloadManagement';

export function useHubWorkloadManagement(log: HubLog, sound: HubWorkNotifications,
  { show }: DesktopNotificationQueue, { language, theme }: Appearance,
  sessions: Pick<RunnerSessions, 'deliverWorkloadAction'>, select: (tab: string) => void, revise: ReviseHubOperation) {
  useWorkloadManagementFeed(revise);
  useEffect(() => {
    if (projectManagementAvailable()) void syncWorkloadAppearance({ language, theme }).catch(() => {});
  }, [language, theme]);
  useEffect(() => {
    if (!projectManagementAvailable()) return;
    let live = true;
    const subscription = listen<WorkloadResultNotice>(workloadResultEvent, ({ payload }) => {
      if (!live || !Object.hasOwn(methodLabels, payload.method)) return;
      const code = payload.code && /^[a-zA-Z0-9_]{1,128}$/.test(payload.code) ? payload.code : '';
      const success = ['success', 'settled', 'removed', 'already_absent', 'recovered'].includes(payload.outcome);
      void log.record({ component: 'workload', operation: payload.method, runner: '', target: '',
        expected: 'confirmed-outcome', actual: payload.outcome, code, nextAction: 'inspect-workload-management-log' });
      if (!['skipped', 'cancelled', 'allocated'].includes(payload.outcome)) sound.notify(success ? 'workCompleted' : 'workInterrupted');
      const { archive, operationId, requestId, sourceTabName } = payload;
      if (payload.method !== 'export.start' || payload.outcome !== 'success' || !operationId
        || typeof archive !== 'string' || !archive.trim()) return;
      const filename = archive.split(/[\\/]/).at(-1);
      if (!filename) return;
      show({
        id: JSON.stringify(['workload-export', operationId, requestId]), source: 'workload-export', completedAt: Date.now(),
        content: () => ({
          marker: 'idle', heading: t('desktopNotifications.exportCompleted'), title: filename,
          titleTooltip: filename, context: [sourceTabName, t('desktopNotifications.showExportedFile')].filter(Boolean).join(' · '),
        }),
        async onClick({ report }) {
          try { await invoke('workload_management_select_archive', { path: archive }); }
          catch (error) { report({ operation: 'select-archive', code: 'WORKLOAD_ARCHIVE_OPEN_FAILED', cause: tr(errorText(error)) }); }
        },
      });
    }, { target: { kind: 'WebviewWindow', label: 'main' } });
    return () => { live = false; void subscription.then(stop => stop()).catch(() => {}); };
  }, [log, show, sound]);
  useEffect(() => {
    if (!projectManagementAvailable()) return;
    const active = new Map<string, RunnerWorkloadAction>();
    let live = true;
    const input = listen<WorkloadActionInput>(workloadActionInput, ({ payload }) => {
      if (live) active.get(payload.id)?.respond(payload);
    }, { target: mainWindow });
    const start = listen<WorkloadActionStart>(workloadActionStart, ({ payload }) => {
      if (!live) return;
      const publish = (update: Omit<WorkloadActionUpdate, 'id'>) =>
        void emitTo(workloadActionWindow, workloadActionUpdate, { ...update, id: payload.id }).catch(() => {});
      const flow = new RunnerWorkloadAction(payload, publish);
      active.set(payload.id, flow);
      void sessions.deliverWorkloadAction(payload, flow, publish).catch(actionError).then(result => {
        active.delete(payload.id);
        if (live) publish({ stage: 'finished', ...result });
        if (live && 'tab' in result && result.tab && result.outcome === 'recovered') {
          select(result.tab);
          void getCurrentWindow().setFocus().catch(() => {});
        }
      });
    }, { target: mainWindow });
    return () => { live = false; for (const sub of [input, start]) void sub.then(stop => stop()).catch(() => {}); };
  }, [sessions, select]);
  const settle = useCallback(async () => {
    if (!projectManagementAvailable()) return;
    const stopped = await invoke<boolean | null>('workload_management_settle');
    if (stopped === false) await log.record({ component: 'workload', operation: 'shutdown', runner: '',
      target: '', expected: 'confirmed-outcome', actual: 'outcome_unknown', code: '', nextAction: 'inspect-workload-management-log' });
  }, [log]);
  return settle;
}
