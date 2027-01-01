import { useLayoutEffect } from 'react';

// 마지막 입력 후 대기 시간입니다. 늘리면 오래 표시되고 줄이면 빨리 숨습니다.
const idleMs = 2500;

export function useOverlay(active: boolean) {
  useLayoutEffect(() => {
    const dialog = document.querySelector<HTMLElement>('dialog.video-editor');
    if (!dialog || !active) return;
    let timeout: number;
    const held = new Set<number>();
    const controls = '.video-editor-tools, .video-bottom';
    const interactions = '[role="menu"], .video-settings-panel, .video-editor-shortcut-list, .video-editor-proposal, .video-info, .video-editor-range';
    function wake(event?: Event) {
      if (event instanceof PointerEvent) {
        if (event.type === 'pointerdown') held.add(event.pointerId);
        if (event.type === 'pointerup' || event.type === 'pointercancel') held.delete(event.pointerId);
      }
      if (event?.type === 'blur') held.clear();
      dialog!.classList.remove('video-idle');
      window.clearTimeout(timeout);
      timeout = window.setTimeout(() => {
        if (held.size || dialog!.querySelector(interactions) ||
          dialog!.querySelector(controls.split(', ').map(s => s + ':hover').join(','))) return;
        dialog!.classList.add('video-idle');
      }, idleMs);
    }
    const events = ['pointermove', 'pointerdown', 'pointerup', 'pointercancel', 'keydown', 'wheel', 'input', 'blur', 'focusin'];
    events.forEach(type => window.addEventListener(type, wake, true));
    const observer = new MutationObserver(records => {
      if (records.some(r => [...r.removedNodes].some(node => node instanceof Element && node.matches(interactions)))) wake();
    });
    observer.observe(dialog, { childList: true, subtree: true });
    wake();
    return () => {
      observer.disconnect();
      events.forEach(type => window.removeEventListener(type, wake, true));
      window.clearTimeout(timeout);
      dialog.classList.remove('video-idle');
    };
  }, [active]);
}
