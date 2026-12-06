import { useEffect, useMemo, useRef, useState } from 'react';
import { useHubTranslation } from '../i18n';
import { videoAssetUrl, type MediaRange } from './mediaService';
import { duration, timeLabel } from './timeline';

function useThumbnails(assetKey: string, points: readonly number[], offset: number | undefined, suspended: boolean) {
  const cache = useRef(new Map<number, string | null>());
  const [, refresh] = useState(0);
  useEffect(() => {
    const missing = points.filter(point => !cache.current.has(point));
    if (suspended || offset === undefined || !missing.length) return;
    const decoder = document.createElement('video');
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 72;
    const context = canvas.getContext('2d');
    if (!context) return;
    let index = 0;
    const capture = () => {
      let thumbnail: string | null = null;
      try {
        context.fillStyle = '#111';
        context.fillRect(0, 0, canvas.width, canvas.height);
        const scale = Math.min(canvas.width / decoder.videoWidth, canvas.height / decoder.videoHeight);
        const width = decoder.videoWidth * scale, height = decoder.videoHeight * scale;
        context.drawImage(decoder, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
        thumbnail = canvas.toDataURL('image/jpeg', .7);
      } catch { /* Preview remains usable if the thumbnail cannot be drawn. */ }
      cache.current.set(missing[index++], thumbnail);
      if (cache.current.size > 96) cache.current.delete(cache.current.keys().next().value!);
      refresh(value => value + 1);
      if (index < missing.length) seekNext();
      else release();
    };
    const seekNext = () => {
      const time = missing[index] + offset;
      if (Math.abs(decoder.currentTime - time) < .000001) capture();
      else decoder.currentTime = time;
    };
    const release = () => {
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
    decoder.src = videoAssetUrl(assetKey);
    return release;
  }, [assetKey, points, offset, suspended]);
  return cache.current;
}

export function TimelineView({ assetKey, segments, selected, position, total, splitAt, disabled, mediaOffset,
  thumbnailsSuspended, select, selectSpan, seek }: {
  assetKey: string;
  segments: readonly MediaRange[];
  selected: ReadonlySet<number>;
  position: number;
  total: number;
  splitAt: number | undefined;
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
  const drag = useRef<{ pointer: number; x: number; start: number }>();
  const [dragSpan, setDragSpan] = useState<[number, number]>();
  const suppressClick = useRef(false);
  useEffect(() => {
    const resize = new ResizeObserver(entries => setWidth(entries[0].contentRect.width));
    resize.observe(track.current!);
    return () => resize.disconnect();
  }, []);

  const tiles = useMemo(() => {
    const density = Math.min(16, Math.floor(width / 76));
    return segments.map(segment => {
      const count = Math.floor(density * duration(segment) / total);
      return Array.from({ length: count }, (_, index) =>
        segment.start + duration(segment) * ((index + .5) / count));
    });
  }, [width, segments, total]);
  const points = useMemo(() => tiles.flat(), [tiles]);
  const thumbnails = useThumbnails(assetKey, points, mediaOffset, thumbnailsSuspended);
  const ticks = Math.max(2, Math.min(8, Math.floor(width / 120)));
  const percent = (time: number) => total ? (100 * time / total) + '%' : '0%';

  function segmentAt(x: number) {
    const buttons = [...track.current!.querySelectorAll('button')];
    const index = buttons.findIndex(button => button.getBoundingClientRect().right >= x);
    return index < 0 ? buttons.length - 1 : index;
  }

  let elapsed = 0;
  return <section className="video-editor-timeline" aria-label={t('videoEditor.timeline')}>
    <div className="video-editor-ruler" onClick={event => {
      if (disabled) return;
      const rect = event.currentTarget.getBoundingClientRect();
      seek((event.clientX - rect.left) / rect.width * total);
    }}>
      {Array.from({ length: ticks + 1 }, (_, index) => <span key={index}>{timeLabel(total * index / ticks)}</span>)}
    </div>
    <div ref={track} className="video-editor-track"
      onPointerDown={event => {
        suppressClick.current = false;
        if (disabled || event.button !== 0 || !(event.target as Element).closest('button')) return;
        drag.current = { pointer: event.pointerId, x: event.clientX, start: segmentAt(event.clientX) };
      }}
      onPointerMove={event => {
        const current = drag.current;
        if (!current || current.pointer !== event.pointerId || event.buttons !== 1) return;
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) {
          if (Math.abs(event.clientX - current.x) < 5) return;
          event.currentTarget.setPointerCapture(event.pointerId);
        }
        setDragSpan([current.start, segmentAt(event.clientX)]);
      }}
      onPointerUp={event => {
        const current = drag.current;
        if (current && event.currentTarget.hasPointerCapture(event.pointerId)) {
          selectSpan(current.start, segmentAt(event.clientX));
          suppressClick.current = true;
        }
        drag.current = undefined;
        setDragSpan(undefined);
      }}
      onLostPointerCapture={() => { drag.current = undefined; setDragSpan(undefined); }}
      onPointerCancel={() => { drag.current = undefined; setDragSpan(undefined); }}>
      {segments.map((range, index) => {
        const start = elapsed;
        elapsed += duration(range);
        const active = dragSpan ? index >= Math.min(...dragSpan) && index <= Math.max(...dragSpan)
          : selected.has(range.start);
        return <button type="button" key={range.start} disabled={disabled}
          style={{ flexGrow: duration(range) }} aria-pressed={active}
          aria-label={t('videoEditor.segment', { number: index + 1, start: timeLabel(start), end: timeLabel(elapsed) })}
          onClick={event => {
            if (suppressClick.current && event.detail) return;
            select(index, event.shiftKey, event.ctrlKey || event.metaKey);
          }}>
          {tiles[index].map(point => {
            const thumbnail = thumbnails.get(point);
            return thumbnail ? <img key={point} src={thumbnail} alt="" draggable={false} /> : <span key={point} />;
          })}
          <span className="video-editor-segment-caption" aria-hidden="true">{timeLabel(start)}</span>
        </button>;
      })}
      {!segments.length && <span>{t('videoEditor.noSegments')}</span>}
      {!!total && <span className="video-editor-cursor" aria-hidden="true" style={{ left: percent(position) }} />}
      {splitAt !== undefined && <span className="video-editor-cut" data-time={splitAt}
        style={{ left: percent(splitAt) }}>
        <span className={splitAt / total > .8 ? 'video-editor-cut-label align-end' : 'video-editor-cut-label'}>
          {timeLabel(splitAt, true)}
        </span>
      </span>}
    </div>
  </section>;
}
