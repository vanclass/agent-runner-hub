import { Channel, invoke, isTauri } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { initializeHubLanguage } from '../i18n';
import type { ProcessTab } from './snapshot';

import { defaultProcessView, validProcessView, type ProcessView } from '../preferences';

type Display = { language: 'en' | 'ko'; theme: string; settings: ProcessView; tabs: readonly ProcessTab[] };

export function useProcessWindow(language: Display['language'], theme: string, tabs: Display['tabs'],
  settings: ProcessView = defaultProcessView, save: (settings: ProcessView) => void) {
  // Runner views contain more than the two display fields and change on terminal activity.
  const projection = JSON.stringify({ language, theme, settings, tabs: tabs.map(({ id, name }) => ({ id, name })) });
  useEffect(() => {
    if (isTauri()) void invoke('hub_process_update', { display: JSON.parse(projection) }).catch(console.error);
  }, [projection]);
  return () => {
    const changes = new Channel<ProcessView>(value => {
      if (validProcessView(value)) save(value);
    });
    return invoke<void>('hub_process_open', { changes });
  };
}

export function useProcessDisplay(activity: React.RefObject<(active: boolean) => void>) {
  const [display, setDisplay] = useState<Display>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      const listener = new Channel<Display>(value => {
        if (!active) return;
        initializeHubLanguage(value.language);
        setDisplay(value);
      });
      const visibility = new Channel<boolean>(value => { if (active) activity.current?.(value); });
      void invoke('hub_process_subscribe', { listener, activity: visibility })
        .catch(() => { if (active) setFailed(true); });
    });
    return () => { active = false; };
  }, [activity]);
  const [selection, setSelection] = useState<ProcessView>();
  function change(settings: ProcessView) {
    setSelection(settings);
    void invoke('hub_process_settings', { settings }).catch(() => setFailed(true));
  }
  return { display, failed, change, settings: selection ?? display?.settings ?? defaultProcessView };
}

export function usePin() {
  const [pinned, setPinned] = useState<boolean>();
  const [pending, setPending] = useState(true);
  const [failed, setFailed] = useState(false);
  async function apply(value?: boolean) {
    setPending(true);
    try {
      const actual = await invoke<boolean>('hub_process_pin', { pinned: value });
      setPinned(actual);
      setFailed(value !== undefined && value !== actual);
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }
  useEffect(() => {
    let active = true;
    queueMicrotask(() => { if (active) void apply(); });
    return () => { active = false; };
  }, []);
  return { pinned, pending, failed, toggle: () => apply(!pinned) };
}
