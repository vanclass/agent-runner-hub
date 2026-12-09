import type { DomainMove } from './RunnerNavigation';

type DomainSlot = { id: string; section: HTMLElement; top: number };
type DomainGeometry = {
  slots: DomainSlot[];
  sourceIndex: number;
  pitch: number;
  bounds: DOMRect;
  grabX: number;
  grabY: number;
  end: number;
};
type DomainIntent =
  | { kind: 'move'; index: number; position: DomainMove }
  | { kind: 'merge'; destination: string };
export type DomainDrag = {
  x: number;
  y: number;
  geometry: DomainGeometry;
  intent?: DomainIntent;
};

export function measureDomains(container: HTMLElement, id: string, x: number, y: number): DomainGeometry {
  const origin = container.getBoundingClientRect().top - container.scrollTop;
  const slots = [...container.querySelectorAll<HTMLElement>(':scope > .runner-domain')].map(section => ({
    id: section.dataset.domain!,
    section,
    top: section.getBoundingClientRect().top - origin,
  }));
  const sourceIndex = slots.findIndex(slot => slot.id === id);
  const source = slots[sourceIndex].section;
  const bounds = source.getBoundingClientRect();
  const header = source.querySelector('.custom-domain-label')!.getBoundingClientRect();
  return {
    slots, sourceIndex, bounds, pitch: bounds.height,
    grabX: x - bounds.left, grabY: y - header.top,
    end: slots.at(-1)!.section.getBoundingClientRect().bottom - origin,
  };
}

export function domainInsertion(drag: DomainDrag | undefined) {
  if (drag?.intent?.kind !== 'move') return;
  const { slots, sourceIndex, pitch, end } = drag.geometry;
  const { index } = drag.intent;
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

export function hitDomain(container: HTMLElement, drag: DomainDrag, x: number, y: number): DomainIntent | undefined {
  const hit = document.elementFromPoint(x, y);
  if (!hit || !container.contains(hit)) return;
  const { slots, sourceIndex } = drag.geometry;
  const peers = slots.filter((_, index) => index !== sourceIndex);
  const header = hit.closest('.custom-domain-label');
  const section = hit.closest('.runner-domain');
  const target = peers.find(slot => slot.section === section);
  if (header && target) return { kind: 'merge', destination: target.id };

  const rect = container.getBoundingClientRect();
  const relativeY = y - rect.top + container.scrollTop;
  const insertion = domainInsertion(drag);
  if (insertion && relativeY >= insertion.top && relativeY < insertion.top + insertion.height) return drag.intent;

  const targetHeader = target?.section.querySelector('.custom-domain-label');
  const index = target && targetHeader && y < targetHeader.getBoundingClientRect().top
    ? peers.indexOf(target)
    : relativeY >= drag.geometry.end && hit === container ? peers.length : undefined;
  if (index === undefined) return;
  return {
    kind: 'move', index,
    position: index === 0 ? { edge: 'top' }
      : index === peers.length ? { edge: 'bottom' } : { below: peers[index - 1].id },
  };
}

export function releasedDomainIntent(container: HTMLElement, drag: DomainDrag, x: number, y: number) {
  const shown = drag.intent;
  if (!shown || (x === drag.x && y === drag.y)) return shown;

  // A release between pointer-move events must not commit a different, unseen intent.
  const hit = hitDomain(container, drag, x, y);
  if (shown.kind === 'move' && hit?.kind === 'move' && shown.index === hit.index) return shown;
  if (shown.kind === 'merge' && hit?.kind === 'merge' && shown.destination === hit.destination) return shown;
}
