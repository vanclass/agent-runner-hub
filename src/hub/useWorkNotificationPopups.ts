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
import type { BrowserActionOutcome } from './workCompletionUrl';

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
    const notice: DesktopNotification = {
      id: JSON.stringify(['work', tabId, eventId]),
      source,
      runner: tabId,
      completedAt: Date.now(),
      content: () => ({
        marker: completion ? 'idle' : 'attention',
        heading: completion && runMode === 'task-run' ? t('notificationSounds.taskPublished') : t(`notificationSounds.${category}`),
        title: tabName,
        titleTooltip: tabName,
        context: [runModeLabel(runMode), project].filter(Boolean).join(' · '),
      }),
      async onClick({ report, isCurrent, foreground }) {
        const { desktopWorkCopyRevision, desktopWorkActivateHub } = preferences;
        const config = completion && preferences.workCompletionUrlEnabled ? sessions.get(tabId)?.workCompletionUrl : undefined;
        const sendRevision = config?.url && config.trigger === 'send-revision' ? revision : undefined;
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
        const url = (!sendRevision || !clipboardFailed) ? config?.url : undefined;
        if (desktopWorkActivateHub && isCurrent()) {
          try {
            const activated = await invoke<string>('activate_hub', url && foreground !== undefined ? { foreground } : {});
            if (typeof activated === 'string') foreground = activated;
          } catch (failure) {
            if (url && failure && typeof failure === 'object' && 'departed' in failure && failure.departed === true) {
              return { outcome: 'interrupted', reason: 'browserDeparted' };
            }
            if (!clipboardFailed) localResult = { outcome: 'failed', reason: 'activationFailed' };
            const cause = failure && typeof failure === 'object' && 'cause' in failure && typeof failure.cause === 'string'
              ? failure.cause : 'Could not activate the Hub window';
            report({ operation: 'activate-hub', code: 'WORK_POPUP_ACTIVATE_FAILED', cause });
          }
          if (isCurrent() && sessions.get(tabId)) select(tabId);
        }
        if (url && isCurrent()) {
          try {
            const result = await invoke<BrowserActionOutcome>('work_completion_url', {
              url, revision: sendRevision, ...(foreground === undefined ? {} : { foreground }),
            });
            if (result.outcome === 'completed') return sendRevision ? result : localResult;
            return { outcome: 'interrupted',
              reason: result.reason === 'check_conversation' ? 'checkConversation' : 'browserDeparted' };
          } catch (failure) {
            let reason: 'browserFailed' | 'existingDraft' | 'checkConversation' = 'browserFailed';
            if (failure && typeof failure === 'object' && 'code' in failure && typeof failure.code === 'string'
              && 'cause' in failure && typeof failure.cause === 'string') {
              report({ operation: 'completion-url', code: failure.code, cause: failure.cause });
              if (failure.code === 'WORK_POPUP_BROWSER_DRAFT') reason = 'existingDraft';
              if ('submission_uncertain' in failure && failure.submission_uncertain === true) reason = 'checkConversation';
            } else report({ operation: 'completion-url', code: 'WORK_POPUP_BROWSER_FAILED', cause: 'Browser action rejected' });
            return { outcome: 'failed', reason };
          }
        }
        return localResult;
      },
    };
    return notice;
  }, [preferences, select, sessions]);
}
