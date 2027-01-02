import { useRef, useState, type PointerEvent } from 'react';
import { geometry, orientedSize, rectangle, type Frame, type Point, type Region } from './imageGeometry';
import { t } from './i18n';

type Pointer = PointerEvent<HTMLDivElement>;
type Selection = { region: Region; hidden: boolean };
type Gesture = {
  id: number; start: Point; previous?: Selection;
} & ({ kind: 'pan'; last: Point; moved: boolean } | { kind: 'draw' } |
  { kind: 'move' | 'resize'; original: Region; horizontal: number; vertical: number });

const clamp = (value: number, max: number) => Math.max(0, Math.min(max, Math.round(value)));
const end = (r: Region) => ({ x: r.x + r.width, y: r.y + r.height });

function edge(distance: number, length: number, radius: number) {
  // Keep the middle half movable even when the handles overlap.
  const inside = distance > 0 && distance < length;
  const reach = inside ? Math.min(radius, length / 4) : radius;
  if (Math.min(Math.abs(distance), Math.abs(distance - length)) > reach) return 0;
  return distance < length / 2 ? -1 : 1;
}

function hit(point: Point, r: Region, radius: number) {
  const x = point.x - r.x, y = point.y - r.y;
  if (x < -radius || y < -radius || x > r.width + radius || y > r.height + radius) return;
  const horizontal = edge(x, r.width, radius), vertical = edge(y, r.height, radius);
  return { horizontal, vertical, original: r,
    kind: horizontal || vertical ? 'resize' as const : 'move' as const };
}

function update(drag: Exclude<Gesture, { kind: 'pan' }>, point: Point, image: Frame['image']) {
  const dx = Math.round(point.x - drag.start.x), dy = Math.round(point.y - drag.start.y);
  if (drag.kind === 'draw') {
    const snap = (p: Point) => ({ x: clamp(p.x, image.width), y: clamp(p.y, image.height) });
    return rectangle(snap(drag.start), snap(point));
  }
  const { original, horizontal, vertical } = drag;
  const { x, y, width, height } = original;
  if (drag.kind === 'move') return { width, height,
    x: clamp(x + dx, image.width - width), y: clamp(y + dy, image.height - height) };
  return rectangle({
    x: horizontal < 0 ? clamp(x + dx, image.width) : x,
    y: vertical < 0 ? clamp(y + dy, image.height) : y,
  }, {
    x: horizontal > 0 ? clamp(x + width + dx, image.width) : x + width,
    y: vertical > 0 ? clamp(y + height + dy, image.height) : y + height,
  });
}

export function useImageSelection(frame: Frame | undefined, transform: ReturnType<typeof geometry> | undefined,
  turns: number, pan: (dx: number, dy: number) => void) {
  const [selection, setSelection] = useState<Selection>();
  const [armed, arm] = useState(false);
  const [hover, setHover] = useState<Point>();
  const gesture = useRef<Gesture>();
  const region = selection?.region;
  const screen = region && transform && rectangle(transform.imageToViewport(region), transform.imageToViewport(end(region)));
  // 핸들 크기를 키우면 잡기 쉽고 줄이면 이미지가 더 많이 보인다.
  const handle = 6;
  const radius = handle / 2;
  // 접근 거리를 늘리면 핸들이 더 멀리서 나타나고 줄이면 가까이서만 보인다.
  const proximity = 16;
  const near = screen && hover && hit(hover, screen, proximity);
  const target = screen && hover && hit(hover, screen, radius);
  const cursor = armed ? 'crosshair' : !target ? undefined : target.kind === 'move' ? 'move'
    : !target.horizontal ? 'ns-resize' : !target.vertical ? 'ew-resize'
    : target.horizontal === target.vertical ? 'nwse-resize' : 'nesw-resize';

  function cancel() {
    const drag = gesture.current;
    gesture.current = undefined;
    if (!drag || drag.kind === 'pan') return false;
    setSelection(drag.previous);
    return true;
  }
  function clear() {
    gesture.current = undefined;
    arm(false);
    setSelection(undefined);
  }
  function local(event: Pointer) {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }
  function move(event: Pointer) {
    const drag = gesture.current;
    const point = local(event);
    if (region || drag) setHover(point);
    if (!drag || drag.id !== event.pointerId || !transform || !frame) return;
    if (drag.kind === 'pan') {
      if (!drag.moved && drag.previous && Math.hypot(point.x - drag.start.x, point.y - drag.start.y) < radius) return;
      const dx = point.x - drag.last.x, dy = point.y - drag.last.y;
      if (dx || dy) {
        drag.moved = true;
        drag.last = point;
        pan(dx, dy);
      }
      return;
    }
    const next = update(drag, transform.viewportToImage(point), frame.image);
    if (next.width && next.height) setSelection({ region: next, hidden: drag.kind !== 'draw' && !!drag.previous?.hidden });
  }

  const pointer = {
    onPointerDown(event: Pointer) {
      if (!event.currentTarget.contains(event.target as Node)) return;
      if (event.button === 1) event.preventDefault();
      if (event.button !== 0 || !transform || gesture.current) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      const point = local(event), start = transform.viewportToImage(point);
      const base = { id: event.pointerId, previous: selection };
      const part = region && hit(start, region, radius / transform.scale);
      if (event.shiftKey || armed) {
        gesture.current = { ...base, kind: 'draw', start };
        arm(false);
      } else if (part) gesture.current = { ...base, ...part, start };
      else gesture.current = { ...base, kind: 'pan', start: point, last: point, moved: false };
    },
    onPointerMove: move,
    onPointerUp(event: Pointer) {
      const drag = gesture.current;
      if (!drag || drag.id !== event.pointerId) return;
      move(event);
      if (drag.kind === 'pan' && !drag.moved) clear();
      gesture.current = undefined;
    },
    onPointerLeave() { setHover(undefined); },
    onLostPointerCapture(event: Pointer) { if (event.pointerId === gesture.current?.id) cancel(); },
    onPointerCancel(event: Pointer) { if (event.pointerId === gesture.current?.id) cancel(); },
  };
  const commands = {
    region, armed, hidden: selection?.hidden,
    contains(point: Point) {
      if (!screen) return false;
      if (hit(point, screen, 0)) return true;
      if (selection?.hidden) return false;
      const onHandle = (offset: number, length: number) =>
        Math.min(Math.abs(offset), Math.abs(offset - length / 2), Math.abs(offset - length)) <= radius;
      return onHandle(point.x - screen.x, screen.width) && onHandle(point.y - screen.y, screen.height);
    },
    selectRegion() { cancel(); arm(true); },
    selectAll() {
      if (!frame) return;
      clear();
      setSelection({ region: { x: 0, y: 0, ...frame.image }, hidden: false });
    },
    toggle() { if (selection) setSelection({ ...selection, hidden: !selection.hidden }); },
    clear,
    escape() {
      if (cancel()) return true;
      if (!selection && !armed) return false;
      clear();
      return true;
    },
  };

  function overlay() {
    if (!screen || !region || !frame || !transform) return;
    if (selection?.hidden) return <span className="selection-hidden">{t('imageMenu.hidden')}</span>;
    const size = orientedSize(region, turns);
    const image = rectangle(transform.imageToViewport({ x: 0, y: 0 }),
      transform.imageToViewport({ x: frame.image.width, y: frame.image.height }));
    return <>
      <svg className="image-selection" width="100%" height="100%">
        <path fill="rgba(0,0,0,.22)" fillRule="evenodd" d={[image, screen].map(r =>
          `M${r.x} ${r.y}h${r.width}v${r.height}h${-r.width}Z`).join(' ')} />
        <rect {...screen} fill="none" stroke="white" />
        <rect {...screen} fill="none" stroke="black" strokeDasharray="4 4" />
        {near && [0, .5, 1].flatMap(i => [0, .5, 1].map(j => i === .5 && j === .5 ? null :
          <rect key={i + ':' + j} x={screen.x + i * screen.width - radius + .5}
            y={screen.y + j * screen.height - radius + .5} width={handle - 1} height={handle - 1}
            fill="white" stroke="black" />))}
      </svg>
      <span className="selection-size" style={{
        left: `clamp(4px, ${screen.x}px, 100% - 130px)`,
        top: `clamp(30px, ${screen.y}px, 100%)`,
      }}>
        {size.width} × {size.height} px
      </span>
    </>;
  }
  return { pointer, commands, cursor, overlay: overlay() };
}

export type SelectionCommands = ReturnType<typeof useImageSelection>['commands'];
