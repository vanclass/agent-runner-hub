import { useEffect, useRef, useState } from 'react';
import { useHubTranslation } from '../i18n';
import { videoAssetUrl, type MediaProbe, type MediaRange } from './mediaService';
import { duration, lowerBound, sequenceTime, sourceTime, timeLabel } from './timeline';

export function useEditedPlayer(assetKey: string, probe: MediaProbe, ranges: readonly MediaRange[], busy: boolean) {
  const video = useRef<HTMLVideoElement>(null);
  const offset = useRef<number>();
  const heldEnd = useRef<number>();
  const cut = useRef<number>();
  const [position, setPosition] = useState(probe.source_range.start);
  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [issue, setIssue] = useState<'videoEditor.playbackFailed' | 'videoEditor.timingUnsupported'>();
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [speed, setSpeed] = useState(1);

  useEffect(() => {
    const element = video.current!;
    element.src = videoAssetUrl(assetKey);
    return () => {
      window.clearTimeout(cut.current);
      offset.current = undefined;
      element.pause();
      element.removeAttribute('src');
      element.load();
    };
  }, [assetKey]);

  useEffect(() => { if (busy) video.current?.pause(); }, [busy]);

  function seekSource(pts: number, finalRange?: MediaRange) {
    if (offset.current === undefined) return;
    const exclusiveEnd = finalRange && pts < probe.source_range.end;
    heldEnd.current = exclusiveEnd ? pts : undefined;
    const finalFrame = exclusiveEnd ? probe.video_frame_pts[lowerBound(probe.video_frame_pts, pts) - 1] : undefined;
    const imagePts = exclusiveEnd ? Math.max(finalRange.start, finalFrame ?? pts - .000001) : pts;
    video.current!.currentTime = imagePts + offset.current;
    setPosition(pts);
  }

  function loaded() {
    if (offset.current !== undefined) return;
    const element = video.current!;
    const { source_range: bounds, metadata } = probe;
    // WebView2 may expose either an origin-relative or a non-zero initial media clock.
    const offsetSeconds = element.currentTime - (metadata.start ?? bounds.start);
    const start = bounds.start + offsetSeconds;
    if (!Number.isFinite(start) || start < 0) {
      setIssue('videoEditor.timingUnsupported');
      return;
    }
    offset.current = offsetSeconds;
    if (element.currentTime !== start) seekSource(bounds.start);
    if (!element.seeking) setReady(true);
  }

  function seeked() {
    if (!ready && offset.current !== undefined) setReady(true);
    sync();
  }

  function currentPosition() {
    if (!video.current || offset.current === undefined) return position;
    const bounds = probe.source_range;
    const pts = video.current.currentTime - offset.current;
    return heldEnd.current ?? Math.max(bounds.start, Math.min(bounds.end, pts));
  }

  function sync() {
    window.clearTimeout(cut.current);
    const element = video.current;
    if (!element || offset.current === undefined || element.seeking) return;
    const bounds = probe.source_range;
    const pts = currentPosition();
    setPosition(pts);
    if (element.paused || element.ended || !ranges.length) return;
    const next = ranges.find(range => range.end > pts);
    if (!next) {
      element.pause();
      seekSource(ranges.at(-1)!.end, ranges.at(-1));
    } else if (pts < next.start) {
      seekSource(next.start);
    } else if (next.end < bounds.end && element.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) {
      cut.current = window.setTimeout(sync, Math.max(1, Math.ceil((next.end - pts) * 1000 / element.playbackRate)));
    }
  }

  async function toggle() {
    const element = video.current!;
    if (!element.paused) { element.pause(); return; }
    if (offset.current === undefined || !ranges.length) return;
    const pts = heldEnd.current ?? element.currentTime - offset.current;
    const next = ranges.find(range => range.end > pts) ?? ranges[0];
    if (pts < next.start || pts >= next.end) seekSource(next.start);
    try { await element.play(); }
    catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) setIssue('videoEditor.playbackFailed');
    }
  }

  const total = ranges.reduce((sum, range) => sum + duration(range), 0);
  const playhead = sequenceTime(ranges, position);
  function seek(elapsed: number) {
    if (ranges.length) seekSource(sourceTime(ranges, Math.max(0, Math.min(total, elapsed))),
      elapsed >= total ? ranges.at(-1) : undefined);
  }

  function frame(direction: number) {
    if (!video.current?.paused || offset.current === undefined) return;
    const points = probe.video_frame_pts;
    const pts = heldEnd.current ?? video.current.currentTime - offset.current;
    const epsilon = 0.0000005;
    if (direction > 0) {
      for (const range of ranges) {
        const candidate = points[lowerBound(points, Math.max(pts + epsilon, range.start))];
        if (candidate < range.end) { seekSource(candidate); return; }
      }
    } else {
      for (let i = ranges.length - 1; i >= 0; i -= 1) {
        const range = ranges[i];
        const candidate = points[lowerBound(points, Math.min(pts - epsilon, range.end)) - 1];
        if (candidate >= range.start) { seekSource(candidate); return; }
      }
    }
  }

  function adjustSpeed(value: number) {
    const next = Math.min(4, Math.max(.25, value));
    video.current!.playbackRate = next;
    setSpeed(next);
  }

  function adjustVolume(value: number) {
    const next = Math.round(Math.min(1, Math.max(0, value)) * 100) / 100;
    video.current!.volume = next;
    setVolume(next);
  }

  function toggleMute() {
    video.current!.muted = !video.current!.muted;
    setMuted(video.current!.muted);
  }

  const elementProps = {
    ref: video, onLoadedData: loaded, onError: () => setIssue('videoEditor.playbackFailed'),
    onTimeUpdate: sync, onSeeked: seeked, onPlaying: () => { setPlaying(true); sync(); },
    onPlay: () => setPlaying(true),
    onPause: () => { setPlaying(false); sync(); }, onEnded: () => { setPlaying(false); sync(); },
    onSeeking: () => window.clearTimeout(cut.current), onWaiting: () => window.clearTimeout(cut.current),
    onRateChange: sync,
  };
  return {
    elementProps, position, currentPosition, ready, playing, issue, total, playhead, seek, seekSource, toggle, frame,
    volume, muted, speed, adjustSpeed, adjustVolume, toggleMute, pause: () => video.current?.pause(),
    mediaOffset: offset.current,
  };
}

export function Transport({ player, enabled, fullscreen, toggleFullscreen }: {
  player: ReturnType<typeof useEditedPlayer>;
  enabled: boolean;
  fullscreen: boolean;
  toggleFullscreen: () => void;
}) {
  const { t } = useHubTranslation();
  const { playing, playhead, total, muted, volume, speed } = player;
  const speeds = [...new Set([.25, .5, .75, 1, 1.25, 1.5, 1.75, 2, 3, 4, speed])].sort((a, b) => a - b);
  const playLabel = t(playing ? 'videoEditor.pause' : 'videoEditor.play');
  const muteLabel = t(muted ? 'videoEditor.unmute' : 'videoEditor.mute');
  const screenLabel = t(fullscreen ? 'videoEditor.exitFullscreen' : 'videoEditor.fullscreen');
  return <div className="video-editor-transport">
    <button type="button" aria-label={playLabel} title={playLabel} disabled={!enabled}
      onClick={() => void player.toggle()}>{playing ? 'Ⅱ' : '▶'}</button>
    <span className="video-editor-time">{timeLabel(playhead)}</span>
    <span className="video-editor-length">{t('videoEditor.duration', { duration: timeLabel(total) })}</span>
    <input className="video-editor-seek" type="range" aria-label={t('videoEditor.seek')}
      aria-valuetext={timeLabel(playhead)} min={0} max={total} step="any" value={playhead}
      disabled={!enabled} onChange={event => player.seek(event.currentTarget.valueAsNumber)} />
    <button type="button" aria-label={muteLabel} title={muteLabel} disabled={!enabled} onClick={player.toggleMute}>
      {muted ? '🔇' : '🔊'}
    </button>
    <input className="video-editor-volume" type="range" aria-label={t('videoEditor.volume')}
      aria-valuetext={Math.round(volume * 100) + '%'} min={0} max={1} step={.05} value={volume}
      disabled={!enabled} onChange={event => player.adjustVolume(event.currentTarget.valueAsNumber)} />
    <select aria-label={t('videoEditor.speed')} value={speed} disabled={!enabled}
      onChange={event => player.adjustSpeed(Number(event.currentTarget.value))}>
      {speeds.map(rate => <option key={rate} value={rate}>{rate}×</option>)}
    </select>
    <button type="button" aria-label={screenLabel} title={screenLabel} onClick={toggleFullscreen}>
      {fullscreen ? '▣' : '⛶'}
    </button>
  </div>;
}
