import { useCallback, useEffect } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { writeText } from '@tauri-apps/plugin-clipboard-manager';
import type { DesktopNotification, DesktopNotificationQueue } from './desktopNotifications';
import type { WorkCompletion } from './HubWorkNotifications';
import { t } from './i18n';
import type { RunnerView } from './model';
import type { HubPreferences } from './preferences';
import type { RunnerSessions } from './RunnerSessions';
import { runModeLabel } from './runModeLabel';

const source = 'runner-work';

export function useWorkNotificationPopups({ show, dismiss }: DesktopNotificationQueue, runners: readonly RunnerView[],
  sessions: Pick<RunnerSessions, 'get'>, select: (id: string) => void,
  preferences: Pick<HubPreferences, 'desktopWorkCopyRevision' | 'desktopWorkActivateHub' | 'workCompletionUrlEnabled'>) {
  useEffect(() => {
    const open = new Set(runners.map(runner => runner.id));
    dismiss(notice => notice.source === source && notice.runner !== undefined && !open.has(notice.runner));
  }, [dismiss, runners]);

  return useCallback((work: WorkCompletion) => {
    const { tabId, workId, completedAt, tabName, runMode, project, revision } = work;
    const notice: DesktopNotification = {
      id: JSON.stringify(['work', tabId, workId]),
      source,
      runner: tabId,
      completedAt,
      content: () => ({
        marker: 'idle',
        heading: t(runMode === 'task-run' ? 'notificationSounds.taskPublished' : 'notificationSounds.workCompleted'),
        title: tabName,
        titleTooltip: tabName,
        context: [runModeLabel(runMode), project].filter(Boolean).join(' · '),
      }),
      async onClick({ report, isCurrent }) {
        const { desktopWorkCopyRevision, desktopWorkActivateHub } = preferences;
        const config = preferences.workCompletionUrlEnabled ? sessions.get(tabId)?.workCompletionUrl : undefined;
        const sendRevision = config?.url && config.trigger === 'send-revision' ? revision : undefined;
        let copied = false;
        if ((desktopWorkCopyRevision || sendRevision) && revision) {
          try { await writeText(revision); copied = true; }
          catch {
            report({ operation: 'copy-revision', code: 'WORK_POPUP_CLIPBOARD_FAILED', cause: 'Clipboard write rejected' });
          }
        }
        if (desktopWorkActivateHub && isCurrent()) {
          await invoke('activate_hub').catch(() => report({
            operation: 'activate-hub', code: 'WORK_POPUP_ACTIVATE_FAILED', cause: 'Could not restore Hub window',
          }));
          if (sessions.get(tabId)) select(tabId);
        }
        if (config?.url && (!sendRevision || copied)) {
          // The browser waits independently of the card's dismissal.
          void invoke('work_completion_url', { url: config.url, revision: sendRevision }).catch(failure => {
            if (failure && typeof failure.code === 'string' && typeof failure.cause === 'string') {
              report({ operation: 'completion-url', code: failure.code, cause: failure.cause });
            } else report({ operation: 'completion-url', code: 'WORK_POPUP_BROWSER_FAILED', cause: 'Browser action rejected' });
          });
        }
      },
    };
    show(notice);
  }, [preferences, select, sessions, show]);
}
