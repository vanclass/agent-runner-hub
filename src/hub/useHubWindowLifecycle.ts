import { useEffect, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { errorText, i18n, type HubText } from './i18n';
import type { RunnerSessions } from './RunnerSessions';

export function useHubWindowLifecycle(sessions: Pick<RunnerSessions, 'intentionalShutdown'>,
  settleProject: () => Promise<void>) {
  const [issue, setIssue] = useState<HubText>();
  useEffect(() => {
    let removed = false;
    let shuttingDown = false;
    let settling = false;
    const stops: UnlistenFn[] = [];
    const report = (error: unknown) => { if (!removed) setIssue(errorText(error)); };
    const shutdown = () => {
      if (shuttingDown) return;
      sessions.intentionalShutdown();
      shuttingDown = true;
    };
    const exit = async () => {
      if (shuttingDown || settling) return;
      settling = true;
      try {
        await settleProject();
        shutdown();
        await getCurrentWindow().destroy();
      } catch (error) {
        shuttingDown = false;
        report(error);
      } finally {
        settling = false;
      }
    };
    const keep = (stop: UnlistenFn) => {
      if (removed) stop(); else stops.push(stop);
      return !removed;
    };
    const setTrayLanguage = (language: string) => {
      void invoke('configure_hub_tray', { language }).then(() => {
        if (!removed) setIssue(undefined);
      }, report);
    };
    async function bind() {
      if (!isTauri()) return;
      if (!navigator.userAgent.includes('Windows')) {
        keep(await getCurrentWindow().onCloseRequested(shutdown));
        return;
      }
      if (!keep(await listen<string>('hub-tray-error', event => report(event.payload)))) return;
      if (!keep(await listen('hub-exit-requested', exit))) return;
      i18n.on('languageChanged', setTrayLanguage);
      stops.push(() => i18n.off('languageChanged', setTrayLanguage));
      setTrayLanguage(i18n.language);
    }
    window.addEventListener('beforeunload', shutdown);
    void bind().catch(report);
    return () => {
      removed = true;
      for (const stop of stops) stop();
      window.removeEventListener('beforeunload', shutdown);
    };
  }, [sessions, settleProject]);
  return issue;
}
