import { useEffect, useRef, useState } from 'react';
import { useHubTranslation } from '../i18n';
import { videoAssetUrl, type MediaProbe, type MediaRange } from './mediaService';
import { duration, sequenceTime, sourceTime, timeLabel } from './timeline';

export type SelectedVideo = { assetKey: string; name: string; probe: MediaProbe };

export function EditedVideo({ source, busy, save }: {
  source: SelectedVideo;
  busy: boolean;
  save: (assetKey: string, ranges: MediaRange[]) => void;
}) {
  const { t } = useHubTranslation();
  const sourceLength = duration(source.probe.source_range);
  const [ranges, setRanges] = useState<MediaRange[]>([{ start: 0, end: sourceLength }]);
  const [selected, setSelected] = useState(0);
  const [position, setPosition] = useState(0);
  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [issue, setIssue] = useState<'videoEditor.playbackFailed' | 'videoEditor.timingUnsupported'>();
  const video = useRef<HTMLVideoElement>(null);
  const origin = useRef<number>();
  const cut = useRef<number>();

  const total = sequenceTime(ranges, sourceLength);
  const playhead = sequenceTime(ranges, position);
  const canEdit = ready && !issue && !busy && ranges.length > 0;
  const canSplit = canEdit && ranges.some(range => range.start < position && position < range.end);

  useEffect(() => {
    const element = video.current!;
    element.src = videoAssetUrl(source.assetKey);
    return () => {
      window.clearTimeout(cut.current);
      origin.current = undefined;
      element.pause();
      element.removeAttribute('src');
      element.load();
    };
  }, [source.assetKey]);

  useEffect(() => {
    if (busy) video.current?.pause();
  }, [busy]);

  function seekSource(relative: number) {
    const element = video.current;
    if (element && origin.current !== undefined) {
      element.currentTime = origin.current + relative;
      setPosition(relative);
    }
  }

  function loaded() {
    const element = video.current!;
    if (origin.current !== undefined) return;
    const { source_range: pts, metadata } = source.probe;
    // WebView2's initial clock can include the source offset. Audio may begin before video.
    const start = element.currentTime + pts.start - (metadata.start ?? pts.start);
    if (!Number.isFinite(start) || start < 0 || !Number.isFinite(sourceLength) || sourceLength <= 0) {
      setIssue('videoEditor.timingUnsupported');
      return;
    }
    origin.current = start;
    if (element.currentTime !== start) seekSource(0);
    setReady(true);
  }

  function syncPosition() {
    window.clearTimeout(cut.current);
    const element = video.current;
    if (!element || origin.current === undefined || element.seeking) return;
    const relative = Math.max(0, Math.min(sourceLength, element.currentTime - origin.current));
    setPosition(relative);
    if (element.paused || element.ended || !ranges.length) return;
    const index = ranges.findIndex(range => range.end > relative);
    if (index < 0) {
      element.pause();
      seekSource(ranges.at(-1)!.end);
    } else if (relative < ranges[index].start) {
      seekSource(ranges[index].start);
    } else if (element.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) {
      let boundary = index;
      while (ranges[boundary + 1]?.start === ranges[boundary].end) boundary += 1;
      const until = ranges[boundary].end - relative;
      // A one-shot wakeup at the next cut keeps preview independent of timeupdate frequency.
      if (ranges[boundary].end < sourceLength) {
        cut.current = window.setTimeout(syncPosition, Math.ceil(until * 1000 / element.playbackRate));
      }
    }
  }

  async function togglePlayback() {
    const element = video.current!;
    if (!element.paused) {
      element.pause();
      return;
    }
    const relative = element.currentTime - origin.current!;
    const next = ranges.find(range => range.end > relative) ?? ranges[0];
    if (relative < next.start || relative >= next.end) seekSource(next.start);
    try { await element.play(); }
    catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) setIssue('videoEditor.playbackFailed');
    }
  }

  function split() {
    const element = video.current!;
    element.pause();
    // The service proves source ranges at microsecond precision.
    const point = Math.round((element.currentTime - origin.current!) * 1_000_000) / 1_000_000;
    const index = ranges.findIndex(range => range.start < point && point < range.end);
    if (index < 0) return;
    const { start, end } = ranges[index];
    const next = ranges.slice();
    next.splice(index, 1, { start, end: point }, { start: point, end });
    setRanges(next);
    setSelected(index + 1);
  }

  function remove() {
    const element = video.current!;
    element.pause();
    const removed = ranges[selected];
    const next = ranges.filter((_, index) => index !== selected);
    if (position >= removed.start && position <= removed.end) {
      seekSource(next[selected]?.start ?? next.at(-1)?.end ?? 0);
    }
    setRanges(next);
    setSelected(Math.max(0, Math.min(selected, next.length - 1)));
  }

  return <>
    <div className="video-editor-stage">
      <video ref={video} preload="auto" playsInline crossOrigin="anonymous"
        aria-label={source.name} onLoadedData={loaded} onError={() => setIssue('videoEditor.playbackFailed')}
        onTimeUpdate={syncPosition} onSeeked={syncPosition}
        onSeeking={() => window.clearTimeout(cut.current)} onWaiting={() => window.clearTimeout(cut.current)}
        onPlaying={() => { setPlaying(true); syncPosition(); }}
        onPause={() => { setPlaying(false); syncPosition(); }}
        onEnded={() => { setPlaying(false); syncPosition(); }} />
    </div>
    {issue && <p role="alert" className="video-editor-issue">{t(issue)}</p>}
    <section className="video-editor-timeline" aria-label={t('videoEditor.timeline')}>
      <div className="video-editor-transport">
        <button type="button" disabled={!canEdit} onClick={() => void togglePlayback()}>
          {t(playing ? 'videoEditor.pause' : 'videoEditor.play')}
        </button>
        <span className="video-editor-time">{timeLabel(playhead)}</span>
        <span className="video-editor-length">{t('videoEditor.duration', { duration: timeLabel(total) })}</span>
      </div>
      <input type="range" aria-label={t('videoEditor.seek')} aria-valuetext={timeLabel(playhead)}
        min={0} max={total} step="any" value={playhead} disabled={!canEdit}
        onChange={event => seekSource(sourceTime(ranges, event.currentTarget.valueAsNumber))} />
      <div className="video-editor-track" onKeyDown={event => {
        if (event.key === 'Delete' && canEdit) {
          event.preventDefault();
          event.stopPropagation();
          const track = event.currentTarget;
          remove();
          requestAnimationFrame(() => {
            const next = track.querySelector<HTMLButtonElement>('[aria-pressed="true"]')
              ?? track.closest('dialog')?.querySelector<HTMLButtonElement>('.video-editor-header button');
            next?.focus();
          });
        }
      }}>
        {ranges.map((range, index) => <button type="button" key={range.start}
          style={{ flexGrow: duration(range) }} disabled={!canEdit} aria-pressed={selected === index}
          aria-label={t('videoEditor.segment', { number: index + 1, start: timeLabel(sequenceTime(ranges, range.start)),
            end: timeLabel(sequenceTime(ranges, range.end)) })}
          onClick={() => setSelected(index)} />)}
        {total > 0 && <span className="video-editor-cursor" aria-hidden="true" style={{ left: `${playhead / total * 100}%` }} />}
        {!ranges.length && <span>{t('videoEditor.noSegments')}</span>}
      </div>
    </section>
    <div className="video-editor-actions">
      <button type="button" disabled={!canSplit} onClick={split}>{t('videoEditor.split')}</button>
      <button type="button" disabled={!canEdit} onClick={remove}>{t('videoEditor.remove')}</button>
      <button type="button" className="video-editor-save" disabled={!canEdit} onClick={() => save(source.assetKey, ranges)}>
        {t('videoEditor.save')}
      </button>
    </div>
  </>;
}
