import { flushSync } from 'react-dom';

export function sidebarInsertion(slots: { id: string; top: number }[], sourceIndex: number,
  pitch: number, end: number, index: number) {
  const anchor = index < sourceIndex ? index : index + 1;
  return {
    top: (slots[anchor]?.top ?? end) - (index >= sourceIndex ? pitch : 0),
    height: pitch,
    offset: (id: string) => {
      const peer = slots.findIndex(slot => slot.id === id);
      if (peer >= index && peer < sourceIndex) return pitch;
      return peer > sourceIndex && peer <= index ? -pitch : 0;
    },
  };
}

export const dropSettlement = 'runner-drop-settlement';

export function settleNavigationDrop(container: HTMLElement, peers: string, commit: () => void) {
  const rows = [...container.querySelectorAll<HTMLElement>(peers)];
  if (!rows.length) { commit(); return; }
  const style = getComputedStyle(rows[0]);
  const duration = parseFloat(style.transitionDuration) * 1000;
  const easing = style.transitionTimingFunction;
  if (!duration) { commit(); return; }
  const before = rows.map(row => row.getBoundingClientRect().top);

  // Commit the new order and clear the drag transforms in the same render.
  flushSync(commit);

  // A transition already in flight can still contribute its old transform after the reorder.
  for (const row of rows) {
    for (const animation of row.getAnimations()) {
      if (animation instanceof CSSTransition && animation.transitionProperty === 'transform') animation.cancel();
    }
  }

  // Resume from the visible peer positions, even if the drag transition was still running.
  const offsets = rows.map((row, index) => before[index] - row.getBoundingClientRect().top);
  rows.forEach((row, index) => {
    if (offsets[index] && row.isConnected) {
      row.animate([{ transform: `translateY(${offsets[index]}px)` }, { transform: 'none' }],
        { id: dropSettlement, duration, easing });
    }
  });
}

// Mouse motion below this distance in CSS pixels remains a normal tab press.
export const navigationDragThreshold = 6;
