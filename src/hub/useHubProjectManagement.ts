import { useCallback, useEffect, useRef, useState } from 'react';
import { emitTo, listen } from '@tauri-apps/api/event';
import { captureProjectResults } from './HubLogCapture';
import type { HubLog } from './HubLog';
import type { DispatchNotification } from './notificationDispatch';
import { managementWindow, projectManagementAvailable, projectOperationId, type ManagementDestination } from './projectManagement';
import { effects, projectCancelEvent, projectFailure, projectResultKey, projectResultText, projectUpdateEvent,
  type ProjectAttention, type ProjectUpdate } from './projectManagementResults';
import type { DesktopNotificationQueue } from './desktopNotifications';
import { errorText, msg, t, tr } from './i18n';
import type { ReviseHubOperation } from './HubOperations';

const notificationId = (identity: string) => JSON.stringify(['project', identity]);

export function useHubProjectManagement(log: HubLog, dispatch: DispatchNotification,
  dismiss: DesktopNotificationQueue['dismiss'],
  open: (destination: ManagementDestination) => Promise<void>, revise: ReviseHubOperation) {
  const [capture] = useState(() => captureProjectResults(log));
  const [status, setStatus] = useState<{ active: number; attention: ProjectAttention[] }>({ active: 0, attention: [] });
  const attention = useRef(new Map<string, ProjectAttention>());
  const delivered = useRef(new Set<string>());
  const drain = useRef<{ opened: boolean; seen: boolean; resolve?: () => void }>({ opened: false, seen: false });
  const rows = useRef(new Map<string, string>());
  const navigation = useRef(open);
  navigation.current = open;
  const dismissNotice = useCallback((identity: string) => {
    dismiss(item => item.id === notificationId(identity));
  }, [dismiss]);

  const openNotice = useCallback(async (item: ProjectAttention) => {
    await navigation.current('requestNoticeId' in item
      ? { page: 'diagnostic', requestNoticeId: item.requestNoticeId }
      : { page: 'operations', operationId: item.operationId });
    dismissNotice(item.identity);
    if (attention.current.delete(item.identity)) {
      setStatus(current => ({ ...current, attention: [...attention.current.values()] }));
    }
  }, [dismissNotice]);
  const select = useCallback(async (identity: string) => {
    const item = attention.current.get(identity);
    if (item) await openNotice(item);
  }, [openNotice]);

  useEffect(() => {
    if (!projectManagementAvailable()) return;
    let disposed = false;
    const target = { target: { kind: 'WebviewWindow', label: 'main' } } as const;
    const subscription = listen<ProjectUpdate>(projectUpdateEvent, ({ payload }) => {
        if (disposed) return;
        drain.current.opened = true;
        const latest = new Map<string, string>();
        for (const row of payload.jobs) {
          const id = projectOperationId(row.jobId);
          const signature = JSON.stringify(row);
          latest.set(id, signature);
          if (rows.current.get(id) === signature) continue;
          revise(id, () => ({
            id, name: msg(effects[row.effect]), target: row.project, status: row.status,
            label: row.status === 'problem' ? projectResultText(row.effect, '', row.outcome ?? 'unverified')
              : msg(row.status === 'decision' ? 'project.actionRequired'
                : row.status === 'pending' ? 'operations.preparing' : 'workloads.running'),
            detail: row.detail,
            uncertain: row.outcome === 'unverified',
            domainProgress: row.status !== 'pending',
            cancelWhileQueued: row.status === 'pending',
            cancel: row.cancellable ? { label: msg('project.cancelOperation'), run: () => {
              void emitTo({ kind: 'WebviewWindow', label: managementWindow }, projectCancelEvent,
                { jobId: row.jobId }).catch(() => {});
            } } : undefined,
          }));
        }
        for (const id of rows.current.keys()) if (!latest.has(id)) revise(id, () => undefined);
        rows.current = latest;
        function notify(item: ProjectAttention) {
          if (delivered.current.has(item.identity)) return;
          delivered.current.add(item.identity);
          const success = item.outcome === 'success';
          if (!success) attention.current.set(item.identity, item);
          dispatch({ sound: success ? 'projectCompleted' : item.outcome === 'required' ? 'projectRequest' : 'projectFailed',
            popup: { id: notificationId(item.identity), source: 'project-management', completedAt: Date.now(), content: () => ({
            heading: t('project.title'), title: projectResultText(item.effect, item.project, item.outcome),
            context: item.guidance || item.cause || item.code || item.presentationCode,
            marker: success ? 'idle' : item.outcome === 'unverified' ? 'unknown'
              : ['required', 'partial'].includes(item.outcome) ? 'attention' : 'failed',
          }), async onClick({ report }) {
            try {
              await openNotice(item);
              return { outcome: 'completed' };
            } catch (error) {
              report({ operation: 'project-navigation', code: 'WORK_POPUP_PROJECT_NAVIGATION_FAILED', cause: tr(errorText(error)) });
              return { outcome: 'failed', reason: 'projectFailed' };
            }
          } } });
        }
        const waiting = new Set(payload.requests.map(item => item.identity));
        const requestFailures = new Set(payload.requestFailures.map(item => item.requestNoticeId));
        for (const item of attention.current.values()) {
          if (('requestNoticeId' in item && !requestFailures.has(item.requestNoticeId)) ||
              (item.outcome === 'required' && !waiting.has(item.identity))) {
            attention.current.delete(item.identity);
            dismissNotice(item.identity);
          }
        }
        for (const result of payload.results) {
          capture(result);
          if (result.outcome === 'success' || projectFailure(result.outcome)) {
            notify({ ...result, identity: projectResultKey(result) });
          }
        }
        for (const failure of payload.requestFailures) {
          capture(failure);
          notify({ ...failure, identity: failure.requestNoticeId });
        }
        payload.requests.forEach(notify);
        setStatus({ active: payload.active, attention: [...attention.current.values()] });
        if (payload.drained) {
          drain.current.seen = true;
          drain.current.resolve?.();
        }
      }, target);
    void subscription.catch(() => {});
    return () => {
      disposed = true;
      void subscription.then(stop => stop()).catch(() => {});
    };
  }, [capture, dismissNotice, openNotice, dispatch, revise]);
  const settle = useCallback(async (stopped: boolean | null | undefined) => {
    if (!projectManagementAvailable()) return;
    if (!drain.current.opened) return;
    const observed = drain.current.seen || await new Promise<boolean>(resolve => {
      const deadline = window.setTimeout(() => { drain.current.resolve = undefined; resolve(false); }, 2000);
      drain.current.resolve = () => { clearTimeout(deadline); drain.current.resolve = undefined; resolve(true); };
    });
    if (stopped === false || !observed) void log.record({ component: 'system', operation: 'project-management-shutdown',
      runner: '', target: '', expected: 'confirmed-outcome', actual: 'outcome-unknown',
      code: 'PROJECT_MANAGEMENT_SHUTDOWN_UNVERIFIED', nextAction: 'inspect-project-operation' });
    await log.settled();
  }, [log]);
  return { ...status, select, settle };
}

