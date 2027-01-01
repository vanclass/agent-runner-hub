import { useLayoutEffect, useRef, useState } from 'react';
import { useHubTranslation } from '../i18n';
import { videoAssetUrl, type MediaProbe, type MediaRange } from './mediaService';
import { assetAccess, classifyPlaybackFailure, failureText, mediaEvidence, type PlaybackFailure,
  type PlaybackStage } from './playbackFailure';
import type { Viewport } from './viewport';
import { duration, frameAt, frameClock, lowerBound, sequenceTime, sourceTime, timeLabel } from './timeline';

type SeekTarget = { pts: number; finalRange?: MediaRange };
// One minute for local resource startup and restoration, separate from optional diagnostics.
const recoveryMs = 60_000;
// The single lifecycle of the replaceable <video> resources. Editing state stays in EditedVideo.
type Playback = { phase: 'loading' } | { phase: 'ready' }
  | { phase: 'recovering'; attempt: 'automatic' | 'manual' } | { phase: 'failed'; failure: PlaybackFailure };

export function useEditedPlayer(assetKey: string, probe: MediaProbe, ranges: readonly MediaRange[], busy: boolean) {
  const video = useRef<HTMLVideoElement>(null);
  const [loop, setLoop] = useState(false);
  const offset = useRef<number>();
  // The first validated media-clock offset is reused when only the player resource is reloaded.
  const validatedOffset = useRef<number>();
  const heldEnd = useRef<number>();
  const cut = useRef<number>();
  // Scrubbing keeps at most one seek in flight plus the latest destination; discrete seeks clear it.
  const pendingScrub = useRef<SeekTarget>();
  const requested = useRef<{ pts: number; clock: number }>();
  const presented = useRef<number>();
  const frameCallback = useRef<number>();
  // Each failure or reload starts a new generation so late events and probes cannot act on it.
  const generation = useRef(0);
  const classifying = useRef<AbortController>();
  const [checkingFailure, setCheckingFailure] = useState(false);
  const restore = useRef<SeekTarget>();
  const deadline = useRef<number>();
  const [resource, setResource] = useState(0);
  const cancelHold = useRef<() => void>();
  const everReady = useRef(false);
  // One automatic attempt; restored only after user-driven playback or seeking succeeds again.
  const automaticRecovery = useRef(true);
  const deferredRecovery = useRef(false);
  // While the seek bar is held, passing the sequence end must not end playback.
  const scrubbing = useRef(false);
  const latestRelease = useRef<(resume: boolean) => void>();
  const busyNow = useRef(busy);
  busyNow.current = busy;
  const [position, setPosition] = useState(probe.source_range.start);
  const [playback, setPlayback] = useState<Playback>({ phase: 'loading' });
  const lifecycle = useRef<Playback>(playback);
  const [playing, setPlaying] = useState(false);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [speed, setSpeed] = useState(1);

  useLayoutEffect(() => {
    const element = video.current!;
    const run = generation.current;
    if (lifecycle.current.phase === 'recovering') {
      deadline.current = window.setTimeout(() => {
        if (generation.current !== run || lifecycle.current.phase !== 'recovering') return;
        const evidence = mediaEvidence(element, 'recovery', everReady.current, restore.current?.pts,
          offset.current, offset.current === undefined ? 'Reload timed out' : 'Restoration seek timed out');
        generation.current += 1;
        stopObserving(element);
        transition({ phase: 'failed', failure: classifyPlaybackFailure(evidence, { state: 'unknown' }) });
        element.pause();
        element.removeAttribute('src');
        element.load();
      }, recoveryMs);
    }
    observeFrame(element);
    element.src = videoAssetUrl(assetKey);
    return () => {
      generation.current += 1;
      classifying.current?.abort();
      stopObserving(element);
      classifying.current = undefined;
      cancelHold.current?.();
      window.clearTimeout(deadline.current);
      window.clearTimeout(cut.current);
      offset.current = undefined;
      pendingScrub.current = undefined;
      element.pause();
      element.removeAttribute('src');
      element.load();
    };
  }, [assetKey, resource]);

  useLayoutEffect(() => {
    if (busy) {
      cancelHold.current?.();
      window.clearTimeout(cut.current);
      video.current?.pause();
      setPlaying(false);
    } else if (deferredRecovery.current) {
      deferredRecovery.current = false;
      reload('automatic');
    }
  }, [busy]);

  function transition(next: Playback) {
    lifecycle.current = next;
    setPlayback(next);
  }

  // Discrete navigation and edits supersede pending scrubbing and seek immediately.
  function seekSource(pts: number, finalRange?: MediaRange) {
    if (offset.current === undefined) return;
    pendingScrub.current = undefined;
    if (classifying.current) restore.current = { pts, finalRange };
    applySeek({ pts, finalRange });
  }

  function stopObserving(element: HTMLVideoElement) {
    if (frameCallback.current !== undefined) element.cancelVideoFrameCallback(frameCallback.current);
    frameCallback.current = presented.current = undefined;
  }

  function observeFrame(element: HTMLVideoElement) {
    stopObserving(element);
    if (!element.requestVideoFrameCallback) return;
    const record: VideoFrameRequestCallback = (_, metadata) => {
      if (video.current !== element) return;
      presented.current = metadata.mediaTime;
      frameCallback.current = element.requestVideoFrameCallback(record);
    };
    frameCallback.current = element.requestVideoFrameCallback(record);
  }

  function applySeek({ pts, finalRange }: SeekTarget) {
    const exclusiveEnd = finalRange && pts < probe.source_range.end;
    heldEnd.current = exclusiveEnd ? pts : undefined;
    const finalFrame = exclusiveEnd ? probe.video_frame_pts[lowerBound(probe.video_frame_pts, pts) - 1] : undefined;
    const imagePts = exclusiveEnd ? Math.max(finalRange.start, finalFrame ?? pts - .000001) : pts;
    observeFrame(video.current!);
    const frames = probe.video_frame_pts;
    const index = lowerBound(frames, imagePts);
    const clock = frames[index] === imagePts
      ? frameClock(frames, index, offset.current!, finalRange?.end ?? probe.source_range.end)
      : imagePts + offset.current!;
    requested.current = { pts, clock };
    video.current!.currentTime = clock;
    setPosition(pts);
  }

  function loaded() {
    if (offset.current !== undefined || classifying.current || lifecycle.current.phase === 'failed') return;
    const element = video.current!;
    const { source_range: bounds, metadata } = probe;
    // WebView2 may expose either an origin-relative or a non-zero initial media clock.
    const offsetSeconds = validatedOffset.current ?? (probe.timing === 'unavailable'
      ? 0 : element.currentTime - (metadata.start ?? bounds.start));
    const start = bounds.start + offsetSeconds;
    if (!Number.isFinite(start) || start < 0) {
      transition({ phase: 'failed', failure: { kind: 'timing', automatic: false,
        diagnostic: { code: 'PREVIEW_TIMING_UNSUPPORTED', phase: 'load', detail: `initial clock ${element.currentTime}` } } });
      return;
    }
    offset.current = validatedOffset.current = offsetSeconds;
    const intent = restore.current;
    // Map the destination and its endpoint semantics together through the committed ranges.
    if (intent) applySeek(target(intent.finalRange ? total : sequenceTime(ranges, intent.pts)));
    else if (element.currentTime !== start) applySeek({ pts: bounds.start });
    if (!element.seeking) settle();
  }

  function settle() {
    window.clearTimeout(deadline.current);
    restore.current = undefined;
    const element = video.current!;
    // A reload resets the rate to the default; restore the user's preview configuration.
    element.playbackRate = speed;
    element.volume = volume;
    element.muted = muted;
    everReady.current = true;
    transition({ phase: 'ready' });
  }

  function seeked() {
    if (video.current?.seeking || classifying.current || deferredRecovery.current || lifecycle.current.phase === 'failed') return;
    const next = pendingScrub.current;
    if (next && offset.current !== undefined) {
      pendingScrub.current = undefined;
      applySeek(next);
      if (video.current!.seeking) return;
    }
    const phase = lifecycle.current.phase;
    if ((phase === 'loading' || phase === 'recovering') && offset.current !== undefined) settle();
    else if (phase === 'ready') automaticRecovery.current = true;
    sync();
  }

  function currentPosition() {
    if (!video.current || offset.current === undefined) return position;
    if (pendingScrub.current) return pendingScrub.current.pts;
    const bounds = probe.source_range;
    const clock = video.current.currentTime;
    if (video.current.paused && requested.current?.clock === clock) return requested.current.pts;
    const pts = clock - offset.current;
    return heldEnd.current ?? Math.max(bounds.start, Math.min(bounds.end, pts));
  }

  function sync() {
    window.clearTimeout(cut.current);
    const element = video.current;
    if (!element || offset.current === undefined || element.seeking || classifying.current
      || lifecycle.current.phase !== 'ready') return;
    const bounds = probe.source_range;
    const pts = currentPosition();
    setPosition(pts);
    if (busyNow.current || element.paused || element.ended || !ranges.length || !total) return;
    const next = ranges.find(range => range.end > pts);
    if (!next) {
      if (scrubbing.current) return;
      if (loop) { seekSource(ranges[0].start); return; }
      element.pause();
      seekSource(ranges.at(-1)!.end, ranges.at(-1));
    } else if (pts < next.start) {
      seekSource(next.start);
    } else if (next.end < bounds.end && element.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) {
      cut.current = window.setTimeout(sync, Math.max(1, Math.ceil((next.end - pts) * 1000 / element.playbackRate)));
    }
  }

  latestRelease.current = scrubReleased;

  async function toggle() {
    const element = video.current!;
    if (!element.paused) { element.pause(); return; }
    if (offset.current === undefined || !ranges.length) return;
    const pending = pendingScrub.current;
    const pts = intendedPts();
    const next = ranges.find(range => range.end > pts) ?? ranges[0];
    if (pts < next.start || pts >= next.end) seekSource(next.start);
    else if (pending) seekSource(pending.pts, pending.finalRange);
    const run = generation.current;
    try { await element.play(); }
    catch (error) {
      // AbortError means a newer pause, seek or load superseded this request.
      const name = error instanceof DOMException ? error.name : String(error);
      if (name !== 'AbortError' && run === generation.current) void fail('play', name);
    }
  }

  const total = ranges.reduce((sum, range) => sum + duration(range), 0);
  const playhead = sequenceTime(ranges, position);
  function target(elapsed: number): SeekTarget {
    return { pts: sourceTime(ranges, Math.max(0, Math.min(total, elapsed))),
      finalRange: elapsed >= total ? ranges.at(-1) : undefined };
  }

  function seek(elapsed: number) {
    if (!ranges.length) return;
    const next = target(elapsed);
    seekSource(next.pts, next.finalRange);
  }

  // Continuous seek-bar input: seek now when idle, otherwise replace the single pending destination.
  function scrub(elapsed: number) {
    const element = video.current;
    if (!ranges.length || !element || offset.current === undefined) return;
    const next = target(elapsed);
    if (classifying.current) restore.current = next;
    if (!element.seeking) {
      pendingScrub.current = undefined;
      applySeek(next);
      return;
    }
    pendingScrub.current = next;
    setPosition(next.pts);
  }

  function holdScrub() {
    if (scrubbing.current) return;
    scrubbing.current = true;
    const resume = video.current?.paused === false;
    const release = () => {
      cancelHold.current?.();
      latestRelease.current?.(resume);
    };
    cancelHold.current = () => {
      window.removeEventListener('pointerup', release, true);
      window.removeEventListener('pointercancel', release, true);
      window.removeEventListener('blur', release);
      scrubbing.current = false;
      cancelHold.current = undefined;
    };
    window.addEventListener('pointerup', release, true);
    window.addEventListener('pointercancel', release, true);
    window.addEventListener('blur', release);
  }

  // The browser may end playback while a held drag passes the media end; keep the user's
  // playing state unless the release itself rests on the sequence end.
  function scrubReleased(resume: boolean) {
    sync();
    const element = video.current;
    if (!resume || !element?.paused || lifecycle.current.phase !== 'ready' || busyNow.current
      || offset.current === undefined || heldEnd.current !== undefined) return;
    const pts = intendedPts();
    if (ranges.some(range => range.start <= pts && pts < range.end)) void toggle();
  }

  function intendedPts() {
    return pendingScrub.current?.pts ?? heldEnd.current ?? video.current!.currentTime - offset.current!;
  }

  function frame(direction: number) {
    if (!video.current?.paused || offset.current === undefined) return;
    const points = probe.video_frame_pts;
    const element = video.current;
    const pending = pendingScrub.current;
    // While seeking, step from the newest destination. Once presented, the frame
    // timestamp takes precedence over a quantized element clock.
    const media = presented.current;
    const pts = pending?.pts ?? (element.seeking ? requested.current?.pts : undefined)
      ?? (media === undefined ? currentPosition() : media - offset.current);
    const end = pending ? pending.finalRange : heldEnd.current;
    const index = end !== undefined ? lowerBound(points, intendedPts()) - 1
      : frameAt(points, Math.round(pts * 1_000_000) / 1_000_000);
    if (direction > 0) {
      for (const range of ranges) {
        const candidate = points[Math.max(index + 1, lowerBound(points, range.start))];
        if (candidate < range.end) { seekSource(candidate); return; }
      }
    } else {
      for (let i = ranges.length - 1; i >= 0; i -= 1) {
        const range = ranges[i];
        const candidate = points[Math.min(index, lowerBound(points, range.end)) - 1];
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

  // A genuine failure stops obsolete playback and seek work, keeps the intended position and
  // classifies the failure before any bounded automatic recovery.
  function seekIntent(): SeekTarget {
    return pendingScrub.current ?? { pts: video.current?.seeking && requested.current ? requested.current.pts : currentPosition(),
      finalRange: heldEnd.current === undefined ? undefined : ranges.at(-1) };
  }

  async function fail(stage: PlaybackStage, rejection?: string) {
    const element = video.current;
    const phase = lifecycle.current.phase;
    if (!element || phase === 'failed' || classifying.current || deferredRecovery.current) return;
    const recovering = phase === 'recovering';
    const evidence = mediaEvidence(element, recovering ? 'recovery' : stage, everReady.current,
      pendingScrub.current?.pts ?? requested.current?.pts, offset.current, rejection);
    restore.current ??= seekIntent();
    stopObserving(element);
    const run = generation.current += 1;
    const controller = classifying.current = new AbortController();
    setCheckingFailure(true);
    window.clearTimeout(deadline.current);
    cancelHold.current?.();
    window.clearTimeout(cut.current);
    pendingScrub.current = undefined;
    element.pause();
    setPlaying(false);
    const access = await assetAccess(videoAssetUrl(assetKey), controller);
    if (generation.current !== run) return;
    classifying.current = undefined;
    setCheckingFailure(false);
    const failure = classifyPlaybackFailure(evidence, access);
    if (recovering || !failure.automatic || !automaticRecovery.current) {
      transition({ phase: 'failed', failure });
      return;
    }
    automaticRecovery.current = false;
    if (!busyNow.current) reload('automatic');
    else {
      // Opening, choosing a destination and closing keep priority; recovery starts after they settle.
      deferredRecovery.current = true;
      transition({ phase: 'recovering', attempt: 'automatic' });
    }
  }

  function failureStage(): PlaybackStage {
    if (!everReady.current) return 'load';
    return video.current?.seeking || pendingScrub.current ? 'seek' : 'playback';
  }

  // Reinitializes only the media resource from the same authorized asset key.
  function reload(attempt: 'automatic' | 'manual') {
    const element = video.current;
    if (!element) return;
    restore.current ??= seekIntent();
    requested.current = undefined;
    generation.current += 1;
    classifying.current?.abort();
    classifying.current = undefined;
    window.clearTimeout(cut.current);
    pendingScrub.current = undefined;
    offset.current = undefined;
    heldEnd.current = undefined;
    setPlaying(false);
    transition({ phase: 'recovering', attempt });
    // Remount only the video. Queued media events belong to the retired DOM node.
    setResource(value => value + 1);
  }

  const failure = playback.phase === 'failed' ? playback.failure : undefined;
  const canRetry = failure?.kind === 'interrupted' || failure?.kind === 'unavailable';
  function retry() {
    if (lifecycle.current.phase === 'failed' && canRetry && !busyNow.current) reload('manual');
  }

  const elementProps = {
    ref: video, onLoadedData: loaded, onError: () => void fail(failureStage()),
    onTimeUpdate: sync, onSeeked: seeked, onPlaying: () => {
      if (busyNow.current || video.current?.paused) return;
      setPlaying(true);
      if (lifecycle.current.phase === 'ready') automaticRecovery.current = true;
      sync();
    },
    onPlay: () => {
      if (busyNow.current) video.current?.pause();
      else if (!video.current?.paused) setPlaying(true);
    },
    onPause: () => { setPlaying(false); sync(); }, onEnded: () => {
      setPlaying(false);
      sync();
      if (loop && !busyNow.current && ranges.length) { seekSource(ranges[0].start); void toggle(); }
    },
    onSeeking: () => window.clearTimeout(cut.current), onWaiting: () => window.clearTimeout(cut.current),
    onRateChange: sync,
  };
  return {
    elementProps, resource, loop, setLoop, position, currentPosition, ready: playback.phase === 'ready', playing,
    issue: failure && failureText[failure.kind], failure, canRetry, retry,
    recovering: playback.phase === 'recovering',
    total, playhead, seek, scrub, holdScrub, seekSource, toggle, frame,
    checkingFailure,
    restorePosition(pts: number, last?: MediaRange) {
      cancelHold.current?.();
      window.clearTimeout(cut.current);
      video.current?.pause();
      seekSource(pts, last?.end === pts ? last : undefined);
    },
    volume, muted, speed, adjustSpeed, adjustVolume, toggleMute, pause: () => video.current?.pause(),
    mediaOffset: offset.current,
  };
}

export function playbackRates(speed: number) {
  return [...new Set([.25, .5, .75, 1, 1.25, 1.5, 1.75, 2, 3, 4, speed])].sort((a, b) => a - b);
}

export function Transport({ player, viewport, enabled, fullscreen, toggleFullscreen }: {
  viewport: Viewport;
  player: ReturnType<typeof useEditedPlayer>;
  enabled: boolean;
  fullscreen: boolean;
  toggleFullscreen: () => void;
}) {
  const { t } = useHubTranslation();
  const { playing, playhead, total, muted, volume, speed } = player;
  const speeds = playbackRates(speed);
  const playLabel = t(playing ? 'videoEditor.pause' : 'videoEditor.play');
  const muteLabel = t(muted ? 'videoEditor.unmute' : 'videoEditor.mute');
  const screenLabel = t(fullscreen ? 'videoEditor.exitFullscreen' : 'videoEditor.fullscreen');
  return <div className="video-editor-transport">
    <button type="button" aria-label={playLabel} title={playLabel} disabled={!enabled}
      onClick={() => void player.toggle()}>{playing ? 'Ⅱ' : '▶'}</button>
    <span className="video-editor-time">{timeLabel(playhead)} / {timeLabel(total)}</span>
    <div className="video-editor-navigator">
      {viewport.span < total && <span aria-hidden="true" style={{
        left: 100 * viewport.start / total + '%', width: 100 * viewport.span / total + '%',
      }} />}
      <input className="video-editor-seek" type="range" aria-label={t('videoEditor.seek')}
        aria-valuetext={timeLabel(playhead)} min={0} max={total} step="any" value={playhead}
        disabled={!enabled || !total} onPointerDown={event => { if (event.isPrimary) player.holdScrub(); }}
        onChange={event => {
          const time = event.currentTarget.valueAsNumber;
          viewport.reveal(time);
          player.scrub(time);
        }} />
    </div>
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
