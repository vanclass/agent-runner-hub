import { useLayoutEffect, useRef, type PointerEvent } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { currentMonitor, getCurrentWindow, PhysicalSize } from '@tauri-apps/api/window';

// 최대 너비를 늘리면 긴 이름이 더 보이고 줄이면 작업 영역을 더 넓게 유지한다.
const maximumWidth = 480;

async function windowBudget() {
  if (!isTauri()) return;
  const win = getCurrentWindow();
  const [maximized, fullscreen] = await Promise.all([win.isMaximized(), win.isFullscreen()]);
  if (maximized || fullscreen) return;
  const [monitor, position, outer, inner, scale] = await Promise.all([
    currentMonitor(), win.outerPosition(), win.outerSize(), win.innerSize(), win.scaleFactor(),
  ]);
  if (!monitor) return;
  const { position: origin, size } = monitor.workArea;
  const room = Math.max(0, origin.x + size.width - position.x - outer.width);
  let last = inner.width;
  return {
    room: room / scale,
    async resize(delta: number) {
      const width = inner.width + Math.min(room, Math.round(delta * scale));
      if (width === last) return;
      await win.setSize(new PhysicalSize(width, inner.height));
      last = width;
    },
  };
}

function showWidth(sidebar: HTMLElement, value?: number) {
  if (value === undefined) sidebar.style.removeProperty('--sidebar-width');
  else sidebar.style.setProperty('--sidebar-width', value + 'px');
}

function startResize(handle: HTMLElement, startX: number, commit: (width?: number) => void) {
  const sidebar = handle.previousElementSibling as HTMLElement;
  const startWidth = sidebar.offsetWidth;
  const viewport = handle.parentElement!.clientWidth;
  const css = getComputedStyle(sidebar);
  const min = parseFloat(css.getPropertyValue('--sidebar-min'));
  const workspace = parseFloat(css.getPropertyValue('--workspace-min'));
  const fallback = parseFloat(css.getPropertyValue('--sidebar-default'));
  let native: Awaited<ReturnType<typeof windowBudget>>;
  let target = startWidth;
  let pending = false;
  let settlement: 'save' | 'reset' | undefined;
  let disposed = false;

  // Sample the window once. A moving right edge must never become the next drag origin.
  const ready = windowBudget().then(value => { native = value; }, () => { native = undefined; });
  async function flush() {
    await ready;
    if (disposed) return;
    const requested = target;
    const limit = Math.min(maximumWidth, viewport + (native?.room ?? 0) - workspace);
    const width = Math.max(min, Math.min(requested, Math.floor(limit)));
    showWidth(sidebar, width);
    try {
      await native?.resize(width - startWidth);
    } catch {
      // CSS still constrains the sidebar if the platform refuses the resize.
      native = undefined;
    }
    if (disposed) return;
    pending = false;
    if (target !== requested) schedule();
    else if (settlement) {
      const selected = settlement === 'reset' ? undefined : native ? width : sidebar.offsetWidth;
      showWidth(sidebar, selected);
      commit(selected);
    }
  }

  function schedule() {
    if (pending) return;
    pending = true;
    requestAnimationFrame(flush);
  }
  return {
    move(x: number) {
      target = Math.round(startWidth + x - startX);
      schedule();
    },
    finish(restore = false) {
      settlement = restore ? 'reset' : 'save';
      if (restore) target = fallback;
      schedule();
    },
    dispose() { disposed = true; },
  };
}

type Props = { width?: number; onChange: (width?: number) => void };

export function SidebarDivider({ width, onChange }: Props) {
  const divider = useRef<HTMLDivElement>(null);
  const drag = useRef<ReturnType<typeof startResize> | null>(null);
  const origin = useRef<number | null>(null);
  useLayoutEffect(() => {
    showWidth(divider.current!.previousElementSibling as HTMLElement, width);
    return () => drag.current?.dispose();
  }, [width]);

  function move(event: PointerEvent<HTMLDivElement>) {
    if (origin.current === null || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    if (!drag.current && event.clientX !== origin.current) {
      drag.current = startResize(event.currentTarget, origin.current, onChange);
      event.currentTarget.dataset.dragging = '';
    }
    drag.current?.move(event.clientX);
  }

  function end(event: PointerEvent<HTMLDivElement>) {
    if (origin.current === null || !event.isPrimary) return;
    origin.current = null;
    delete event.currentTarget.dataset.dragging;
    drag.current?.finish();
  }

  return <div ref={divider} className="sidebar-divider" role="separator" aria-orientation="vertical"
    onPointerDown={event => {
      if (!event.isPrimary || event.button !== 0) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current?.dispose();
      drag.current = null;
      origin.current = event.clientX;
    }}
    onPointerMove={move} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
    onDoubleClick={event => {
      drag.current?.dispose();
      drag.current = startResize(event.currentTarget, event.clientX, onChange);
      drag.current.finish(true);
    }} />;
}
