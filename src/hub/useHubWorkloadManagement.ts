import { useCallback, useEffect } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { HubLog } from './HubLog';
import type { HubWorkNotifications } from './HubWorkNotifications';
import { projectManagementAvailable, type Appearance } from './projectManagement';
import { methodLabels, syncWorkloadAppearance, workloadResultEvent, type WorkloadResultNotice } from './workloadManagement';

export function useHubWorkloadManagement(log: HubLog, sound: HubWorkNotifications, { language, theme }: Appearance) {
  useEffect(() => {
    if (projectManagementAvailable()) void syncWorkloadAppearance({ language, theme }).catch(() => {});
  }, [language, theme]);
  useEffect(() => {
    if (!projectManagementAvailable()) return;
    let live = true;
    const subscription = listen<WorkloadResultNotice>(workloadResultEvent, ({ payload }) => {
      if (!live || !Object.hasOwn(methodLabels, payload.method)) return;
      const code = payload.code && /^[a-zA-Z0-9_]{1,128}$/.test(payload.code) ? payload.code : '';
      const success = ['success', 'settled', 'removed', 'already_absent'].includes(payload.outcome);
      void log.record({ component: 'workload', operation: payload.method, runner: '', target: '',
        expected: 'confirmed-outcome', actual: payload.outcome, code, nextAction: 'inspect-workload-management-log' });
      if (!['skipped', 'cancelled'].includes(payload.outcome)) sound.notify(success ? 'workCompleted' : 'workInterrupted');
    }, { target: { kind: 'WebviewWindow', label: 'main' } });
    return () => { live = false; void subscription.then(stop => stop()).catch(() => {}); };
  }, [log, sound]);
  return useCallback(async () => {
    if (!projectManagementAvailable()) return;
    const stopped = await invoke<boolean | null>('workload_management_settle');
    if (stopped === false) await log.record({ component: 'workload', operation: 'shutdown', runner: '',
      target: '', expected: 'confirmed-outcome', actual: 'outcome_unknown', code: '', nextAction: 'inspect-workload-management-log' });
  }, [log]);
}
