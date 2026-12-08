import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { captureProjectResults } from './HubLogCapture';
import type { HubLog } from './HubLog';
import type { DispatchNotification } from './notificationDispatch';
import { projectManagementAvailable, type ManagementDestination } from './projectManagement';
import { projectFailure, projectResultKey, projectResultText, projectUpdateEvent, type ProjectAttention, type ProjectUpdate } from './projectManagementResults';
import type { DesktopNotificationQueue } from './desktopNotifications';
import { errorText, t, tr } from './i18n';

const notificationId = (identity: string) => JSON.stringify(['project', identity]);

export function useHubProjectManagement(log: HubLog, dispatch: DispatchNotification,
  dismiss: DesktopNotificationQueue['dismiss'],
  open: (destination: ManagementDestination) => Promise<void>) {
  const [capture] = useState(() => captureProjectResults(log));
  const [status, setStatus] = useState<{ active: number; attention: ProjectAttention[] }>({ active: 0, attention: [] });
  const attention = useRef(new Map<string, ProjectAttention>());
  const delivered = useRef(new Set<string>());
  const drain = useRef<{ seen: boolean; resolve?: () => void }>({ seen: false });
  const navigation = useRef(open);
  navigation.current = open;
  const dismissNotice = useCallback((identity: string) => {
    dismiss(item => item.id === notificationId(identity));
  }, [dismiss]);

  const select = useCallback(async (identity: string) => {
    const item = attention.current.get(identity);
    if (!item) return;
    await navigation.current('requestNoticeId' in item
      ? { page: 'diagnostic', requestNoticeId: item.requestNoticeId }
      : { page: 'operations', operationId: item.operationId });
    attention.current.delete(identity);
    dismissNotice(identity);
    setStatus(current => ({ ...current, attention: [...attention.current.values()] }));
  }, [dismissNotice]);

  useEffect(() => {
    if (!projectManagementAvailable()) return;
    let disposed = false;
    const target = { target: { kind: 'WebviewWindow', label: 'main' } } as const;
    const subscription = listen<ProjectUpdate>(projectUpdateEvent, ({ payload }) => {
        if (disposed) return;
        function notify(item: ProjectAttention) {
          if (delivered.current.has(item.identity)) return;
          delivered.current.add(item.identity);
          attention.current.set(item.identity, item);
          dispatch({ sound: item.outcome === 'required' ? 'projectRequest' : 'projectFailed',
            popup: { id: notificationId(item.identity), source: 'project-management', completedAt: Date.now(), content: () => ({
            heading: t('project.title'), title: projectResultText(item.effect, item.project, item.outcome),
            marker: item.outcome === 'unverified' ? 'unknown'
              : ['required', 'partial'].includes(item.outcome) ? 'attention' : 'failed',
          }), async onClick({ report }) {
            try {
              await select(item.identity);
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
          if (projectFailure(result.outcome)) notify({ ...result, identity: projectResultKey(result) });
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
  }, [capture, dismissNotice, select, dispatch]);
  const settle = useCallback(async () => {
    if (!projectManagementAvailable()) return;
    const stopped = await invoke<boolean | null>('project_management_settle');
    if (stopped === null) return;
    const observed = drain.current.seen || await new Promise<boolean>(resolve => {
      const deadline = window.setTimeout(() => { drain.current.resolve = undefined; resolve(false); }, 2000);
      drain.current.resolve = () => { clearTimeout(deadline); drain.current.resolve = undefined; resolve(true); };
    });
    if (!stopped || !observed) void log.record({ component: 'system', operation: 'project-management-shutdown',
      runner: '', target: '', expected: 'confirmed-outcome', actual: 'outcome-unknown',
      code: 'PROJECT_MANAGEMENT_SHUTDOWN_UNVERIFIED', nextAction: 'inspect-project-operation' });
    await log.settled();
  }, [log]);
  return { ...status, select, settle };
}

