import { useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import { useHubTranslation } from '../i18n';
import { ExportControls } from './ExportControls';
import { type ExportMode, type ExportSelection, type MediaProbe, type MediaRange } from './mediaService';
import { Transport, useEditedPlayer } from './player';
import { PreviewLoading, type PreviewActivity } from './PreviewLoading';
import { editorShortcut } from './shortcuts';
import { TimelineView } from './TimelineView';
import { contiguousSelection, duration, fastProjection, formatsFor, joinedRanges,
  markPoint, type RangeMarks, resolveRange,
  sameRanges, sequenceTime, splitPoint, timeLabel } from './timeline';

export type SelectedVideo = { assetKey: string; name: string; probe: MediaProbe };
type Edit = { mode: ExportMode; segments: MediaRange[] };
type Selection = { starts: ReadonlySet<number>; anchor: number | undefined };
type EditIssue = 'fastBoundary' | 'fastJoin' | 'fastUnavailable';

export function EditedVideo({ source, busy, activity, fullscreen, toggleFullscreen, tools, feedback, save, dismissEdit }: {
  dismissEdit: Ref<(() => void) | null>;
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
  const [marks, setMarks] = useState<RangeMarks>({});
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

  const marked = marks.start !== undefined || marks.end !== undefined;
  const resolved = useMemo(() => resolveRange(segments, marks), [segments, marks]);
  const start = marks.start === undefined ? undefined : sequenceTime(joined, marks.start);
  const end = marks.end === undefined ? undefined : sequenceTime(joined, marks.end);
  const canMark = playable && (mode === 'fast' || !!probe.video_frame_pts.length);

  function mark(edge: keyof RangeMarks) {
    if (!canMark) return;
    const point = markPoint(player.currentPosition(), joined, mode === 'exact' ? points : undefined);
    if (point !== undefined) setMarks(current => ({ ...current, [edge]: point }));
  }

  function clearMarks() {
    if (!playable) return;
    setMarks({});
    workspace.current?.focus();
  }

  function cancelProposal() {
    setPending(undefined);
    workspace.current?.focus();
  }

  useImperativeHandle(dismissEdit, () => {
    if (pending) return () => { if (!busy) cancelProposal(); };
    if (!marked) return null;
    return clearMarks;
  });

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
    if (document.activeElement?.closest('.video-editor-actions')) workspace.current?.focus();
    const restoreSegmentFocus = document.activeElement?.closest('.video-editor-track');
    player.pause();
    const nextSegments = next.segments;
    const selectedRanges = segments.filter(range => selection.starts.has(range.start));
    const starts = new Set(nextSegments.filter(range => selectedRanges.some(previous =>
      range.start < previous.end && range.end > previous.start)).map(range => range.start));
    const position = player.currentPosition();
    const following = nextSegments.find(range => range.end > position);
    if (following && position < following.start) player.seekSource(following.start);
    else if (!following && nextSegments.length) player.seekSource(nextSegments.at(-1)!.end, nextSegments.at(-1));
    if (!starts.size && nextSegments.length) starts.add((following ?? nextSegments.at(-1)!).start);
    setSelection(selected ?? { starts, anchor: starts.values().next().value });
    if (next.mode !== mode) setFormat(undefined);
    setMarks({});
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
    if (marked || !selection.starts.size) return;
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

  function sourceIntervals(ranges: readonly MediaRange[]) {
    const label = (pts: number) => timeLabel(pts - probe.source_range.start, true);
    return ranges.map(range => label(range.start) + '–' + label(range.end)).join(', ');
  }

  const proposalRanges = pending ? joinedRanges(pending.segments) : [];
  return <div className="video-editor-workspace" ref={workspace} tabIndex={-1}
    onKeyDown={event => { if (playable) editorShortcut(event, player, segments, remove, mark); }}>
    <div className="video-editor-stage">
      <video {...player.elementProps} preload="auto" playsInline crossOrigin="anonymous" aria-label={source.name}
        hidden={!segments.length} />
      <PreviewLoading activity={previewActivity} />
    </div>
    {player.issue && <p role="alert" className="video-editor-issue">{t(player.issue)}</p>}
    <Transport player={player} enabled={playable} fullscreen={fullscreen} toggleFullscreen={toggleFullscreen} />
    <TimelineView assetKey={source.assetKey} segments={segments} selected={selection.starts} total={player.total}
      startMark={start} endMark={end}
      position={player.playhead} splitAt={split === undefined || !playable ? undefined : sequenceTime(joined, split)}
      inspectSplit={split === undefined ? undefined : () => {
        player.pause();
        player.seekSource(split);
      }}
      disabled={!playable} mediaOffset={player.mediaOffset} thumbnailsSuspended={player.playing || busy}
      select={select} selectSpan={selectSpan} seek={player.seek} />
    <div className="video-editor-actions video-editor-range">
      <button type="button" disabled={!canMark} onClick={() => mark('start')}>{t('videoEditor.markIn')}</button>
      <button type="button" disabled={!canMark} onClick={() => mark('end')}>{t('videoEditor.markOut')}</button>
      <button type="button" disabled={!playable || !marked} onClick={clearMarks}>
        {t('videoEditor.clearRange')}
      </button>
      <button type="button" disabled={!playable || !resolved}
        onClick={() => { if (resolved) propose({ mode, segments: resolved.remaining }); }}>
        {t('videoEditor.deleteRange')}
      </button>
      <span role="status">
        {marked && t('videoEditor.rangeTimes', {
          start: start === undefined ? '—' : timeLabel(start, true),
          end: end === undefined ? '—' : timeLabel(end, true),
        })}
        {marked && (start === undefined || end === undefined ? t('videoEditor.incompleteRange')
          : !resolved ? t('videoEditor.invalidRange') : t('videoEditor.rangeDuration', {
            duration: timeLabel(end - start, true),
          }))}
      </span>
    </div>
    {pending && <div className="video-editor-proposal" role="status">
      {pending.mode === mode && resolved && <span>
        {t('videoEditor.requestedRemoval', { ranges: sourceIntervals(resolved.ranges) })}
      </span>}
      {t('videoEditor.adjustPreview', {
        duration: timeLabel(proposalRanges.reduce((sum, range) => sum + duration(range), 0), true),
        ranges: sourceIntervals(proposalRanges),
        cuts: pending.segments.length - proposalRanges.length,
      })}
      <button type="button" autoFocus disabled={busy} onClick={() => apply(pending)}>{t('videoEditor.apply')}</button>
      <button type="button" disabled={busy} onClick={cancelProposal}>{t('videoEditor.cancel')}</button>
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
        <button type="button" className="video-editor-remove" disabled={!playable || marked || !selection.starts.size}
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
