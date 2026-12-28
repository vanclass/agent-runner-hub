import { useCallback, useEffect, useRef, useState } from 'react';
import { emitTo, listen } from '@tauri-apps/api/event';
import { captureProjectResults } from './HubLogCapture';
import type { HubLog } from './HubLog';
import type { DispatchNotification } from './notificationDispatch';
import { managementWindow, projectManagementAvailable, projectOperationId, subscribeProjectManagement,
  type ManagementDestination, type ProjectUpdateSettlement } from './projectManagement';
import { effects, liveProjectUpdateResult, projectCancelEvent, projectFailure, projectResultKey, projectResultText,
  projectUpdateEvent, trackProjectUpdates, type ProjectAttention, type ProjectResult, type ProjectUpdate } from './projectManagementResults';
import type { DesktopNotificationQueue } from './desktopNotifications';
import { msg, t } from './i18n';
import type { ReviseHubOperation } from './HubOperations';

const notificationId = (identity: string) => JSON.stringify(['project', identity]);

export function useHubProjectManagement(log: HubLog, dispatch: DispatchNotification,
  dismiss: DesktopNotificationQueue['dismiss'],
  open: (destination: ManagementDestination) => Promise<void>, revise: ReviseHubOperation) {
  const [capture] = useState(() => captureProjectResults(log));
  const [status, setStatus] = useState<{ active: number; attention: ProjectAttention[] }>({ active: 0, attention: [] });
  const attention = useRef(new Map<string, ProjectAttention>());
  const delivered = useRef(new Set<string>());
  const [observeUpdate] = useState(trackProjectUpdates);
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
      : { page: 'operations', operationId: item.operationId, completedAt: item.completedAt });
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
    function notify(item: ProjectAttention) {
      if (delivered.current.has(item.identity)) return;
      delivered.current.add(item.identity);
      const update = observeUpdate(item);
      if (!update) return;
      if (update.superseded) attention.current.delete(update.superseded);
      const success = item.outcome === 'success';
      if (!success) attention.current.set(item.identity, item);
      dispatch({ sound: success ? 'projectCompleted' : item.outcome === 'required' ? 'projectRequest' : 'projectFailed',
        popup: { id: notificationId(item.identity), source: 'project-management', replacement: update.replacement,
          completedAt: update.completedAt ?? Date.now(), content: () => ({
        heading: t('project.title'), title: projectResultText(item.effect, item.project, item.outcome),
        context: item.guidance || item.cause || item.code || item.presentationCode,
        marker: success ? 'idle' : item.outcome === 'unverified' ? 'unknown'
          : ['required', 'partial'].includes(item.outcome) ? 'attention' : 'failed',
      }), capture: () => async ({ report }) => {
        try {
          await openNotice(item);
          return { outcome: 'completed' };
        } catch {
          report({ operation: 'project-navigation', code: 'WORK_POPUP_PROJECT_NAVIGATION_FAILED', cause: 'Project navigation failed' });
          return { outcome: 'failed', reason: 'projectFailed' };
        }
      } } });
    }
    function acceptResult(result: ProjectResult) {
      capture(result);
      if (result.outcome === 'success' || projectFailure(result.outcome)) {
        notify({ ...result, identity: projectResultKey(result) });
      }
    }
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
        const waiting = new Set(payload.requests.map(item => item.identity));
        const requestFailures = new Set(payload.requestFailures.map(item => item.requestNoticeId));
        for (const item of attention.current.values()) {
          if (('requestNoticeId' in item && !requestFailures.has(item.requestNoticeId)) ||
              (item.outcome === 'required' && !waiting.has(item.identity))) {
            attention.current.delete(item.identity);
            dismissNotice(item.identity);
          }
        }
        payload.results.forEach(acceptResult);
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
    const live = subscribeProjectManagement<ProjectUpdateSettlement>(notice => {
      if (disposed) return;
      if (notice.kind === 'update_watch_failure') {
        const detail = notice.detail;
        const actual = /^[A-Z0-9_]{1,128}$/.test(detail)
          || /^Runner management exited with status -?\d+$/.test(detail)
          || detail === 'Runner did not confirm the Project Update subscription' ? detail
          : /^Runner closed \(exit -?\d+\)$/.test(detail) ? detail.replace(/[()]/g, ' ').trim() : 'failed';
        void log.record({ component: 'project', operation: 'watch-project-updates', runner: '', target: '',
          expected: 'watching', actual,
          code: 'PROJECT_MANAGEMENT_UPDATE_WATCH_FAILED',
          nextAction: 'inspect-project-management-log' });
      } else if (notice.kind === 'event') {
        const result = liveProjectUpdateResult(notice.record);
        if (!result) return;
        acceptResult(result);
        if (result.outcome === 'success' || projectFailure(result.outcome)) {
          setStatus(current => ({ ...current, attention: [...attention.current.values()] }));
        }
      }
    });
    for (const pending of [subscription, live]) void pending.catch(() => {});
    return () => {
      disposed = true;
      for (const pending of [subscription, live]) void pending.then(stop => stop()).catch(() => {});
    };
  }, [capture, dismissNotice, openNotice, dispatch, revise, log, observeUpdate]);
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

