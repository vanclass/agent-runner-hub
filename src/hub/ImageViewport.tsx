import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { geometry, initialView, zoomBy, type Frame, type View } from './imageGeometry';
import { ImageMenu } from './ImageMenu';
import type { ImageSource } from './imageOutput';

function centered(view: View, zoom: View['zoom']): View {
  return { ...initialView, turns: view.turns, zoom };
}

export function ImageViewport({ name, ...source }: ImageSource & { name: string }) {
  const { url } = source;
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
    element.addEventListener('wheel', wheel, { passive: false });
    return () => {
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
      if (!event.currentTarget.contains(event.target as Node)) return;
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
    <ImageMenu host={host} source={source} frame={frame} turns={view.turns} change={change}
      center={zoom => change(current => centered(current, zoom))} />
  </div>;
}

