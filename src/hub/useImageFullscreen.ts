import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';

// Window transitions must stay ordered even when a new preview opens during cleanup.
let transitions = Promise.resolve();

export function useImageFullscreen(enabled: boolean) {
  const [active, setActive] = useState(false);
  const [failed, setFailed] = useState(false);
  const requested = useRef(false);
  const restore = useRef(false);

  function change(next: boolean) {
    requested.current = next;
    setActive(next);
    setFailed(false);
    transitions = transitions.then(async () => {
      if (next) {
        if (restore.current || !requested.current) return;
        if (isTauri()) {
          const win = getCurrentWindow();
          if (await win.isFullscreen()) return;
          await win.setFullscreen(true);
        } else {
          if (document.fullscreenElement) return;
          await document.documentElement.requestFullscreen();
        }
        restore.current = true;
      } else if (restore.current) {
        if (isTauri()) await getCurrentWindow().setFullscreen(false);
        else if (document.fullscreenElement) await document.exitFullscreen();
        restore.current = false;
      }
    }).catch(() => {
      requested.current = restore.current;
      setActive(restore.current);
      setFailed(true);
    });
  }

  useLayoutEffect(() => {
    if (!enabled) return;
    const sync = () => {
      if (!document.fullscreenElement && !isTauri() && requested.current) change(false);
    };
    document.addEventListener('fullscreenchange', sync);
    return () => {
      document.removeEventListener('fullscreenchange', sync);
      if (requested.current) change(false);
    };
  }, [enabled]);

  function handle(event: KeyboardEvent<HTMLDialogElement>) {
    if (!enabled || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;
    if (event.key !== 'F11' && !(event.key === 'Escape' && requested.current)) return false;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) change(!requested.current);
    return true;
  }
  return { active, failed, handle, toggle: () => change(!requested.current) };
}
