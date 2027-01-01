import type { ExportFormat, ExportMode, ExportSelection, MediaProbe, MediaRange } from './mediaService';
import { duration, fastProjection, formatsFor, joinedRanges, sameRanges } from './timeline';

export type ExportPlan = {
  target: 'whole' | 'segments' | 'marked';
  requested: MediaRange[];
  formats: ExportFormat[];
  error?: 'fastBoundary' | 'fastJoin' | 'fastUnavailable';
  output?: ExportSelection;
  adjusted: boolean;
  duration: number;
};

export function prepareExport(target: ExportPlan['target'], requested: MediaRange[],
  mode: ExportMode, probe: MediaProbe, preferred: string | undefined, original: string | undefined): ExportPlan {
  const unavailable: ExportPlan = { target, requested, formats: [], adjusted: false, duration: 0 };
  if (!requested.length) return unavailable;
  if (!probe.metadata.sha256 || probe.timing || probe.capabilities && (mode === 'exact'
    ? probe.capabilities.frames !== 'ready'
    : !['ready', 'unsupported'].includes(probe.capabilities.fast))) return unavailable;
  const projected = mode === 'fast' ? fastProjection(probe, requested) : { segments: requested };
  if (projected.error) return { ...unavailable, error: projected.error };
  const ranges = joinedRanges(projected.segments);
  const formats = formatsFor(mode, probe, requested);
  const outputFormat = formats.find(item => item.format === preferred)?.format
    ?? formats.find(item => item.format === original)?.format ?? formats[0]?.format;
  if (!outputFormat) return { ...unavailable, error: 'fastUnavailable' };
  return {
    target, requested, formats, output: { ranges, mode, outputFormat,
      formats: [outputFormat, ...formats.map(item => item.format).filter(ext => ext !== outputFormat)] },
    adjusted: !sameRanges(requested, ranges),
    duration: ranges.reduce((sum, range) => sum + duration(range), 0),
  };
}
