import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { timeLabel } from './timeline';

// 최소 표시 시간(초)을 늘리면 최대 확대가 줄고 줄이면 더 세밀하게 확대된다.
const minimumSpan = 5;

function bounded(total: number, start = 0, length = total) {
  const span = Math.min(total, Math.max(minimumSpan, length));
  const left = Math.max(0, Math.min(start, total - span));
  return { start: left, span, end: Math.min(total, left + span), total };
}

type WindowRange = ReturnType<typeof bounded>;

export function fractionAt(element: Element, x: number) {
  const { left, width } = element.getBoundingClientRect();
  return Math.max(0, Math.min(1, (x - left) / width));
}

export function useViewport(total: number, playhead: number) {
  const [range, setRange] = useState(() => bounded(total));
  if (range.total !== total) {
    setRange(range.span === range.total ? bounded(total) : bounded(total, range.start, range.span));
  }

  function zoom(factor: number, fraction?: number) {
    setRange(view => {
      const relative = (playhead - view.start) / view.span;
      const pivot = fraction ?? (relative >= 0 && relative <= 1 ? relative : .5);
      const anchor = fraction === undefined ? playhead : view.start + pivot * view.span;
      const span = bounded(total, 0, view.span * factor).span;
      return bounded(total, anchor - pivot * span, span);
    });
  }

  function pan(fraction: number) {
    setRange(view => bounded(total, view.start + fraction * view.span, view.span));
  }

  function fit() { setRange(bounded(total)); }

  function reveal(time: number) {
    setRange(view => time >= view.start && time <= view.end ? view
      : bounded(total, time - view.span / 2, view.span));
  }

  // Follow crossings, but allow browsing away from a moving or paused playhead.
  const previous = useRef(playhead);
  useLayoutEffect(() => {
    if (previous.current >= range.start && previous.current <= range.end) reveal(playhead);
    previous.current = playhead;
  }, [playhead]);

  function shortcut(event: KeyboardEvent) {
    if (event.ctrlKey || event.metaKey || event.altKey) return false;
    const zero = event.code === 'Digit0' || event.key === '0'
      || ((!event.code || event.code === 'Unidentified') && event.key === ')');
    if (event.shiftKey && zero) fit();
    else if (event.key === '+') zoom(.8);
    else if (event.key === '-' && !event.shiftKey) zoom(1.25);
    else return false;
    event.preventDefault();
    event.stopPropagation();
    return true;
  }

  return { ...range, zoom, pan, fit, reveal, shortcut,
    contains: (time: number) => time >= range.start && time <= range.end,
    percent: (time: number) => range.span ? (100 * (time - range.start) / range.span) + '%' : '0%',
    timeAt: (element: Element, x: number) => range.start + fractionAt(element, x) * range.span };
}

export type Viewport = ReturnType<typeof useViewport>;

export function useNavigation(view: Viewport, enabled: boolean, editing: () => boolean) {
  const surface = useRef<HTMLElement>(null);
  const drag = useRef<{ pointer: number; x: number; origin: number }>();
  const lastClick = useRef<{ x: number; y: number; time: number }>();
  useLayoutEffect(() => {
    const node = surface.current!;
    if (!enabled) {
      if (drag.current && node.hasPointerCapture(drag.current.pointer)) node.releasePointerCapture(drag.current.pointer);
      drag.current = lastClick.current = undefined;
      return;
    }
    function wheel(event: WheelEvent) {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const delta = event.deltaY || event.deltaX;
      if (!delta) return;
      event.preventDefault();
      event.stopPropagation();
      if (drag.current || editing()) return;
      const pixels = delta * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? node.clientWidth : 1);
      if (event.shiftKey) view.pan(pixels / node.clientWidth);
      else view.zoom(2 ** Math.max(-1, Math.min(1, pixels / 240)), fractionAt(node, event.clientX));
    }
    node.addEventListener('wheel', wheel, { passive: false });
    return () => node.removeEventListener('wheel', wheel);
  });

  return {
    ref: surface,
    onPointerDownCapture(event: React.PointerEvent<HTMLElement>) {
      if (event.button !== 1) return;
      event.preventDefault();
      event.stopPropagation();
      if (!enabled || editing() || !event.isPrimary) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { pointer: event.pointerId, x: event.clientX, origin: event.clientX };
    },
    onPointerMoveCapture(event: React.PointerEvent<HTMLElement>) {
      const current = drag.current;
      if (!current || current.pointer !== event.pointerId) return;
      view.pan((current.x - event.clientX) / event.currentTarget.clientWidth);
      current.x = event.clientX;
    },
    onPointerUpCapture(event: React.PointerEvent) {
      const current = drag.current;
      if (!current || current.pointer !== event.pointerId) return;
      drag.current = undefined;
      const { clientX: x, clientY: y, timeStamp: time } = event;
      const previous = lastClick.current;
      lastClick.current = undefined;
      if (Math.abs(current.origin - x) >= 5 || event.button !== 1) return;
      if (previous && time - previous.time < 500 && Math.hypot(previous.x - x, previous.y - y) < 5) view.fit();
      else lastClick.current = { x, y, time };
    },
    onLostPointerCapture(event: React.PointerEvent) {
      if (drag.current?.pointer === event.pointerId) drag.current = undefined;
    },
    onAuxClick(event: React.MouseEvent) {
      if (event.button === 1) event.preventDefault();
    },
  };
}

export function ruler(view: WindowRange, width: number) {
  if (!view.span || !width) return [];
  // 눈금 간격을 늘리면 표시 개수가 줄고 줄이면 더 촘촘해진다.
  const spacing = 92;
  const target = view.span * spacing / width;
  const step = [.001, .002, .005, .01, .02, .05, .1, .2, .5, 1, 2, 5, 10, 15, 30,
    60, 120, 300, 600, 900, 1800, 3600].find(value => value >= target)
    ?? Math.ceil(target / 3600) * 3600;
  const ticks = [];
  for (let i = Math.ceil(view.start / step); i * step <= view.end; i++) {
    const time = i * step;
    const x = width * (time - view.start) / view.span;
    const label = timeLabel(time).slice(0, step >= 1 ? -4 : step >= .1 ? -2 : step >= .01 ? -1 : undefined);
    const margin = label.length * 3.5 + 3;
    ticks.push({ time, label: x >= margin && x <= width - margin ? label : '' });
  }
  return ticks;
}
