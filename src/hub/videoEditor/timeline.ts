import type { ExportMode, MediaProbe, MediaRange } from './mediaService';

export function duration(range: MediaRange) {
  return range.end - range.start;
}

export function sequenceTime(ranges: readonly MediaRange[], sourceTime: number) {
  return ranges.reduce((total, range) => total + Math.max(0, Math.min(sourceTime - range.start, duration(range))), 0);
}

export function sequenceLocation(ranges: readonly MediaRange[], elapsed: number) {
  let start = 0;
  for (const [index, range] of ranges.entries()) {
    const end = start + duration(range);
    if (elapsed < end) return { index, pts: range.start + Math.max(0, elapsed - start) };
    start = end;
  }
  return { index: ranges.length - 1, pts: ranges.at(-1)?.end ?? 0 };
}

export function sourceTime(ranges: readonly MediaRange[], elapsed: number) {
  return sequenceLocation(ranges, elapsed).pts;
}

export type RangeMarks = { start?: number; end?: number };

export function markPoint(position: number, retained: readonly MediaRange[], frames?: readonly number[]) {
  const range = retained.find(item => position < item.end);
  if (!range) return retained.at(-1)?.end;
  if (position <= range.start || !frames) return Math.max(position, range.start);
  const index = lowerBound(frames, position);
  const candidates = [frames[index - 1], frames[index]]
    .filter(point => point >= range.start && point < range.end);
  return candidates.sort((a, b) => Math.abs(a - position) - Math.abs(b - position))[0];
}

export function resolveRange(segments: readonly MediaRange[], { start, end }: RangeMarks) {
  if (start === undefined || end === undefined || end <= start) return;
  const selected: MediaRange[] = [];
  const remaining: MediaRange[] = [];
  for (const segment of segments) {
    const left = Math.max(start, segment.start);
    const right = Math.min(end, segment.end);
    if (right <= left) {
      remaining.push(segment);
      continue;
    }
    selected.push({ start: left, end: right });
    if (segment.start < left) remaining.push({ start: segment.start, end: left });
    if (right < segment.end) remaining.push({ start: right, end: segment.end });
  }
  if (selected.length) return { ranges: joinedRanges(selected), remaining };
}

export function splitDifference(split: number, playback: number) {
  const micros = Math.round(Math.abs(split - playback) * 1_000_000);
  if (!micros) return '0.000';
  const millis = Math.round(micros / 1000);
  const magnitude = millis ? (millis / 1000).toFixed(3) : (micros / 1_000_000).toFixed(6);
  return (split < playback ? '-' : '+') + magnitude;
}

export function timeLabel(seconds: number, precise = false): string {
  if (precise) {
    const micros = Math.round(Math.max(0, seconds) * 1_000_000);
    const tail = micros % 1_000;
    return timeLabel((micros - tail) / 1_000_000) + (tail ? String(tail).padStart(3, '0') : '');
  }
  const ms = Math.round(Math.max(0, seconds) * 1000);
  const minutes = Math.floor(ms / 60_000);
  return [
    String(minutes).padStart(2, '0'),
    String(Math.floor(ms / 1000) % 60).padStart(2, '0'),
  ].join(':') + '.' + String(ms % 1000).padStart(3, '0');
}

// A source frame covers [PTS, next PTS). Keep arbitrary slider times between frames.
export function frameAt(points: readonly number[], pts: number) {
  const index = lowerBound(points, pts);
  return points[index] === pts ? index : index - 1;
}

// Chromium can truncate an integral PTS (8.04 * 1e6) to the preceding tick
// even after a sub-tick adjustment. Use the first interior tick only if it exists.
export function frameClock(points: readonly number[], index: number, offset: number, end: number) {
  const time = points[index] + offset;
  const tick = Math.round(time * 1_000_000);
  const limit = Math.min(end, points[index + 1] ?? end);
  const interior = (tick + 1) / 1_000_000;
  return time * 1_000_000 < tick && interior < limit + offset ? interior : time;
}

export function lowerBound(points: readonly number[], target: number) {
  let left = 0, right = points.length;
  while (left < right) {
    const middle = Math.floor((left + right) / 2);
    if (points[middle] < target) left = middle + 1;
    else right = middle;
  }
  return left;
}

export function splitPoint(points: readonly number[], range: MediaRange, position: number) {
  const index = lowerBound(points, position);
  const first = lowerBound(points, range.start + .0000005);
  const candidates = [Math.max(index, first), index - 1]
    .map(index => points[index]).filter(point => range.start < point && point < range.end);
  return candidates.sort((a, b) => Math.abs(a - position) - Math.abs(b - position) || a - b)[0];
}

export function joinedRanges(segments: readonly MediaRange[], tick: (value: number) => number = value => value) {
  const joined: MediaRange[] = [];
  for (const segment of segments) {
    const last = joined.at(-1);
    if (last && tick(last.end) === tick(segment.start)) last.end = segment.end;
    else joined.push({ ...segment });
  }
  return joined;
}

export function sameRanges(left: readonly MediaRange[], right: readonly MediaRange[]) {
  return left.length === right.length && left.every((range, i) =>
    range.start === right[i].start && range.end === right[i].end);
}

export function formatsFor(mode: ExportMode, probe: MediaProbe, segments: readonly MediaRange[]) {
  if (mode === 'exact') return [{ format: 'mp4', byte_copy: false, stream_copy: false }];
  const whole = sameRanges(joinedRanges(segments), [probe.source_range]);
  return (probe.fast?.formats ?? []).filter(option => option.stream_copy || (whole && option.byte_copy))
    .map(option => ({ ...option, byte_copy: whole && option.byte_copy }));
}

export function contiguousSelection(segments: readonly MediaRange[], selected: ReadonlySet<number>) {
  const ranges = segments.filter(segment => selected.has(segment.start));
  return ranges.length > 1 && joinedRanges(ranges).length === 1 ? ranges : undefined;
}

export function fastProjection(probe: MediaProbe, segments: readonly MediaRange[]) {
  if (!probe.fast) return sameRanges(segments, [probe.source_range])
    ? { segments: segments.slice() } : { error: 'fastUnavailable' } as const;
  const { boundaries, boundary_precision_seconds: precision, decode_join_min_gap_seconds: gap } = probe.fast;
  const tick = (value: number) => Math.round(value / precision);
  const points = boundaries.map(boundary => tick(boundary.time));
  const safePoints = new Set(boundaries.map(boundary => boundary.time));
  const effective: MediaRange[] = [];
  const windows = joinedRanges(segments, tick);
  const whole = sameRanges(windows, [probe.source_range]);
  let previousDts: number | null = null;
  for (const range of windows) {
    if (whole) { effective.push(range); break; }
    const first = boundaries[lowerBound(points, tick(range.start))];
    const last = boundaries[lowerBound(points, tick(range.end) + 1) - 1];
    if (!first || !last || first.time >= last.time) return { error: 'fastBoundary' } as const;
    if (effective.length && (previousDts === null || first.next_video_dts_offset === null
      || first.next_video_dts_offset - previousDts <= gap)) return { error: 'fastJoin' } as const;
    effective.push({ start: first.time, end: last.time });
    previousDts = last.previous_video_dts_offset;
  }
  const marks = segments.slice(1).map(segment => segment.start).filter(point => safePoints.has(point));
  const projected = effective.flatMap(range => {
    const edges = [range.start, ...marks.slice(lowerBound(marks, range.start + precision / 2),
      lowerBound(marks, range.end)), range.end];
    return edges.slice(0, -1).map((start, i) => ({ start, end: edges[i + 1] }));
  });
  return { segments: projected };
}
