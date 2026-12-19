import { useState } from 'react';
import type { ExportMode, MediaProbe, MediaRange } from './mediaService';
import { fastProjection, formatsFor, joinedRanges, sameRanges, type RangeMarks } from './timeline';

const historyLimit = 100;
export type Edit = { mode: ExportMode; segments: MediaRange[] };
export type Selection = { starts: ReadonlySet<number>; anchor: number | undefined };
type Snapshot = Edit & { selection: Selection; marks: RangeMarks; position: number };
type Operation = { before: Snapshot; after: Snapshot };

function copy(state: Snapshot): Snapshot {
  return {
    mode: state.mode,
    segments: state.segments.map(({ start, end }) => ({ start, end })),
    selection: { starts: new Set(state.selection.starts), anchor: state.selection.anchor },
    marks: { ...state.marks },
    position: state.position,
  };
}

function compatibleMode(current: ExportMode, state: Edit, probe: MediaProbe) {
  if (current === 'exact' || state.mode === 'fast' || !state.segments.length) return current;
  // Only test eligibility. A projection must never replace recorded boundaries.
  const check = fastProjection(probe, state.segments);
  if (check.error || !sameRanges(check.segments, state.segments)) return state.mode;
  return formatsFor('fast', probe, state.segments).length
    || sameRanges(joinedRanges(state.segments), [probe.source_range]) ? current : state.mode;
}

export function useEditHistory() {
  const [{ operations, cursor }, setHistory] = useState({ operations: [] as Operation[], cursor: 0 });

  function record(before: Snapshot, after: Snapshot) {
    if (sameRanges(before.segments, after.segments)) return;
    const retained = operations.slice(Math.max(0, cursor - historyLimit + 1), cursor);
    retained.push({ before: copy(before), after: copy(after) });
    setHistory({ operations: retained, cursor: retained.length });
  }

  function step(direction: 'undo' | 'redo', mode: ExportMode, probe: MediaProbe) {
    const back = direction === 'undo';
    const state = back ? operations[cursor - 1]?.before : operations[cursor]?.after;
    if (!state) return;
    const restored = copy(state);
    restored.mode = compatibleMode(mode, state, probe);
    setHistory({ operations, cursor: cursor + (back ? -1 : 1) });
    return restored;
  }

  return { record, step, undo: cursor > 0, redo: cursor < operations.length };
}
