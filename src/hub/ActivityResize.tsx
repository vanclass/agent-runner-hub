import { useLayoutEffect, useRef } from 'react';
import { t } from './i18n';
import type { ActivityStore } from './runnerStructuredActivity';

// The store follows the Runner tab even across replacement snapshots.
type Session = Pick<ActivityStore, 'getSnapshot'>;
const preferences = new WeakMap<Session, number>();

export function ActivityResize({ session }: { session: Session }) {
  const handle = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const grip = handle.current!;
    const panel = grip.parentElement!;
    const area = panel.parentElement!;
    const header = panel.querySelector<HTMLElement>(':scope > .execution-row')!;
    const terminal = area.querySelector<HTMLElement>('.runner-terminal')!;
    const viewport = terminal.querySelector<HTMLElement>('.runner-log-viewport')!;
    const actions = viewport.querySelector<HTMLElement>('.runner-log-actions')!;
    const context = area.querySelector<HTMLElement>('.workspace-context')!;
    let min = 0, max = 0, current = 0;
    let drag: { id: number; origin: number; y: number; offset: number } | undefined;
    let frame = 0;

    const clamp = (height: number) => Math.max(min, Math.min(max, height));
    function measure() {
      const box = panel.getBoundingClientRect();
      const style = getComputedStyle(panel);
      const border = parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth);
      min = Math.ceil(header.getBoundingClientRect().height + border);
      // The viewport starts after all notices and recovery actions. Controls are absolute.
      const top = viewport.getBoundingClientRect().top;
      const bookmark = viewport.querySelector('.work-url-bookmark');
      const line = viewport.querySelector('.xterm-rows > div');
      const actionHeight = actions.getBoundingClientRect().height;
      const footer = actionHeight ? actionHeight + parseFloat(getComputedStyle(actions).bottom) : 0;
      const search = viewport.querySelector<HTMLElement>('.runner-log-search');
      const controls = search?.querySelector<HTMLElement>('.log-search-controls');
      const searchHeight = search && controls
        ? search.offsetTop + controls.offsetTop + controls.offsetHeight + parseFloat(getComputedStyle(search).paddingBottom)
        : 0;
      const rail = viewport.querySelector('.report-rail');
      // In compact mode the rail leaves one square beside the bookmark.
      const reportHeight = rail ? rail.getBoundingClientRect().width + parseFloat(getComputedStyle(rail).rowGap) : 0;
      const reserve = Math.max(
        reportHeight + footer,
        line?.getBoundingClientRect().height ?? 0,
        bookmark ? bookmark.getBoundingClientRect().bottom - top : 0,
        searchHeight + footer,
      );
      const terminalStyle = getComputedStyle(terminal);
      const below = parseFloat(getComputedStyle(terminal.parentElement!).paddingBottom) + context.getBoundingClientRect().height;
      // With pagination the terminal extends into output padding by a matching negative margin.
      max = Math.max(min, Math.floor(box.bottom - top - below - reserve
        - parseFloat(terminalStyle.paddingBottom) - parseFloat(terminalStyle.marginBottom)));
      current = box.height;
      panel.style.setProperty('--activity-min', min + 'px');
      panel.style.setProperty('--activity-max', max + 'px');
      grip.setAttribute('aria-valuemin', String(min));
      grip.setAttribute('aria-valuemax', String(max));
      grip.setAttribute('aria-valuenow', String(clamp(Math.round(current))));
      if (drag) preview();
    }

    function commit(height?: number) {
      if (height === undefined) {
        preferences.delete(session);
        panel.style.removeProperty('--requested-height');
      } else {
        preferences.set(session, height);
        panel.style.setProperty('--requested-height', height + 'px');
      }
    }
    function preview() {
      if (!drag) return;
      const height = clamp(Math.round(drag.origin - drag.y));
      const offset = current - height;
      if (offset === drag.offset) return;
      drag.offset = offset;
      grip.style.setProperty('--preview', offset + 'px');
    }
    function down(event: PointerEvent) {
      if (drag || !event.isPrimary || event.button !== 0) return;
      event.preventDefault();
      grip.setPointerCapture(event.pointerId);
      grip.toggleAttribute('data-dragging', true);
      drag = { id: event.pointerId, origin: current + event.clientY, y: event.clientY, offset: 0 };
    }
    function move(event: PointerEvent) {
      if (!drag || event.pointerId !== drag.id) return;
      drag.y = event.clientY;
      if (!frame) frame = requestAnimationFrame(() => {
        frame = 0;
        preview();
      });
    }
    function cancel() {
      if (!drag) return;
      const { id } = drag;
      drag = undefined;
      cancelAnimationFrame(frame);
      frame = 0;
      grip.toggleAttribute('data-dragging', false);
      grip.style.removeProperty('--preview');
      if (grip.hasPointerCapture(id)) grip.releasePointerCapture(id);
    }
    function end(event: PointerEvent) {
      if (!drag || event.pointerId !== drag.id) return;
      const height = clamp(Math.round(drag.origin - event.clientY));
      if (event.type === 'pointerup' && height !== Math.round(current)) commit(height);
      cancel();
    }
    function reset() { cancel(); commit(); }
    function key(event: KeyboardEvent) {
      if (event.key === 'Escape') return cancel();
      if (drag) return;
      switch (event.key) {
        case 'ArrowUp': commit(clamp(current + min)); break;
        case 'ArrowDown': commit(clamp(current - min)); break;
        case 'Home': commit(min); break;
        case 'End': commit(max); break;
        case 'Enter': reset(); break;
        default: return;
      }
      event.preventDefault();
      event.stopPropagation();
    }

    commit(preferences.get(session));
    measure();
    const resize = new ResizeObserver(measure);
    // Observe changing chrome only, never mutations in the terminal or retained log.
    function observeChrome() {
      resize.disconnect();
      for (const element of [area, context, header, panel, viewport, actions, ...terminal.children,
        viewport.querySelector('.log-search-controls')]) {
        if (element) resize.observe(element);
      }
    }
    observeChrome();
    const changes = new MutationObserver(observeChrome);
    changes.observe(terminal, { childList: true });
    changes.observe(viewport, { childList: true });
    const controller = new AbortController();
    const options = { signal: controller.signal };
    grip.addEventListener('pointerdown', down, options);
    grip.addEventListener('pointermove', move, options);
    grip.addEventListener('pointerup', end, options);
    grip.addEventListener('pointercancel', end, options);
    grip.addEventListener('lostpointercapture', end, options);
    grip.addEventListener('dblclick', reset, options);
    grip.addEventListener('keydown', key, options);
    window.addEventListener('blur', cancel, options);
    return () => {
      cancel();
      resize.disconnect();
      changes.disconnect();
      panel.style.removeProperty('--requested-height');
      panel.style.removeProperty('--activity-min');
      panel.style.removeProperty('--activity-max');
      controller.abort();
    };
  }, [session]);
  const label = t('executionActivity.resize');
  return <div ref={handle} className="execution-resize" role="separator" tabIndex={0}
    aria-orientation="horizontal" aria-label={label} title={label} />;
}
