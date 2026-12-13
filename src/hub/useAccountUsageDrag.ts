import { useLayoutEffect, useState, type PointerEvent } from 'react';
import { dropSettlement, navigationDragThreshold, settleNavigationDrop, sidebarInsertion } from './sidebarDrag';

type Press = {
  pointer: number;
  x: number;
  y: number;
  heading: HTMLElement;
  grabX: number;
  grabY: number;
  list: HTMLElement;
  provider?: string;
  source: number;
};
type Drag = {
  slots: { id: string; top: number; bottom: number; headingTop: number; headingBottom: number }[];
  pitch: number;
  label: string;
  width: number;
  left: number;
  top: number;
  index?: number;
};

function measure(press: Press) {
  const origin = press.list.getBoundingClientRect().top;
  const slots = [...press.list.children].map((row, index) => {
    for (const animation of row.getAnimations()) {
      if (animation.id === dropSettlement) animation.cancel();
    }
    const rect = row.getBoundingClientRect();
    const heading = row.firstElementChild!.getBoundingClientRect();
    return { id: String(index), top: rect.top - origin, bottom: rect.bottom - origin,
      headingTop: heading.top - origin, headingBottom: heading.bottom - origin };
  });
  const source = slots[press.source];
  const heading = press.heading.getBoundingClientRect();
  return { slots, pitch: source.bottom - source.top, label: press.heading.querySelector('.account-usage-name')?.textContent
    ?? press.heading.textContent ?? '', width: heading.width, left: heading.left, top: heading.top };
}

function destination(press: Press, drag: Drag, x: number, y: number) {
  const hit = document.elementFromPoint(x, y);
  if (!hit || !press.list.contains(hit)) return;
  // Use the original heading positions, independent of animated peer transforms.
  const local = y - press.list.getBoundingClientRect().top;
  let index = press.source;
  for (const [i, slot] of drag.slots.entries()) {
    if (i < press.source && local <= slot.headingBottom) return i;
    if (i > press.source && local >= slot.headingTop) index = i;
  }
  return index;
}

export function useAccountUsageDrag(signature: string, expanded: boolean,
  move: (provider: string | undefined, from: number, to: number) => void) {
  const [gesture, setGesture] = useState<{ press: Press; drag?: Drag }>();
  const press = gesture?.press;
  const drag = gesture?.drag;
  useLayoutEffect(() => {
    if (!press) return;
    const cancel = () => setGesture(undefined);
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        cancel();
      }
    };
    window.addEventListener('keydown', escape, true);
    window.addEventListener('blur', cancel);
    window.addEventListener('resize', cancel);
    return () => {
      window.removeEventListener('keydown', escape, true);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('resize', cancel);
      if (press.heading.hasPointerCapture(press.pointer)) press.heading.releasePointerCapture(press.pointer);
    };
  }, [press]);
  useLayoutEffect(() => setGesture(undefined), [signature, expanded]);

  function start(event: PointerEvent<HTMLElement>, provider?: string) {
    if (press || !event.isPrimary || event.button !== 0 || (event.target as Element).closest('button')) return;
    const heading = event.currentTarget;
    const rect = heading.getBoundingClientRect();
    const row = heading.parentElement!;
    const list = row.parentElement!;
    if (list.children.length < 2) return;
    event.preventDefault();
    heading.setPointerCapture(event.pointerId);
    setGesture({ press: { pointer: event.pointerId, x: event.clientX, y: event.clientY,
      heading, list, provider, grabX: event.clientX - rect.left, grabY: event.clientY - rect.top,
      source: [...list.children].indexOf(row) } });
  }
  function motion(event: PointerEvent) {
    if (!press || event.pointerId !== press.pointer) return;
    if (!(event.buttons & 1)) return cancel(event);
    const { clientX: x, clientY: y } = event;
    if (!drag && Math.hypot(x - press.x, y - press.y) < navigationDragThreshold) return;
    const current = drag ?? measure(press);
    setGesture({ press, drag: { ...current, left: x - press.grabX, top: y - press.grabY,
      index: destination(press, current, x, y) } });
  }
  function cancel(event: PointerEvent) {
    if (event.pointerId === press?.pointer) setGesture(undefined);
  }
  function release(event: PointerEvent) {
    if (!press || press.pointer !== event.pointerId) return;
    const index = drag?.index;
    if (!drag || index === undefined || index === press.source
      || destination(press, drag, event.clientX, event.clientY) !== index) return cancel(event);
    settleNavigationDrop(press.list, ':scope > :not([data-usage-origin])', () => {
      setGesture(undefined);
      move(press.provider, press.source, index);
    });
  }
  const slot = press && drag && drag.index !== undefined
    ? sidebarInsertion(drag.slots, press.source, drag.pitch, drag.slots.at(-1)!.bottom, drag.index) : undefined;
  function item(index: number, provider?: string) {
    if (!press || !drag || provider !== press.provider) return;
    const offset = slot?.offset(String(index));
    return { 'data-usage-origin': index === press.source || undefined,
      style: offset ? { transform: `translateY(${offset}px)` } : undefined };
  }
  return { start, item, drag, slot, provider: press?.provider,
    events: { onPointerMove: motion, onPointerUp: release, onPointerCancel: cancel, onLostPointerCapture: cancel } };
}
