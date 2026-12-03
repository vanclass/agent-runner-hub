import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { captureProjectResults } from './HubLogCapture';
import type { HubLog } from './HubLog';
import type { HubWorkNotifications } from './HubWorkNotifications';
import { projectManagementAvailable, type ManagementDestination } from './projectManagement';
import { projectFailure, projectResultKey, projectUpdateEvent, type ProjectAttention, type ProjectUpdate } from './projectManagementResults';
import { toastClicked, type ProjectToast } from './desktopWorkToasts';

export function useHubProjectManagement(log: HubLog, sound: HubWorkNotifications,
  show: (toast: ProjectToast) => void, dismiss: (identity: string) => void,
  open: (destination: ManagementDestination) => Promise<void>) {
  const [capture] = useState(() => captureProjectResults(log));
  const [status, setStatus] = useState<{ active: number; attention: ProjectAttention[] }>({ active: 0, attention: [] });
  const attention = useRef(new Map<string, ProjectAttention>());
  const delivered = useRef(new Set<string>());
  const drain = useRef<{ seen: boolean; resolve?: () => void }>({ seen: false });
  const navigation = useRef({ open, dismiss });
  navigation.current = { open, dismiss };

  async function select(identity: string) {
    const item = attention.current.get(identity);
    if (!item) return;
    await navigation.current.open('requestNoticeId' in item
      ? { page: 'diagnostic', requestNoticeId: item.requestNoticeId }
      : { page: 'operations', operationId: item.operationId });
    attention.current.delete(identity);
    navigation.current.dismiss(identity);
    setStatus(current => ({ ...current, attention: [...attention.current.values()] }));
  }

  useEffect(() => {
    if (!projectManagementAvailable()) return;
    let disposed = false;
    const target = { target: { kind: 'WebviewWindow', label: 'main' } } as const;
    const subscriptions = [
      listen<ProjectUpdate>(projectUpdateEvent, ({ payload }) => {
        if (disposed) return;
        function notify(item: ProjectAttention) {
          if (delivered.current.has(item.identity)) return;
          delivered.current.add(item.identity);
          attention.current.set(item.identity, item);
          sound.notify(item.outcome === 'required' ? 'userRequest' : 'workInterrupted');
          show({ projectNotice: item.identity, detail: item, completedAt: Date.now() });
        }
        const waiting = new Set(payload.requests.map(item => item.identity));
        const requestFailures = new Set(payload.requestFailures.map(item => item.requestNoticeId));
        for (const item of attention.current.values()) {
          if (('requestNoticeId' in item && !requestFailures.has(item.requestNoticeId)) ||
              (item.outcome === 'required' && !waiting.has(item.identity))) {
            attention.current.delete(item.identity);
            navigation.current.dismiss(item.identity);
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
      }, target),
      listen<Partial<Pick<ProjectToast, 'projectNotice'>>>(toastClicked, ({ payload }) => {
        if (!disposed && payload.projectNotice) void select(payload.projectNotice).catch(() => {});
      }, target),
    ];
    void Promise.all(subscriptions).catch(() => {});
    return () => {
      disposed = true;
      subscriptions.forEach(subscription => { void subscription.then(stop => stop()).catch(() => {}); });
    };
  }, [capture, show, sound]);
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

