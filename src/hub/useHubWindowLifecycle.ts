import { useEffect, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { errorText, type HubText } from './i18n';
import type { HubCloseBehavior, HubLanguage } from './preferences';
import type { RunnerSessions } from './RunnerSessions';
import { useHubExitConfirmation } from './useHubExitConfirmation';

export function useHubWindowLifecycle(sessions: Pick<RunnerSessions, 'intentionalShutdown' | 'getRemovalTargets'>,
  settleManagement: () => Promise<void>, language: HubLanguage, closeBehavior: HubCloseBehavior) {
  const [issue, setIssue] = useState<HubText>();
  const [trayReady, setTrayReady] = useState(false);
  const trayAvailable = isTauri() && navigator.userAgent.includes('Windows');
  const { confirmExit, dialog } = useHubExitConfirmation(sessions.getRemovalTargets);
  useEffect(() => {
    const lifetime = new AbortController();
    let removed = false;
    let shuttingDown = false;
    let exiting = false;
    const stops: UnlistenFn[] = [];
    const report = (error: unknown) => { if (!removed) setIssue(errorText(error)); };
    const shutdown = () => {
      if (shuttingDown) return;
      shuttingDown = true;
      return sessions.intentionalShutdown();
    };
    const exit = async () => {
      if (removed || shuttingDown || exiting) return;
      exiting = true;
      let resumePreparation: (() => void) | undefined;
      try {
        if (!await confirmExit(lifetime.signal) || removed) return;
        await settleManagement();
        resumePreparation = shutdown();
        await getCurrentWindow().destroy();
      } catch (error) {
        resumePreparation?.();
        shuttingDown = false;
        report(error);
      } finally {
        exiting = false;
      }
    };
    const keep = (stop: UnlistenFn) => {
      if (removed) stop(); else stops.push(stop);
      return !removed;
    };
    async function bind() {
      if (!isTauri()) return;
      if (!trayAvailable) {
        keep(await getCurrentWindow().onCloseRequested(() => { shutdown(); }));
        return;
      }
      if (!keep(await listen<string>('hub-tray-error', event => report(event.payload)))) return;
      if (!keep(await listen('hub-exit-requested', exit))) return;
      setTrayReady(true);
    }
    window.addEventListener('beforeunload', shutdown);
    void bind().catch(report);
    return () => {
      removed = true;
      lifetime.abort();
      for (const stop of stops) stop();
      window.removeEventListener('beforeunload', shutdown);
    };
  }, [sessions, settleManagement, confirmExit, trayAvailable]);
  useEffect(() => {
    if (!trayReady) return;
    let current = true;
    void invoke('configure_hub_tray', { language, closeBehavior }).then(
      () => { if (current) setIssue(undefined); },
      error => { if (current) setIssue(errorText(error)); },
    );
    return () => { current = false; };
  }, [trayReady, language, closeBehavior]);
  return { issue, dialog, trayAvailable };
}
