import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useHubTranslation } from '../i18n';
import { ExportControls } from './ExportControls';
import { type ExportMode, type ExportSelection, type MediaProbe, type MediaRange } from './mediaService';
import { Transport, useEditedPlayer } from './player';
import { PreviewLoading, type PreviewActivity } from './PreviewLoading';
import { editorShortcut } from './shortcuts';
import { TimelineView } from './TimelineView';
import { contiguousSelection, duration, fastProjection, formatsFor, joinedRanges,
  sameRanges, sequenceTime, splitPoint, timeLabel } from './timeline';

export type SelectedVideo = { assetKey: string; name: string; probe: MediaProbe };
type Edit = { mode: ExportMode; segments: MediaRange[] };
type Selection = { starts: ReadonlySet<number>; anchor: number | undefined };
type EditIssue = 'fastBoundary' | 'fastJoin' | 'fastUnavailable';

export function EditedVideo({ source, busy, activity, fullscreen, toggleFullscreen, tools, feedback, save }: {
  source: SelectedVideo;
  busy: boolean;
  activity?: PreviewActivity | null;
  fullscreen: boolean;
  toggleFullscreen: () => void;
  tools: ReactNode;
  feedback: ReactNode;
  save: (assetKey: string, selection: ExportSelection) => void;
}) {
  const { t } = useHubTranslation();
  const { probe } = source;
  const [{ mode, segments }, setEdit] = useState<Edit>({ mode: 'fast', segments: [probe.source_range] });
  const [selection, setSelection] = useState<Selection>({
    starts: new Set([probe.source_range.start]), anchor: probe.source_range.start,
  });
  const [requestedFormat, setFormat] = useState<string>();
  const [pending, setPending] = useState<Edit>();
  const [issue, setIssue] = useState<EditIssue>();
  const workspace = useRef<HTMLDivElement>(null);
  useEffect(() => { workspace.current?.focus(); }, []);
  useEffect(() => {
    const focused = document.activeElement;
    if (fullscreen && (!focused?.closest('.video-editor') || focused.classList.contains('settings-close'))) {
      workspace.current?.focus();
    }
  }, [fullscreen]);

  const joined = useMemo(() => joinedRanges(segments), [segments]);
  const player = useEditedPlayer(source.assetKey, probe, joined, busy);
  const previewActivity = activity === undefined && !player.ready && !player.issue
    ? { message: t('videoEditor.opening') } : activity ?? undefined;
  const points = useMemo(() => mode === 'fast' ? probe.fast.boundaries.map(edge => edge.time)
    : probe.video_frame_pts, [mode, probe]);
  const enabled = player.ready && !player.issue && !busy && !pending;
  const playable = enabled && !!segments.length;
  const formats = useMemo(() => formatsFor(mode, probe, segments), [mode, probe, segments]);
  const original = source.name.split('.').at(-1)?.toLowerCase();
  const format = formats.find(item => item.format === requestedFormat)?.format
    ?? formats.find(item => item.format === original)?.format ?? formats[0]?.format;
  const splitIndex = segments.findIndex(range => range.start <= player.position && player.position < range.end);
  const split = splitIndex < 0 ? undefined : splitPoint(points, segments[splitIndex], player.position);
  const merge = contiguousSelection(segments, selection.starts);

  function selectSpan(start: number, end: number) {
    setSelection({ starts: new Set(segments.slice(Math.min(start, end), Math.max(start, end) + 1)
      .map(range => range.start)), anchor: segments[start].start });
  }

  function select(index: number, extend: boolean, toggle: boolean) {
    const start = segments[index].start;
    setSelection(current => {
      const anchor = segments.findIndex(range => range.start === current.anchor);
      if (extend && anchor >= 0) {
        const span = segments.slice(Math.min(index, anchor), Math.max(index, anchor) + 1);
        return { starts: new Set(span.map(range => range.start)), anchor: current.anchor };
      }
      const starts = toggle ? new Set(current.starts) : new Set<number>();
      if (starts.has(start)) starts.delete(start);
      else starts.add(start);
      return { starts, anchor: start };
    });
  }

  function apply(next: Edit, selected?: Selection) {
    const restoreSegmentFocus = document.activeElement?.closest('.video-editor-track');
    player.pause();
    const nextSegments = next.segments;
    const selectedRanges = segments.filter(range => selection.starts.has(range.start));
    const starts = new Set(nextSegments.filter(range => selectedRanges.some(previous =>
      range.start < previous.end && range.end > previous.start)).map(range => range.start));
    const following = nextSegments.find(range => range.end > player.position);
    if (following && player.position < following.start) player.seekSource(following.start);
    else if (!following && nextSegments.length) player.seekSource(nextSegments.at(-1)!.end, nextSegments.at(-1));
    if (!starts.size && nextSegments.length) starts.add((following ?? nextSegments.at(-1)!).start);
    setSelection(selected ?? { starts, anchor: starts.values().next().value });
    if (next.mode !== mode) setFormat(undefined);
    setEdit(next);
    setPending(undefined);
    setIssue(undefined);
    if (restoreSegmentFocus || pending) requestAnimationFrame(() => {
      const target = workspace.current?.querySelector<HTMLElement>('.video-editor-track [aria-pressed="true"]');
      (target ?? workspace.current)?.focus();
    });
  }

  function propose(next: Edit) {
    setIssue(undefined);
    if (next.mode === 'exact' || !next.segments.length) { apply(next); return; }
    const projected = fastProjection(probe, next.segments);
    if (projected.error) { setIssue(projected.error); return; }
    const candidate = { mode: next.mode, segments: projected.segments };
    if (!formatsFor('fast', probe, candidate.segments).length && !sameRanges(joinedRanges(next.segments), [probe.source_range])) {
      setIssue('fastUnavailable');
      return;
    }
    if (!sameRanges(next.segments, candidate.segments)) {
      player.pause();
      setPending(candidate);
    } else apply(candidate);
  }

  function remove() {
    if (!selection.starts.size) return;
    propose({ mode, segments: segments.filter(range => !selection.starts.has(range.start)) });
  }

  function splitSegment() {
    if (split === undefined) return;
    const range = segments[splitIndex];
    const next = segments.slice();
    next.splice(splitIndex, 1, { start: range.start, end: split }, { start: split, end: range.end });
    apply({ mode, segments: next }, { starts: new Set([split]), anchor: split });
    player.seekSource(split);
  }

  function mergeSegments() {
    if (!merge) return;
    const start = merge[0].start;
    const next = segments.flatMap(range => range.start === start ? [{ start, end: merge.at(-1)!.end }]
      : selection.starts.has(range.start) ? [] : [range]);
    apply({ mode, segments: next }, { starts: new Set([start]), anchor: start });
  }

  const proposalRanges = pending ? joinedRanges(pending.segments) : [];
  return <div className="video-editor-workspace" ref={workspace} tabIndex={-1}
    onKeyDown={event => { if (playable) editorShortcut(event, player, segments, remove); }}>
    <div className="video-editor-stage">
      <video {...player.elementProps} preload="auto" playsInline crossOrigin="anonymous" aria-label={source.name}
        hidden={!segments.length} />
      <PreviewLoading activity={previewActivity} />
    </div>
    {player.issue && <p role="alert" className="video-editor-issue">{t(player.issue)}</p>}
    <Transport player={player} enabled={playable} fullscreen={fullscreen} toggleFullscreen={toggleFullscreen} />
    <TimelineView assetKey={source.assetKey} segments={segments} selected={selection.starts} total={player.total}
      position={player.playhead} splitAt={split === undefined || !playable ? undefined : sequenceTime(joined, split)}
      inspectSplit={split === undefined ? undefined : () => {
        player.pause();
        player.seekSource(split);
      }}
      disabled={!playable} mediaOffset={player.mediaOffset} thumbnailsSuspended={player.playing || busy}
      select={select} selectSpan={selectSpan} seek={player.seek} />
    {pending && <div className="video-editor-proposal" role="status">
      {t('videoEditor.adjustPreview', {
        duration: timeLabel(proposalRanges.reduce((sum, range) => sum + duration(range), 0)),
        ranges: proposalRanges.map(range => timeLabel(range.start - probe.source_range.start) + '–'
          + timeLabel(range.end - probe.source_range.start)).join(', '),
        cuts: pending.segments.length - proposalRanges.length,
      })}
      <button type="button" autoFocus onClick={() => apply(pending)}>{t('videoEditor.apply')}</button>
      <button type="button" onClick={() => {
        setPending(undefined);
        workspace.current?.focus();
      }}>{t('videoEditor.cancel')}</button>
    </div>}
    {(issue || (mode === 'fast' && segments.length > 0 && !formats.length)) &&
      <p role="alert" className="video-editor-issue">{t(`videoEditor.${issue ?? 'fastUnavailable'}`)}</p>}
    {mode === 'fast' && !points.length && !!formats.length && !!segments.length &&
      <p className="video-editor-note">{t('videoEditor.fastNoCuts')}</p>}
    {!probe.video_frame_pts.length &&
      <p className="video-editor-note">{t('videoEditor.framesUnavailable')}</p>}
    {mode === 'fast' && probe.fast.audio && <p className="video-editor-note">
      {t('videoEditor.fastAudio', { rate: probe.fast.audio.sample_rate,
        milliseconds: Math.ceil(probe.fast.audio.max_packet_duration_seconds * 1000) })}
    </p>}
    {feedback}
    <div className="video-editor-toolbar">
      {tools}
      <div className="video-editor-actions">
        <button type="button" className="video-editor-split" disabled={!playable || split === undefined}
          title={split === undefined ? undefined : t('videoEditor.splitAt', { time: timeLabel(sequenceTime(joined, split), true) })}
          onClick={splitSegment}>{t('videoEditor.split')}</button>
        <button type="button" className="video-editor-remove" disabled={!playable || !selection.starts.size}
          onClick={remove}>{t('videoEditor.remove')}</button>
        <button type="button" disabled={!playable || !merge} onClick={mergeSegments}>{t('videoEditor.merge')}</button>
      </div>
      <ExportControls mode={mode} format={format} formats={formats} disabled={busy || !!pending} canSave={segments.length > 0}
        changeMode={next => { if (mode !== next) propose({ mode: next, segments }); }}
        changeFormat={setFormat} save={() => {
          if (format) save(source.assetKey, { mode, outputFormat: format, ranges: joined });
        }} />
    </div>
  </div>;
}
