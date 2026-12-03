import { useCallback, useEffect } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { emitTo, listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import type { HubLog } from './HubLog';
import type { HubWorkNotifications } from './HubWorkNotifications';
import { projectManagementAvailable, type Appearance } from './projectManagement';
import { actionError, RunnerWorkloadAction } from './RunnerWorkloadAction';
import type { RunnerSessions } from './RunnerSessions';
import { methodLabels, mainWindow, syncWorkloadAppearance, workloadActionInput, workloadActionStart,
  workloadActionUpdate, workloadActionWindow, workloadResultEvent, type WorkloadActionInput,
  type WorkloadActionStart, type WorkloadActionUpdate, type WorkloadResultNotice } from './workloadManagement';

export function useHubWorkloadManagement(log: HubLog, sound: HubWorkNotifications, { language, theme }: Appearance,
  sessions: Pick<RunnerSessions, 'deliverWorkloadAction'>, select: (tab: string) => void) {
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
    }, { target: { kind: 'WebviewWindow', label: 'main' } });
    return () => { live = false; void subscription.then(stop => stop()).catch(() => {}); };
  }, [log, sound]);
  useEffect(() => {
    if (!projectManagementAvailable()) return;
    let active: RunnerWorkloadAction | undefined;
    let live = true;
    const input = listen<WorkloadActionInput>(workloadActionInput, ({ payload }) => {
      if (live) active?.respond(payload);
    }, { target: mainWindow });
    const start = listen<WorkloadActionStart>(workloadActionStart, ({ payload }) => {
      if (!live) return;
      const publish = (update: Omit<WorkloadActionUpdate, 'id'>) =>
        void emitTo(workloadActionWindow, workloadActionUpdate, { ...update, id: payload.id }).catch(() => {});
      if (active) {
        publish({ stage: 'finished', outcome: 'not_sent', diagnostic: { failure_code: 'WORKLOAD_ACTION_BUSY' } });
        return;
      }
      const flow = new RunnerWorkloadAction(payload, publish);
      active = flow;
      void sessions.deliverWorkloadAction(payload, flow, publish).catch(actionError).then(result => {
        if (active === flow) active = undefined;
        if (live) publish({ stage: 'finished', ...result });
        if (live && 'tab' in result && result.tab && result.outcome === 'recovered') {
          select(result.tab);
          void getCurrentWindow().setFocus().catch(() => {});
        }
      });
    }, { target: mainWindow });
    return () => { live = false; for (const sub of [input, start]) void sub.then(stop => stop()).catch(() => {}); };
  }, [sessions, select]);
  return useCallback(async () => {
    if (!projectManagementAvailable()) return;
    const stopped = await invoke<boolean | null>('workload_management_settle');
    if (stopped === false) await log.record({ component: 'workload', operation: 'shutdown', runner: '',
      target: '', expected: 'confirmed-outcome', actual: 'outcome_unknown', code: '', nextAction: 'inspect-workload-management-log' });
  }, [log]);
}
