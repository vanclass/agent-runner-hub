import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { geometry, initialView, rotate, zoomBy, type Frame, type View } from './imageGeometry';

function centered(view: View, zoom: View['zoom']): View {
  return { ...initialView, turns: view.turns, zoom };
}

function shortcut(event: KeyboardEvent, frame: Frame) {
  if (event.altKey || event.metaKey || event.isComposing) return;
  if (!event.ctrlKey) {
    if (event.key.toLowerCase() === 'r') return (view: View) => rotate(frame, view, event.shiftKey ? -1 : 1);
    return;
  }
  const center = { x: frame.width / 2, y: frame.height / 2 };
  switch (event.key) {
    case '0': return (view: View) => centered(view, 'fit');
    case '1': return (view: View) => centered(view, 1);
    case '=': case '+': return (view: View) => zoomBy(frame, view, 1.2, center);
    case '_': case '-': return (view: View) => zoomBy(frame, view, 1 / 1.2, center);
  }
}

export function ImageViewport({ url, name }: { url: string; name: string }) {
  const host = useRef<HTMLDivElement>(null);
  const [view, setView] = useState(initialView);
  const [frame, setFrame] = useState<Frame>();
  const [feedback, setFeedback] = useState(0);
  const transform = frame && geometry(frame, view);
  useEffect(() => {
    if (!feedback) return;
    // 표시 시간을 늘리면 배율이 더 오래 보이고 줄이면 더 빨리 사라진다.
    const duration = 1100;
    const timer = window.setTimeout(() => setFeedback(0), duration);
    return () => window.clearTimeout(timer);
  }, [feedback]);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([{ contentRect: { width, height } }]) => {
      if (width && height) setFrame(old => old && { ...old, width, height });
    });
    observer.observe(host.current!);
    return () => observer.disconnect();
  }, []);
  function change(update: (current: View) => View) {
    setView(update);
    setFeedback(count => count + 1);
  }
  const drag = useRef<{ id: number; x: number; y: number }>();
  useEffect(() => {
    const element = host.current!;
    const dialog = element.closest('dialog')!;
    const key = (event: KeyboardEvent) => {
      if (!frame || (event.target as Element).closest('dialog') !== dialog) return;
      const update = shortcut(event, frame);
      if (!update) return;
      event.preventDefault();
      event.stopPropagation();
      change(update);
    };
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (!frame) return;
      const rect = element.getBoundingClientRect();
      const point = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      // 휠 확대 속도다. 늘리면 더 빠르게 확대되고, 줄이면 더 세밀하게 조절된다.
      const sensitivity = 0.0015;
      change(current => zoomBy(frame, current, Math.exp(-event.deltaY * sensitivity), point));
    };
    dialog.addEventListener('keydown', key);
    element.addEventListener('wheel', wheel, { passive: false });
    return () => {
      dialog.removeEventListener('keydown', key);
      element.removeEventListener('wheel', wheel);
    };
  }, [frame]);
  return <div ref={host} className="focused-image-viewport" data-scale={transform ? transform.scale / transform.fit : 1}
    data-x={view.x} data-y={view.y}
    onDoubleClick={() => change(current => centered(current, current.zoom === 'fit' ? 1 : 'fit'))}
    onAuxClick={event => {
      if (event.button === 1) { event.preventDefault(); change(current => centered(current, 'fit')); }
    }}
    onPointerDown={event => {
      if (event.button === 1) event.preventDefault();
      if (event.button !== 0) return;
      event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
    }} onPointerMove={event => {
      const previous = drag.current;
      if (!previous || previous.id !== event.pointerId) return;
      const dx = event.clientX - previous.x, dy = event.clientY - previous.y;
      drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
      setView(current => ({ ...current, x: current.x + dx, y: current.y + dy }));
    }} onPointerUp={() => { drag.current = undefined; }} onPointerCancel={() => { drag.current = undefined; }}
    onLostPointerCapture={() => { drag.current = undefined; }}>
    <img src={url} alt={name} draggable={false}
      onLoad={event => {
        const { naturalWidth: width, naturalHeight: height } = event.currentTarget;
        const rect = host.current!.getBoundingClientRect();
        if (width && height) setFrame({ width: rect.width, height: rect.height, image: { width, height } });
      }}
      style={transform && frame ? { ...frame.image, transform: transform.matrix.toString() } : undefined} />
    {!!feedback && transform && <output>{Number((transform.scale * 100).toFixed(2))}%</output>}
  </div>;
}

