import type { MediaRange } from './mediaService';

export function duration(range: MediaRange) {
  return range.end - range.start;
}

export function sequenceTime(ranges: readonly MediaRange[], sourceTime: number) {
  return ranges.reduce((total, range) => total + Math.max(0, Math.min(sourceTime - range.start, duration(range))), 0);
}

export function sourceTime(ranges: readonly MediaRange[], elapsed: number) {
  for (const range of ranges) {
    const length = duration(range);
    if (elapsed < length) return range.start + Math.max(0, elapsed);
    elapsed -= length;
  }
  return ranges.at(-1)?.end ?? 0;
}

export function timeLabel(seconds: number) {
  const ms = Math.round(Math.max(0, seconds) * 1000);
  const minutes = Math.floor(ms / 60_000);
  return [
    String(minutes).padStart(2, '0'),
    String(Math.floor(ms / 1000) % 60).padStart(2, '0'),
  ].join(':') + '.' + String(ms % 1000).padStart(3, '0');
}
