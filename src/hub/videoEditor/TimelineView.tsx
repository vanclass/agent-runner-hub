import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ContextMenuAnchor } from '../HubContextMenu';
import { useHubTranslation } from '../i18n';
import { videoAssetUrl, type MediaRange } from './mediaService';
import { duration, frameAt, lowerBound, sequenceLocation, splitDifference, timeLabel } from './timeline';
import { ruler, useNavigation, type Viewport } from './viewport';

function useThumbnails(assetKey: string, points: readonly number[], frames: readonly number[],
  offset: number | undefined, suspended: boolean) {
  const cache = useMemo(() => new Map<number, string>(), [assetKey, frames, offset]);
  const [, refresh] = useState(0);
  useLayoutEffect(() => {
    const missing = [...new Set(points)].filter(point => !cache.has(point));
    if (suspended || offset === undefined || !missing.length) return;
    const decoder = document.createElement('video');
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 72;
    const context = canvas.getContext('2d');
    if (!context) return;
    let index = 0;
    let released = false;
    let callback: number | undefined;
    let presented: number | undefined;
    let deadline: number;
    const capture = () => {
      if (released || decoder.seeking || decoder.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
      const point = missing[index];
      if (callback !== undefined && presented !== point) return;
      if (callback !== undefined) decoder.cancelVideoFrameCallback(callback);
      callback = undefined;
      let thumbnail: string | undefined;
      try {
        context.fillStyle = '#111';
        context.fillRect(0, 0, canvas.width, canvas.height);
        const scale = Math.min(canvas.width / decoder.videoWidth, canvas.height / decoder.videoHeight);
        const width = decoder.videoWidth * scale, height = decoder.videoHeight * scale;
        context.drawImage(decoder, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
        thumbnail = canvas.toDataURL('image/jpeg', .7);
      } catch { /* Preview remains usable if the thumbnail cannot be drawn. */ }
      index += 1;
      if (thumbnail) cache.set(point, thumbnail);
      if (cache.size > 96) cache.delete(cache.keys().next().value!);
      refresh(value => value + 1);
      if (index < missing.length) seekNext();
      else release();
    };
    const seekNext = () => {
      const point = missing[index];
      const frame = frameAt(frames, point);
      presented = undefined;
      // Seek inside the covering frame. A seeked event alone can precede presentation.
      const next = frame < 0 ? undefined : frames[frame + 1];
      const time = (next === undefined ? point : point + (next - point) / 2) + offset;
      if (frame >= 0 && typeof decoder.requestVideoFrameCallback === 'function') {
        const record: VideoFrameRequestCallback = (_, { mediaTime }) => {
          if (released || missing[index] !== point) return;
          presented = Math.round((mediaTime - offset) * 1_000_000) / 1_000_000;
          if (presented !== point) callback = decoder.requestVideoFrameCallback(record);
          else capture();
        };
        callback = decoder.requestVideoFrameCallback(record);
      }
      if (decoder.currentTime === time) capture();
      else decoder.currentTime = time;
    };
    const release = () => {
      if (released) return;
      released = true;
      window.clearTimeout(deadline);
      if (callback !== undefined) decoder.cancelVideoFrameCallback(callback);
      decoder.onloadeddata = decoder.onseeked = decoder.onerror = null;
      decoder.removeAttribute('src');
      decoder.load();
    };
    decoder.muted = true;
    decoder.crossOrigin = 'anonymous';
    decoder.preload = 'auto';
    decoder.onloadeddata = seekNext;
    decoder.onseeked = capture;
    decoder.onerror = release;
    // A stalled background decoder must not outlive the current batch indefinitely.
    deadline = window.setTimeout(release, 60_000);
    // 대기 시간을 늘리면 연속 조작 중 디코딩이 줄고 줄이면 썸네일이 더 빨리 나타난다.
    const delay = 120;
    const pending = window.setTimeout(() => { decoder.src = videoAssetUrl(assetKey); }, delay);
    return () => {
      clearTimeout(pending);
      release();
    };
  }, [assetKey, points, frames, offset, suspended, cache]);
  return cache;
}

export type TimelineTarget = 'segments' | 'marked' | { split: number };

export function TimelineView({ visible, assetKey, frames, segments, selected, position, viewport, fast, splitAt, disabled, mediaOffset,
  startMark, endMark, thumbnailsSuspended, select, selectSpan, seek, inspectSplit, openMenu, mode }: {
  visible: boolean;
  mode: string;
  openMenu: (anchor: ContextMenuAnchor, target: TimelineTarget) => void;
  startMark?: number;
  endMark?: number;
  assetKey: string;
  frames: readonly number[];
  segments: readonly MediaRange[];
  selected: ReadonlySet<number>;
  position: number;
  viewport: Viewport;
  fast?: readonly number[];
  splitAt: number | undefined;
  inspectSplit: (() => number) | undefined;
  disabled: boolean;
  mediaOffset: number | undefined;
  thumbnailsSuspended: boolean;
  select: (index: number, extend: boolean, toggle: boolean) => void;
  selectSpan: (start: number, end: number) => void;
  seek: (elapsed: number) => void;
}) {
  const { t } = useHubTranslation();
  const track = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const gesture = useRef<{
    pointer: number; button: number; x: number; start: number; dragging: boolean; inspect?: () => number;
  }>();
  const [dragSpan, setDragSpan] = useState<[number, number]>();

  function cancelGesture() {
    const pointer = gesture.current?.pointer;
    gesture.current = undefined;
    if (pointer !== undefined && track.current?.hasPointerCapture(pointer)) track.current.releasePointerCapture(pointer);
    setDragSpan(undefined);
  }

  useLayoutEffect(() => {
    cancelGesture();
    if (!visible) return;
    window.addEventListener('blur', cancelGesture);
    return () => window.removeEventListener('blur', cancelGesture);
  }, [visible, disabled, segments, assetKey, mode, startMark, endMark]);
  useLayoutEffect(() => {
    if (!visible) return;
    const resize = new ResizeObserver(entries => setWidth(entries[0].contentRect.width));
    resize.observe(track.current!);
    return () => resize.disconnect();
  }, [visible]);

  const navigation = useNavigation(viewport, visible && !disabled, () => !!gesture.current);
  const { start: left, end: right, span, percent, timeAt, contains } = viewport;
  const slices = useMemo(() => {
    let elapsed = 0;
    return segments.flatMap((range, index) => {
      const start = elapsed;
      elapsed += duration(range);
      const from = Math.max(start, left), to = Math.min(elapsed, right);
      if (from >= to) return [];
      return [{ index, range, start, end: elapsed, from, to,
        sourceStart: range.start + (from - start), sourceEnd: range.end - (elapsed - to) }];
    });
  }, [segments, left, right]);

  const tiles = useMemo(() => {
    const density = Math.min(16, Math.floor(width / 76));
    return slices.map(({ from, to, sourceStart, sourceEnd }) => {
      const count = Math.floor(density * ((to - from) / span) + 1e-9);
      return Array.from({ length: count }, (_, index) => {
        // Interpolate integral probe ticks before division so an exact boundary
        // such as 1.11 cannot round down into the preceding frame.
        const start = Math.round(sourceStart * 1_000_000);
        const end = Math.round(sourceEnd * 1_000_000);
        const point = (start + (end - start) * (2 * index + 1) / (2 * count)) / 1_000_000;
        return frames[frameAt(frames, point)] ?? point;
      });
    });
  }, [width, slices, span, frames]);
  const points = useMemo(() => tiles.flat(), [tiles]);
  const thumbnails = useThumbnails(assetKey, points, frames, mediaOffset, thumbnailsSuspended || !visible);
  const guides = useMemo(() => {
    if (!fast || !width || !span) return [];
    const scale = width / span;
    return slices.flatMap(({ range, start, sourceStart, sourceEnd }) => {
      const ticks = [];
      for (let i = lowerBound(fast, sourceStart); i < fast.length && fast[i] < sourceEnd; i++) {
        const point = fast[i];
        const spacing = scale * Math.min(point - Math.max(range.start, fast[i - 1] ?? range.start),
          Math.min(range.end, fast[i + 1] ?? range.end) - point);
        if (spacing >= 4) ticks.push({ time: start + (point - range.start), strong: spacing > 12 });
      }
      return ticks;
    });
  }, [fast, slices, width, span]);

  function segmentAt(x: number) {
    const time = timeAt(track.current!, x);
    return { time, index: sequenceLocation(segments, time).index };
  }

  const time = splitAt === undefined ? '' : timeLabel(splitAt, true);
  const difference = splitAt === undefined ? '' : splitDifference(splitAt, position);
  return <section {...navigation} className="video-editor-timeline" aria-label={t('videoEditor.timeline')}
    onContextMenu={event => { event.preventDefault(); event.stopPropagation(); }}>
    <div className="video-editor-ruler" onClick={event => {
      if (disabled) return;
      seek(timeAt(event.currentTarget, event.clientX));
    }}>
      {ruler(viewport, width).map(tick =>
        <span key={tick.time} style={{ left: percent(tick.time) }}>{tick.label}</span>)}
    </div>
    <div ref={track} className="video-editor-track" tabIndex={-1}
      onPointerDown={event => {
        if (disabled || !event.isPrimary) return;
        if (gesture.current) cancelGesture();
        if (event.button !== 0 && event.button !== 2) return;
        const target = event.target as Element;
        const inspect = target.closest('.video-editor-cut, .video-editor-cut-label') ? inspectSplit : undefined;
        if (!inspect && !target.closest('button')) return;
        gesture.current = {
          pointer: event.pointerId, x: event.clientX, start: segmentAt(event.clientX).index,
          button: event.button, dragging: false, inspect,
        };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={event => {
        const current = gesture.current;
        if (!current || current.pointer !== event.pointerId) return;
        if (event.buttons !== (current.button === 2 ? 2 : 1)) return cancelGesture();
        if (!current.dragging && Math.abs(event.clientX - current.x) < 5) return;
        current.dragging = true;
        if (!current.inspect) setDragSpan([current.start, segmentAt(event.clientX).index]);
      }}
      onPointerUp={event => {
        const current = gesture.current;
        if (!current || current.pointer !== event.pointerId) return;
        cancelGesture();
        if (disabled || event.button !== current.button) return;
        const secondary = current.button === 2;
        const dragging = current.dragging || Math.abs(event.clientX - current.x) >= 5;
        const { time, index } = segmentAt(event.clientX);
        let target: TimelineTarget = 'segments';
        if (current.inspect) {
          if (dragging) return;
          target = { split: current.inspect() };
        } else if (dragging) {
          selectSpan(current.start, index);
        } else if (secondary && startMark !== undefined && endMark !== undefined &&
          startMark < endMark && time >= startMark && time <= endMark) {
          target = 'marked';
          seek(time);
        } else {
          const toggle = event.ctrlKey || event.metaKey;
          if (!secondary || event.shiftKey || toggle || !selected.has(segments[index].start)) {
            select(index, event.shiftKey, toggle);
          }
          if (!event.shiftKey && !toggle) seek(time);
        }
        if (secondary) openMenu({ x: event.clientX, y: event.clientY, invoker: event.currentTarget }, target);
      }}
      onLostPointerCapture={event => { if (gesture.current?.pointer === event.pointerId) cancelGesture(); }}
      onPointerCancel={event => { if (gesture.current?.pointer === event.pointerId) cancelGesture(); }}>
      {slices.map(({ range, index, start, end, from, to }, slice) => {
        const active = dragSpan ? index >= Math.min(...dragSpan) && index <= Math.max(...dragSpan)
          : selected.has(range.start);
        return <button type="button" key={range.start} disabled={disabled}
          data-clipped-start={from > start || undefined} data-clipped-end={to < end || undefined}
          style={{ left: percent(from), right: 100 * (right - to) / span + '%' }} aria-pressed={active}
          aria-label={t('videoEditor.segment', { number: index + 1, start: timeLabel(start), end: timeLabel(end) })}
          onClick={event => {
            if (!event.detail) select(index, event.shiftKey, event.ctrlKey || event.metaKey);
          }}>
          {tiles[slice].map((point, tile) => {
            const thumbnail = thumbnails.get(point);
            return thumbnail ? <img key={tile} src={thumbnail} alt="" draggable={false} /> : <span key={tile} />;
          })}
          {from === start && (to - from) * width / span > 96 &&
            <span className="video-editor-segment-caption" aria-hidden="true">{timeLabel(start)}</span>}
        </button>;
      })}
      {!segments.length && <span>{t('videoEditor.noSegments')}</span>}
      {guides.map(tick => <i aria-hidden="true" key={tick.time} className="video-editor-guide"
        style={{ left: percent(tick.time), height: tick.strong ? 9 : 4 }} />)}
      {startMark !== undefined && endMark !== undefined && Math.min(endMark, right) > Math.max(startMark, left) &&
        <span className="video-editor-interval" aria-hidden="true"
          style={{ left: percent(Math.max(startMark, left)), right: 100 * Math.max(0, right - endMark) / span + '%' }} />}
      {startMark !== undefined && contains(startMark) && <span aria-hidden="true" className="video-editor-in"
        style={{ left: `min(${percent(startMark)}, 100% - 14px)` }}>I</span>}
      {endMark !== undefined && contains(endMark) && <span aria-hidden="true" className="video-editor-out"
        style={{ left: `max(${percent(endMark)}, 14px)`,
          bottom: startMark !== undefined && Math.abs(endMark - startMark) * width / span < 32 ? 1 : 22 }}>O</span>}
      {!!span && contains(position) && <span className="video-editor-cursor" aria-hidden="true" style={{ left: percent(position) }} />}
      {splitAt !== undefined && contains(splitAt) && <>
        <span className="video-editor-cut" role="button" tabIndex={0} data-time={splitAt}
          aria-label={t('videoEditor.previewSplit', { time, difference })} style={{ left: percent(splitAt) }}
          onClick={event => { if (!event.detail) inspectSplit?.(); }}
          onKeyDown={event => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            inspectSplit?.();
          }} />
        <span className="video-editor-cut-label" aria-hidden="true"
          style={{ left: percent(splitAt), translate: '-' + percent(splitAt) }}>
          {t('videoEditor.splitLabel', { time, difference })}
        </span>
      </>}
    </div>
  </section>;
}
