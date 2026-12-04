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
  preferences: Pick<HubPreferences, 'desktopWorkCopyRevision' | 'desktopWorkActivateHub'>) {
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
        if (desktopWorkCopyRevision && revision) {
          await writeText(revision).catch(() => report({
            operation: 'copy-revision', code: 'WORK_POPUP_CLIPBOARD_FAILED', cause: 'Clipboard write rejected',
          }));
        }
        if (desktopWorkActivateHub && isCurrent()) {
          await invoke('activate_hub').catch(() => report({
            operation: 'activate-hub', code: 'WORK_POPUP_ACTIVATE_FAILED', cause: 'Could not restore Hub window',
          }));
          if (sessions.get(tabId)) select(tabId);
        }
      },
    };
    show(notice);
  }, [preferences, select, sessions, show]);
}
