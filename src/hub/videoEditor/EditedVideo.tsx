import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import { HubContextMenu, type ContextMenuAnchor, type ContextMenuItem } from '../HubContextMenu';
import { useHubTranslation } from '../i18n';
import { ExportControls } from './ExportControls';
import { prepareExport, type ExportPlan } from './exportPlan';
import type { ExportSelection, MediaRange } from './mediaService';
import type { SelectedVideo } from './inspection';
import { useViewport } from './viewport';
import { Transport, useEditedPlayer } from './player';
import { PreviewLoading, type PreviewActivity } from './PreviewLoading';
import { editorCommand, nativeInput, playbackShortcut, selectionKeys, type EditKey } from './shortcuts';
import { useEditHistory, type Edit, type Selection } from './editHistory';
import { TimelineView, type TimelineTarget } from './TimelineView';
import { contiguousSelection, duration, fastProjection, formatsFor, joinedRanges,
  markPoint, type RangeMarks, resolveRange,
  sameRanges, sequenceTime, splitPoint, timeLabel } from './timeline';

type Menu = { anchor: ContextMenuAnchor; target: TimelineTarget };

function TimelineMenu({ menu, plan, actions, dismiss }: {
  menu: Menu; plan: ExportPlan; actions: ContextMenuItem[]; dismiss: () => void;
}) {
  const { t } = useHubTranslation();
  const [openedPlan] = useState(plan);
  const dismissed = useRef(false);
  function dismissOnce() {
    if (dismissed.current) return;
    dismissed.current = true;
    dismiss();
  }
  const valid = openedPlan === plan && actions.length > 0;
  useEffect(() => {
    if (!valid) {
      dismissOnce();
      menu.anchor.invoker.focus({ preventScroll: true });
    }
  }, [valid, dismiss, menu]);
  return valid ? <HubContextMenu anchor={menu.anchor} label={t('videoEditor.timeline')}
    modal={menu.anchor.invoker.closest('dialog')} groups={[actions]} onDismiss={dismissOnce} /> : null;
}

type EditIssue = 'fastBoundary' | 'fastJoin' | 'fastUnavailable';

export function EditedVideo({ source, visible, busy, activity, fullscreen, toggleFullscreen, feedback, save,
  dismissEdit, editKey, requestFrames, onDuration, previewSettled, autoplay }: {
  autoplay: boolean;
  previewSettled: (assetKey: string) => void;
  requestFrames: () => void;
  onDuration: (assetKey: string, seconds: number) => void;
  editKey: Ref<EditKey>;
  dismissEdit: Ref<(() => void) | null>;
  source: SelectedVideo;
  visible: boolean;
  busy: boolean;
  activity?: PreviewActivity | null;
  fullscreen: boolean;
  toggleFullscreen: () => void;
  feedback: ReactNode;
  save: (assetKey: string, selection: ExportSelection) => void;
}) {
  const { t } = useHubTranslation();
  const { probe } = source;
  const [initialRange, setInitialRange] = useState(probe.source_range);
  const history = useEditHistory();
  const [{ mode, segments }, setEdit] = useState<Edit>({ mode: 'fast', segments: [probe.source_range] });
  const [selection, setSelection] = useState<Selection>({
    starts: new Set([probe.source_range.start]), anchor: probe.source_range.start,
  });
  if (initialRange !== probe.source_range) {
    // Only the untouched playback interval can change before the first verified edit.
    const previous = initialRange;
    setInitialRange(probe.source_range);
    if (segments.length === 1 && segments[0] === previous) {
      setEdit({ mode, segments: [probe.source_range] });
      if (previous.start !== probe.source_range.start && selection.starts.has(previous.start)) {
        setSelection({ starts: new Set([probe.source_range.start]), anchor: probe.source_range.start });
      }
    }
  }
  const [menu, setMenu] = useState<Menu>();
  const [rawMarks, setMarks] = useState<RangeMarks>({});
  const [requestedFormat, setFormat] = useState<string>();
  const [proposal, setPending] = useState<Edit | { plan: ExportPlan }>();
  const pending = proposal && !('plan' in proposal) ? proposal : undefined;
  const review = proposal && 'plan' in proposal ? proposal.plan : undefined;
  const [issue, setIssue] = useState<EditIssue>();
  const workspace = useRef<HTMLDivElement>(null);
  useEffect(() => { workspace.current?.focus(); }, []);
  useLayoutEffect(() => {
    if (!visible) setMenu(undefined);
  }, [visible]);
  useEffect(() => {
    const focused = document.activeElement;
    if (fullscreen && (!focused?.closest('.video-editor') || focused.classList.contains('settings-close'))) {
      workspace.current?.focus();
    }
  }, [fullscreen]);

  const joined = useMemo(() => joinedRanges(segments), [segments]);
  const player = useEditedPlayer(source.assetKey, probe, joined, busy);
  const viewport = useViewport(player.total, player.playhead);
  const startPlayback = useRef(autoplay);
  useEffect(() => {
    if (startPlayback.current && player.ready && !busy && visible) {
      startPlayback.current = false;
      void player.toggle();
    }
  }, [player.ready, busy, visible]);
  useEffect(() => {
    if (probe.capabilities && !source.previewSettled && (player.ready || player.issue)) {
      previewSettled(source.assetKey);
    }
  }, [player.ready, player.issue, source, previewSettled]);
  const previewActivity = activity === undefined && !player.ready && !player.issue
    ? { message: t(player.recovering ? 'videoEditor.recovering' : 'videoEditor.opening') } : activity ?? undefined;
  const points = useMemo(() => mode === 'fast' ? probe.fast?.boundaries.map(edge => edge.time) ?? []
    : probe.video_frame_pts, [mode, probe]);
  const enabled = player.ready && !player.issue && !busy && !proposal;
  const playable = enabled && !!segments.length;
  const editable = !probe.capabilities || (mode === 'fast'
    ? ['ready', 'unsupported'].includes(probe.capabilities.fast)
    : probe.capabilities.frames === 'ready');
  const original = source.name.split('.').at(-1)?.toLowerCase();
  const whole = useMemo(() => prepareExport('whole', joined, mode, probe, requestedFormat, original),
    [joined, mode, probe, requestedFormat, original]);
  const splitIndex = segments.findIndex(range => range.start <= player.position && player.position < range.end);
  const split = splitIndex < 0 ? undefined : splitPoint(points, segments[splitIndex], player.position);
  const merge = contiguousSelection(segments, selection.starts);

  const marked = rawMarks.start !== undefined || rawMarks.end !== undefined;
  const marks = useMemo(() => {
    if (mode !== 'exact' || !points.length) return rawMarks;
    const snap = (point?: number) => point === undefined ? undefined : markPoint(point, joined, points);
    return { start: snap(rawMarks.start), end: snap(rawMarks.end) };
  }, [mode, rawMarks, joined, points]);
  const resolved = useMemo(() => resolveRange(segments, marks), [segments, marks]);
  const selected = useMemo(() => {
    const ranges = marked ? resolved?.ranges ?? []
      : joinedRanges(segments.filter(segment => selection.starts.has(segment.start)));
    return prepareExport(marked ? 'marked' : 'segments', ranges, mode, probe, requestedFormat, original);
  }, [marked, resolved, segments, selection, mode, probe, requestedFormat, original]);
  const start = marks.start === undefined ? undefined : sequenceTime(joined, marks.start);
  const end = marks.end === undefined ? undefined : sequenceTime(joined, marks.end);
  const canMark = playable && editable && (mode === 'fast' || !!probe.video_frame_pts.length);

  const historyEnabled = visible && enabled && !player.checkingFailure;
  function restore(direction: 'undo' | 'redo') {
    if (!historyEnabled) return;
    const state = history.step(direction, mode, probe);
    if (!state) return;
    setMenu(undefined);
    setIssue(undefined);
    if (mode !== state.mode) setFormat(undefined);
    setEdit({ mode: state.mode, segments: state.segments });
    setMarks(state.marks);
    setSelection(state.selection);
    player.restorePosition(state.position, state.segments.at(-1));
    workspace.current?.focus({ preventScroll: true });
  }

  useImperativeHandle(editKey, () => (event, command) => {
    const key = event.key.toLowerCase();
    if (menu || proposal) {
      if (command || key === 'f') event.preventDefault();
      return;
    }
    if (command === 'open') return;
    if (!command && (event.target as HTMLElement).closest('select')) return;
    if (command) {
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      if (command === 'undo' || command === 'redo') restore(command);
      else if (command === 'merge') { if (playable) mergeSegments(); }
      else requestExport(command === 'save' ? whole : selected);
    } else if (!event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey
      && ['s', 'delete', 'i', 'o'].includes(key)) {
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat || !playable || !editable) return;
      if (key === 's') splitSegment();
      else if (key === 'delete' && marked) deleteRange();
      else if (key === 'delete') remove();
      else mark(key === 'i' ? 'start' : 'end');
    } else if (playable) {
      if (viewport.shortcut(event)) return;
      if (!event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey
        && (key === ',' || key === '.') && probe.capabilities?.frames !== undefined
        && probe.capabilities.frames !== 'ready') {
        event.preventDefault();
        if (!event.repeat) requestFrames();
      } else playbackShortcut(event, player, segments, viewport.reveal);
    }
  });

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
    if (proposal) return () => { if (!busy) cancelProposal(); };
    if (!marked) return null;
    return clearMarks;
  });

  function requestExport(plan: ExportPlan) {
    if (busy || proposal || !plan.output) return;
    setIssue(undefined);
    if (plan.adjusted) {
      player.pause();
      setPending({ plan });
    } else save(source.assetKey, plan.output);
  }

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

  function apply(next: Edit, selected?: Selection, splitPosition?: number) {
    if (document.activeElement?.closest('.video-editor-proposal')) workspace.current?.focus();
    const restoreSegmentFocus = document.activeElement?.closest('.video-editor-track');
    player.pause();
    const nextSegments = next.segments;
    const switching = next.mode !== mode;
    if (switching) {
      setFormat(undefined);
      if (sameRanges(segments, nextSegments)) {
        setEdit({ mode: next.mode, segments });
        return;
      }
    }
    const selectedRanges = segments.filter(range => selection.starts.has(range.start));
    const starts = new Set(nextSegments.filter(range => selectedRanges.some(previous =>
      range.start < previous.end && range.end > previous.start)).map(range => range.start));
    const position = player.currentPosition();
    const following = nextSegments.find(range => range.end > position);
    const final = following ? undefined : nextSegments.at(-1);
    const destination = splitPosition ?? (following ? Math.max(position, following.start) : final?.end ?? position);
    let nextMarks: RangeMarks = {};
    if (switching) {
      // A removed split must never expand a partial selection into the merged segment.
      const retainedSelection = joinedRanges(selectedRanges);
      for (const range of nextSegments) {
        if (!retainedSelection.some(old => old.start <= range.start && range.end <= old.end)) starts.delete(range.start);
      }
      const retained = (point?: number) => point !== undefined
        && nextSegments.some(range => range.start <= point && point <= range.end) ? point : undefined;
      const surviving = { start: retained(marks.start), end: retained(marks.end) };
      if (marked && surviving.start === undefined && surviving.end === undefined) starts.clear();
      nextMarks = surviving;
    } else {
      if (!starts.size && nextSegments.length) starts.add((following ?? nextSegments.at(-1)!).start);
    }
    const nextSelection = selected ?? { starts, anchor: starts.values().next().value };
    if (splitPosition !== undefined || final || destination !== position) player.seekSource(destination, final);
    history.record({ mode, segments, selection, marks: rawMarks, position },
      { ...next, selection: nextSelection, marks: nextMarks, position: destination });
    setMarks(nextMarks);
    setSelection(nextSelection);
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
    apply({ mode, segments: next }, { starts: new Set([split]), anchor: split }, split);
  }

  function mergeSegments() {
    if (!merge) return;
    const start = merge[0].start;
    const next = segments.flatMap(range => range.start === start ? [{ start, end: merge.at(-1)!.end }]
      : selection.starts.has(range.start) ? [] : [range]);
    apply({ mode, segments: next }, { starts: new Set([start]), anchor: start });
  }

  function deleteRange() {
    if (playable && resolved) propose({ mode, segments: resolved.remaining });
  }

  function menuActions(target: TimelineTarget): ContextMenuItem[] {
    if (!playable || !editable) return [];
    if (typeof target === 'object') return target.split === split
      ? [{ id: 'split', label: t('videoEditor.split'), select: splitSegment }] : [];
    if (target === 'marked') return resolved && selected.target === 'marked' ? [
      { id: 'export', label: t('videoEditor.menuExportRange'), disabled: !selected.output,
        select: () => requestExport(selected) },
      { id: 'delete', label: t('videoEditor.deleteRange'), select: deleteRange },
      { id: 'clear', label: t('videoEditor.menuClearRange'), select: clearMarks },
    ] : [];
    return [
      { id: 'export', label: t('videoEditor.menuExportSelection'), disabled: marked || !selected.output,
        select: () => requestExport(selected) },
      { id: 'merge', label: t('videoEditor.merge'), disabled: !merge, select: mergeSegments },
      { id: 'delete', label: t('videoEditor.remove'), disabled: marked || !selection.starts.size, select: remove },
    ];
  }

  function sourceIntervals(ranges: readonly MediaRange[]) {
    const label = (pts: number) => timeLabel(pts - probe.source_range.start, true);
    return ranges.map(range => label(range.start) + '–' + label(range.end)).join(', ');
  }

  const proposalRanges = pending ? joinedRanges(pending.segments) : [];
  const currentPlan = review?.target === 'whole' ? whole : selected;
  const reviewCurrent = !!review?.output && !!currentPlan.output && review.target === currentPlan.target
    && review.output.mode === currentPlan.output.mode && review.output.outputFormat === currentPlan.output.outputFormat
    && sameRanges(review.requested, currentPlan.requested) && sameRanges(review.output.ranges, currentPlan.output.ranges);
  const diagnostic = issue ?? whole.error;
  const adjustedMarks = (marks.start !== rawMarks.start || marks.end !== rawMarks.end);
  return <div className="video-editor-workspace" ref={workspace} tabIndex={-1}
    onKeyDownCapture={event => {
      if (menu && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229
        && !nativeInput(event) && editorCommand(event)) event.preventDefault();
    }}>
    <div className="video-editor-stage">
      <video key={player.resource} {...player.elementProps} preload="auto" playsInline crossOrigin="anonymous" aria-label={source.name}
        onDurationChange={event => onDuration(source.assetKey, event.currentTarget.duration)}
        onLoadedMetadata={event => onDuration(source.assetKey, event.currentTarget.duration)}
        hidden={!segments.length} />
      <PreviewLoading activity={previewActivity} />
    </div>
    {player.issue && <div role="alert" className="video-editor-issue video-editor-playback-issue">
      <span>{t(player.issue)}</span>
      {player.canRetry && <button type="button" disabled={busy} onClick={() => {
        // Keep keyboard focus inside the editor when the alert unmounts on recovery.
        workspace.current?.focus();
        player.retry();
      }}>{t('videoEditor.retryPlayback')}</button>}
      {player.failure && <details>
        <summary>{t('videoEditor.details')}</summary>
        <ul><li><strong>{player.failure.diagnostic.code}</strong> · {player.failure.diagnostic.phase}
          {player.failure.diagnostic.detail && <div>{player.failure.diagnostic.detail}</div>}</li></ul>
      </details>}
    </div>}
    <Transport player={player} viewport={viewport} enabled={playable} fullscreen={fullscreen} toggleFullscreen={toggleFullscreen} />
    {visible && menu && <TimelineMenu menu={menu} plan={selected} actions={menuActions(menu.target)}
      dismiss={() => setMenu(undefined)} />}
    <TimelineView visible={visible} assetKey={source.assetKey} frames={probe.video_frame_pts}
      segments={segments} selected={selection.starts} viewport={viewport} fast={mode === 'fast' ? points : undefined}
      mode={mode} openMenu={(anchor, target) => setMenu({ anchor, target })}
      startMark={start} endMark={end}
      position={player.playhead} splitAt={split === undefined || !playable ? undefined : sequenceTime(joined, split)}
      inspectSplit={split === undefined ? undefined : () => {
        player.pause();
        player.seekSource(split);
        return split;
      }}
      disabled={!playable || !player.total} mediaOffset={player.mediaOffset}
      thumbnailsSuspended={!player.ready || !player.total || player.playing || busy}
      select={select} selectSpan={selectSpan} seek={player.seek} />
    {marked && <div className="video-editor-range">
      <span role="status">
        {t('videoEditor.rangeTimes', {
          start: start === undefined ? '—' : timeLabel(start, true),
          end: end === undefined ? '—' : timeLabel(end, true),
        })}
        {start === undefined || end === undefined ? t('videoEditor.incompleteRange')
          : !resolved ? t('videoEditor.invalidRange') : t('videoEditor.rangeDuration', {
            duration: timeLabel(end - start, true),
          })}
      </span>
    </div>}
    {adjustedMarks && <p className="video-editor-note">{t('videoEditor.frameAdjustment', {
      start: rawMarks.start === undefined ? '—' : timeLabel(sequenceTime(joined, rawMarks.start), true),
      end: rawMarks.end === undefined ? '—' : timeLabel(sequenceTime(joined, rawMarks.end), true),
    })}</p>}
    {review?.output && <div className="video-editor-proposal" role="status">
      <span>{t('videoEditor.exportAdjustment', {
        requested: sourceIntervals(review.requested), effective: sourceIntervals(review.output.ranges),
        duration: timeLabel(review.duration, true),
      })}</span>
      <button type="button" disabled={busy || !reviewCurrent} onClick={() => {
        if (reviewCurrent && review.output && !busy) {
          cancelProposal();
          save(source.assetKey, review.output);
        }
      }}>{t('videoEditor.continueExport')}</button>
      <button type="button" autoFocus disabled={busy} onClick={cancelProposal}>{t('videoEditor.cancel')}</button>
    </div>}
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
    {diagnostic && <p role="alert" className="video-editor-issue">{t(`videoEditor.${diagnostic}`)}</p>}
    {selected.error && selected.error !== diagnostic && <p className="video-editor-issue">
      {t(selected.target === 'marked' ? 'videoEditor.exportMarked' : 'videoEditor.exportSelection')}
      {' · '}{t(`videoEditor.${selected.error}`)}
    </p>}
    {mode === 'fast' && !points.length && !!whole.formats.length && !!segments.length &&
      <p className="video-editor-note">{t('videoEditor.fastNoCuts')}</p>}
    {!probe.video_frame_pts.length && (!probe.capabilities || probe.capabilities.frames === 'unsupported') &&
      <p className="video-editor-note">{t('videoEditor.framesUnavailable')}</p>}
    {feedback}
    <div className="video-editor-toolbar">
      <div className="video-editor-guidance">
        {mode === 'fast' && probe.fast?.audio && <span className="video-editor-note">
          {t('videoEditor.fastAudio', { rate: probe.fast.audio.sample_rate,
            milliseconds: Math.ceil(probe.fast.audio.max_packet_duration_seconds * 1000) })}
        </span>}
        <span className="video-editor-selection" aria-disabled={busy || !!proposal || !selected.output}>
          {t(selected.target === 'marked' ? 'videoEditor.exportMarked' : 'videoEditor.exportSelection')}
          {' · '}{selected.output ? '.' + selected.output.outputFormat : '—'} · {selectionKeys}
        </span>
      </div>
      <ExportControls mode={mode} whole={whole} disabled={busy || !!proposal}
        changeMode={next => {
          if (next === 'exact' && probe.capabilities?.frames && probe.capabilities.frames !== 'ready') {
            requestFrames();
            setFormat(undefined);
            setEdit({ mode: next, segments });
          } else if (mode !== next) propose({ mode: next, segments });
        }}
        changeFormat={setFormat} save={() => requestExport(whole)} />
    </div>
  </div>;
}
