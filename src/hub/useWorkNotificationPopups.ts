import { useCallback, useEffect } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { writeText } from '@tauri-apps/plugin-clipboard-manager';
import type { DesktopNotification, DesktopNotificationQueue, PopupActionOutcome } from './desktopNotifications';
import type { RunnerNotice } from './HubWorkNotifications';
import { t } from './i18n';
import type { RunnerView } from './model';
import type { HubPreferences } from './preferences';
import type { RunnerSessions } from './RunnerSessions';
import { runModeLabel } from './runModeLabel';
import { browserDiagnostic, registrationDiagnostic, type BrowserActionOutcome } from './workCompletionUrl';

const source = 'runner-work';

export function useWorkNotificationPopups(dismiss: DesktopNotificationQueue['dismiss'], runners: readonly RunnerView[],
  sessions: Pick<RunnerSessions, 'get'>, select: (id: string) => void,
  preferences: Pick<HubPreferences, 'desktopWorkCopyRevision' | 'desktopWorkActivateHub' | 'workCompletionUrlEnabled'>) {
  useEffect(() => {
    const open = new Set(runners.map(runner => runner.id));
    dismiss(notice => notice.source === source && notice.runner !== undefined && !open.has(notice.runner));
  }, [dismiss, runners]);

  return useCallback((work: RunnerNotice): DesktopNotification => {
    const { tabId, eventId, tabName, runMode, project, revision, category } = work;
    const completion = category === 'workCompleted';
    const { preparation, operation } = work;
    let failedDestination: string | undefined;
    let pending: { url: string; baseline?: unknown } | undefined;
    const notice: DesktopNotification = {
      id: JSON.stringify(['work', tabId, eventId]),
      source,
      replacement: work.replacement,
      runner: tabId,
      completedAt: Date.now(),
      content: () => ({
        marker: completion ? 'idle' : 'attention',
        heading: operation ? t(completion ? 'notificationSounds.workCompleted' : 'notificationSounds.operationFailed')
          : preparation ? t('notificationSounds.taskPreparationFailed')
          : work.partial ? t('notificationSounds.workPartiallyCompleted')
          : completion && runMode === 'task-run' ? t('notificationSounds.taskPublished') : t(`notificationSounds.${category}`),
        title: tabName,
        titleTooltip: tabName,
        context: operation
          ? [t(operation.kind === 'finalize' ? 'notificationSounds.finalize' : 'notificationSounds.settle'),
            project, operation.failure_code].filter(Boolean).join(' · ')
          : preparation
          ? [t(preparation.resumable ? 'notificationSounds.resumeRequired' : 'notificationSounds.taskEnded'),
            preparation.code].filter(Boolean).join(' · ')
          : [work.requestContext?.(), runModeLabel(runMode), project].filter(Boolean).join(' · '),
      }),
      capture() {
        const { desktopWorkCopyRevision, desktopWorkActivateHub } = preferences;
        const config = completion && preferences.workCompletionUrlEnabled ? sessions.get(tabId)?.workCompletionUrl : undefined;
        const destination = config?.url;
        const sendRevision = destination && config.trigger === 'send-revision' ? revision : undefined;
        return async ({ report, isCurrent }) => {
          // Tab removal can precede the React effect that dismisses its cards.
          const currentTab = () => {
            const session = sessions.get(tabId);
            return session && (category !== 'userRequest' || !session.view.closing && session.control.observationFresh
              && session.control.snapshot.runnerSessionId === work.runnerSessionId && work.requestActive?.());
          };
          if (!currentTab()) return { outcome: 'completed', reason: 'inactive-tab' };
          let localResult: PopupActionOutcome = { outcome: 'completed' };
          let clipboardFailed = false;
          if (completion && (desktopWorkCopyRevision || sendRevision) && revision) {
            try { await writeText(revision); }
            catch {
              clipboardFailed = true;
              localResult = { outcome: 'failed', reason: 'clipboardFailed' };
              report({ operation: 'copy-revision', code: 'WORK_POPUP_CLIPBOARD_FAILED', cause: 'Clipboard write rejected' });
            }
          }
          const check = sendRevision ? pending : undefined;
          const url = (!sendRevision || !clipboardFailed) ? check?.url ?? destination : undefined;
          if (desktopWorkActivateHub && isCurrent()) {
            try {
              await invoke('activate_hub');
            } catch (failure) {
              if (!clipboardFailed) localResult = { outcome: 'failed', reason: 'activationFailed' };
              const cause = failure && typeof failure === 'object' && 'cause' in failure && typeof failure.cause === 'string'
                ? failure.cause : 'Could not activate the Hub window';
              report({ operation: 'activate-hub', code: 'WORK_POPUP_ACTIVATE_FAILED',
                cause: cause.startsWith('Hub window restoration failed (') ? 'Hub window restoration failed' : cause });
            }
            if (isCurrent() && currentTab()) select(tabId);
          }
          if (url && isCurrent()) {
            const action = sendRevision ? 'revision' : 'url';
            const retry = sendRevision && failedDestination === url;
            failedDestination = undefined;
            const rememberAcquisition = (diagnostic: unknown) => {
              const detail = diagnostic as { stage?: string; evidence?: { phase?: string } } | null;
              if (sendRevision && (detail?.stage === 'destination'
                || (detail?.stage === 'renderer' && detail.evidence?.phase === 'pre'))) {
                failedDestination = url;
              }
            };
            try {
              const result = await invoke<BrowserActionOutcome>('work_completion_url', {
                url, revision: sendRevision,
                ...(check ? { action: 'check_submission', baseline: check.baseline }
                  : retry ? { action: 'retry_acquisition' } : {}),
              });
              if (!sendRevision && result?.outcome === 'completed') return localResult;
              if (sendRevision && result?.outcome === 'message_registered' && !result.reason && !result.submission_uncertain) {
                report(registrationDiagnostic(result));
                return { outcome: 'completed' };
              }
              const diagnostic = browserDiagnostic(action, result, true);
              if (sendRevision && diagnostic.review && !pending) {
                pending = { url, baseline: result?.outcome === 'interrupted' ? result.baseline : undefined };
              }
              if (!diagnostic.review && !check) rememberAcquisition(result?.diagnostic);
              report(diagnostic);
              return { outcome: 'interrupted', reason: diagnostic.review ? 'checkConversation' : 'browserDeparted' };
            } catch (failure) {
              const diagnostic = browserDiagnostic(action, failure, false);
              report(diagnostic);
              let reason: 'browserFailed' | 'existingDraft' | 'checkConversation' = 'browserFailed';
              if (failure && typeof failure === 'object' && 'code' in failure && typeof failure.code === 'string'
                && 'cause' in failure && typeof failure.cause === 'string') {
                if (failure.code === 'WORK_POPUP_BROWSER_DRAFT') reason = 'existingDraft';
                if ('submission_uncertain' in failure && failure.submission_uncertain === true) reason = 'checkConversation';
                if (reason === 'browserFailed' && 'diagnostic' in failure) rememberAcquisition(failure.diagnostic);
              }
              if (sendRevision && (check || diagnostic.review || diagnostic.code === 'WORK_POPUP_BROWSER_FAILED')) {
                pending ??= { url };
                reason = 'checkConversation';
              }
              return { outcome: 'failed', reason };
            }
          }
          return localResult;
        };
      },
    };
    return notice;
  }, [preferences, select, sessions]);
}
