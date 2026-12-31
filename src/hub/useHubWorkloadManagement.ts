import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import type { RunnerView } from './model';
import { recoveryList, recoveryWatch, type RecoveryWatch } from './workloadManagement';
import { invoke } from '@tauri-apps/api/core';
import { emitTo, listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import type { HubLog } from './HubLog';
import type { ReviseHubOperation, UpdateHubOperations } from './HubOperations';
import { useWorkloadManagementFeed } from './WorkloadManagementPresentation';
import type { DesktopNotification } from './desktopNotifications';
import { t } from './i18n';
import type { DispatchNotification } from './notificationDispatch';
import { projectManagementAvailable, type Appearance } from './projectManagement';
import { actionError, RunnerWorkloadAction } from './RunnerWorkloadAction';
import type { RunnerWorkloadDelivery } from './RunnerWorkloadDelivery';
import { methodLabels, mainWindow, showWorkloadManagement, syncWorkloadAppearance, workloadActionInput, workloadActionStart,
  workloadActionUpdate, workloadActionWindow, workloadResultEvent, type WorkloadActionInput,
  type Identity, type WorkloadActionStart, type WorkloadActionUpdate, type WorkloadResultNotice } from './workloadManagement';

export function useHubWorkloadManagement(log: HubLog, dispatch: DispatchNotification, { language, theme }: Appearance,
  delivery: Pick<RunnerWorkloadDelivery, 'deliverWorkloadAction' | 'recoveryTabs'>, select: (tab: string) => void, revise: ReviseHubOperation,
  update: UpdateHubOperations, onRemoved: (root: string, workloads: readonly Identity[]) => Promise<void>, root: string | undefined, externalRunnerCount: number, runners: readonly RunnerView[]) {
  const visible = useRef(runners);
  const watch = useRef<RecoveryWatch>();
  const previous = useRef('');
  const project = useCallback(() => {
    const request = watch.current;
    if (!request?.candidate) return;
    const tabs = delivery.recoveryTabs(visible.current, request.candidate);
    const result = { id: request.id, tabs };
    const key = JSON.stringify(result);
    if (previous.current === key) return;
    previous.current = key;
    void emitTo(workloadActionWindow, recoveryList, result).catch(() => {
      if (watch.current === request) watch.current = undefined;
    });
  }, [delivery]);
  useLayoutEffect(() => {
    visible.current = runners;
    project();
  }, [project, runners]);
  useWorkloadManagementFeed(revise, update, root
    ? () => showWorkloadManagement({ root }, { language, theme }, {}) : undefined);
  const delivered = useRef(new Set<string>());
  const configuration = useRef(Promise.resolve());
  useEffect(() => {
    if (!root || !projectManagementAvailable()) return;
    configuration.current = configuration.current.then(() =>
      invoke<void>('external_work_configure', { root, count: externalRunnerCount })).catch(async error => {
      const kind = error?.kind;
      const code = ['startup', 'transport', 'process_exit', 'shutdown', 'request', 'cancelled'].includes(kind)
        ? 'EXTERNAL_WORK_' + kind.toUpperCase() : 'EXTERNAL_WORK_CONFIGURE_FAILED';
      await log.record({ component: 'workload', operation: 'configure-external-runners', runner: '', target: '',
        expected: 'configured', actual: 'failed', code, nextAction: 'inspect-workload-management-log' });
    });
  }, [root, externalRunnerCount, log]);
  useEffect(() => {
    if (projectManagementAvailable()) void syncWorkloadAppearance({ language, theme }).catch(() => {});
  }, [language, theme]);
  useEffect(() => {
    if (!projectManagementAvailable()) return;
    let live = true;
    const subscription = listen<WorkloadResultNotice>(workloadResultEvent, ({ payload }) => {
      if (!live || !Object.hasOwn(methodLabels, payload.method)) return;
      if (root && payload.removed?.length) void onRemoved(root, payload.removed);
      const code = payload.code && /^[a-zA-Z0-9_]{1,128}$/.test(payload.code) ? payload.code : '';
      const success = ['success', 'settled', 'removed', 'already_absent', 'recovered'].includes(payload.outcome);
      void log.record({ component: 'workload', operation: payload.method, runner: '', target: '',
        expected: 'confirmed-outcome', actual: payload.outcome, code, nextAction: 'inspect-workload-management-log' });
      if (['skipped', 'cancelled', 'allocated'].includes(payload.outcome)) return;
      const { archive, operationId, requestId, sourceTabName, deliveryId } = payload;
      function fresh(channel: 'popup' | 'sound') {
        if (!operationId && !deliveryId) return true;
        const key = JSON.stringify([channel, payload.method, operationId || deliveryId, requestId, payload.outcome]);
        if (delivered.current.has(key)) return false;
        delivered.current.add(key);
        return true;
      }
      const filename = payload.method === 'export.start' && payload.outcome === 'success'
        && typeof archive === 'string' && archive.trim() ? archive.split(/[\\/]/).at(-1) : undefined;
      const popup: DesktopNotification | undefined = filename && archive && operationId && fresh('popup') ? {
        id: JSON.stringify(['workload-export', operationId, requestId]), source: 'workload-export', completedAt: Date.now(),
        content: () => ({
          marker: 'idle', heading: t('desktopNotifications.exportCompleted'), title: filename,
          titleTooltip: filename, context: [sourceTabName, t('desktopNotifications.showExportedFile')].filter(Boolean).join(' · '),
        }),
        capture: () => async ({ report }) => {
          try {
            await invoke('workload_management_select_archive', { path: archive });
            return { outcome: 'completed' };
          } catch {
            report({ operation: 'select-archive', code: 'WORKLOAD_ARCHIVE_OPEN_FAILED', cause: 'Archive selection failed' });
            return { outcome: 'failed', reason: 'archiveFailed' };
          }
        },
      } : undefined;
      if (fresh('sound')) dispatch({ popup, sound: success ? 'workloadCompleted' : 'workloadFailed' });
      else if (popup) dispatch({ popup });
    }, { target: { kind: 'WebviewWindow', label: 'main' } });
    return () => { live = false; void subscription.then(stop => stop()).catch(() => {}); };
  }, [log, dispatch, root, onRemoved]);
  useEffect(() => {
    if (!projectManagementAvailable()) return;
    const active = new Map<string, RunnerWorkloadAction>();
    let live = true;
    const destinations = listen<RecoveryWatch>(recoveryWatch, ({ payload }) => {
      if (!live) return;
      if (payload.candidate) {
        watch.current = payload;
        project();
      } else if (payload.id === watch.current?.id) watch.current = undefined;
    }, { target: mainWindow });
    const input = listen<WorkloadActionInput>(workloadActionInput, ({ payload }) => {
      if (live) active.get(payload.id)?.respond(payload);
    }, { target: mainWindow });
    const start = listen<WorkloadActionStart>(workloadActionStart, ({ payload }) => {
      if (!live || active.has(payload.id)) return;
      const publish = (update: Omit<WorkloadActionUpdate, 'id'>) => {
        if (live && payload.settlementSource && update.stage === 'allocating') {
          select(payload.settlementSource.tab);
          void getCurrentWindow().setFocus().catch(() => {});
        }
        void emitTo(workloadActionWindow, workloadActionUpdate, { ...update, id: payload.id }).catch(() => {});
      };
      const flow = new RunnerWorkloadAction(payload, publish);
      active.set(payload.id, flow);
      void delivery.deliverWorkloadAction(payload, flow, publish).catch(actionError).then(result => {
        const { finalReceipt } = flow;
        if (!finalReceipt) active.delete(payload.id);
        if (live) publish({ stage: 'finished', ...result, ...(finalReceipt && { awaitingReceipt: true }) });
        // A lost connection or closed tab ends observation and leaves the outcome unknown.
        void finalReceipt?.then(late => {
          active.delete(payload.id);
          if (!live) return;
          publish({ stage: 'finished', ...(late ?? result) });
          if (payload.destination && late?.outcome === 'recovered' && 'tab' in result && typeof result.tab === 'string') {
            select(result.tab);
            void getCurrentWindow().setFocus().catch(() => {});
          }
        });
        if (live && !payload.background && 'tab' in result && typeof result.tab === 'string' && result.outcome === 'recovered') {
          select(result.tab);
          void getCurrentWindow().setFocus().catch(() => {});
        }
      });
    }, { target: mainWindow });
    return () => { live = false; for (const sub of [input, start, destinations]) void sub.then(stop => stop()).catch(() => {}); };
  }, [delivery, select, project]);
  const settle = useCallback(async () => {
    if (!projectManagementAvailable()) return;
    await configuration.current;
    const stopped = await invoke<boolean | null>('external_work_settle');
    if (stopped === false) await log.record({ component: 'workload', operation: 'shutdown', runner: '',
      target: '', expected: 'confirmed-outcome', actual: 'outcome_unknown', code: '', nextAction: 'inspect-workload-management-log' });
    return stopped;
  }, [log]);
  return settle;
}
