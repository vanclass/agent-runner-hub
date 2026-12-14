import type { Terminal } from '@xterm/xterm';
import type { PtyProvenance } from '../../.project-config/managed/web-app-desktop/terminal/bridge';
import { RunnerPtyExtents, type PtyExtentWitness } from './runnerPtyExtents';
import { RunnerReplayRows, type SourceRange } from './runnerReplayRows';

import type { RunnerPages, Cut } from './RunnerPages';

type RowStart = NonNullable<ReturnType<RunnerReplayRows['start']>>;
type RowSpan = NonNullable<ReturnType<RunnerReplayRows['finish']>>;
type Placement = { source: SourceRange; span: RowSpan; replay: boolean };
type OrderedWrite = { witnesses: PtyExtentWitness[]; cursor: number; invalid: boolean;
  committed: Placement[]; awaitingSlash: Placement[]; effects: Effect[]; split: Effect[] };
type Effect = () => void;
type OpenRange = { index: number; source?: SourceRange; start?: RowStart; token: symbol; replay: boolean };
type Batch = { id: number; count: number; open?: OpenRange; placed: Placement[]; cuts: Cut[] };

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function stringMap(value: unknown) {
  return object(value) && Object.values(value).every(item => typeof item === 'string')
    ? Object.keys(value).sort().map(key => [key, value[key]]) : undefined;
}

function ordinal(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function sourceRange(value: unknown, workspace: string): SourceRange | undefined {
  if (!object(value)) return;
  const owner = stringMap(value.owner), binding = stringMap(value.binding);
  const { publication_identity: identity, start_offset: start, end_offset: end,
    final_fragment, acceptance_sequence, journal_sequence } = value;
  if (!owner?.length || !binding || typeof identity !== 'string' || !identity
    || !ordinal(start) || !ordinal(end) || end < start || typeof final_fragment !== 'boolean'
    || !ordinal(acceptance_sequence) || journal_sequence !== null && !ordinal(journal_sequence)) return;
  return { key: JSON.stringify([workspace, owner, binding, identity]), start, end };
}

function decode(body: string): unknown {
  try { return JSON.parse(body); } catch { return undefined; }
}

// The OSC handler observes xterm's execution order. The raw witness only
// qualifies isolation. It cannot independently admit or settle a range.
export class RunnerPtyProvenance {
  private readonly rows: RunnerReplayRows;
  private readonly handler;
  private readonly resize;
  private stream?: PtyProvenance;
  private extents?: RunnerPtyExtents;
  private readonly writes: OrderedWrite[] = [];
  private writer?: string;
  private readonly retired = new Set<string>();
  private lastBatch = 0;
  private batch?: Batch;
  private awaitingSlash: Placement[] = [];

  private split: Effect[] = [];
  private readonly terminator;
  private opening?: () => void;

  constructor(private readonly terminal: Terminal, private readonly pages?: RunnerPages) {
    this.rows = new RunnerReplayRows(terminal);
    this.handler = terminal.parser.registerOscHandler(6975, body => { this.frame(body); return true; });
    // OSC dispatches on ESC. Only the parser's following ST backslash
    // completes the opening, including when it arrives in another write.
    this.terminator = terminal.parser.registerEscHandler({ final: '\\' }, () => {
      const open = this.opening;
      this.opening = undefined;
      if (!open || this.writes[0]?.invalid) return false;
      open();
      return true;
    });
    this.resize = terminal.onResize(() => this.resized());
  }

  begin(value?: PtyProvenance) {
    this.opening = undefined;
    this.discardBatch();
    this.discardSplitCommit();
    this.writer = undefined;
    this.retired.clear();
    this.lastBatch = 0;
    this.stream = value && /^[0-9a-f]{32}$/.test(value.streamId) && value.workspace ? value : undefined;
    this.extents = this.stream && new RunnerPtyExtents();
    this.pages?.begin(this.stream?.streamId);
  }

  write(bytes: Uint8Array, parsed: () => void) {
    if (!this.extents) {
      this.terminal.write(bytes, () => { this.rows.parsed(); parsed(); });
      return;
    }
    const { frames, previousTerminated } = this.extents.scan(bytes);
    const write: OrderedWrite = { witnesses: frames, cursor: 0, invalid: previousTerminated === false,
      committed: [], awaitingSlash: [], effects: [], split: [] };
    this.writes.push(write);
    this.terminal.write(bytes, () => {
      this.writes.shift();
      if (write.invalid || write.cursor !== write.witnesses.length) {
        this.opening = undefined;
        this.pages?.gap();
        this.discardBatch();
        this.discardSplitCommit();
        for (const { span } of [...write.committed, ...write.awaitingSlash]) span.marker.dispose();
      } else {
        const settled = previousTerminated ? this.awaitingSlash.concat(write.committed) : write.committed;
        this.awaitingSlash = write.awaitingSlash;
        if (previousTerminated) for (const effect of this.split) effect();
        this.split = write.split;
        for (const effect of write.effects) effect();
        for (const { source, span, replay } of settled) this.rows.settle(source, span, replay);
      }
      this.rows.parsed();
      parsed();
    });
  }

  parsed() { this.rows.parsed(); }

  // Reflow retires replay placement evidence. Work markers follow the
  // normal buffer and retain their ordered transaction across that resize.
  private resized() {
    const batch = this.batch;
    if (batch) {
      if (batch.open?.start) {
        batch.open.start.marker.dispose();
        batch.open.start = undefined;
      }
      for (const { span } of batch.placed.splice(0)) span.marker.dispose();
    }
    for (const { span } of this.awaitingSlash.splice(0)) span.marker.dispose();
    for (const write of this.writes) {
      for (const { span } of [...write.committed.splice(0), ...write.awaitingSlash.splice(0)]) span.marker.dispose();
    }
    this.rows.clear();
  }

  clear() {
    this.opening = undefined;
    this.discardBatch();
    this.discardSplitCommit();
    for (const write of this.writes) {
      for (const { span } of [...write.committed, ...write.awaitingSlash]) span.marker.dispose();
      write.effects.length = write.split.length = 0;
      write.committed.length = 0;
      write.awaitingSlash.length = 0;
    }
    this.rows.clear();
  }

  dispose() {
    this.clear();
    this.resize.dispose();
    this.handler.dispose();
    this.terminator.dispose();
  }

  private discardBatch() {
    this.batch?.open?.start?.marker.dispose();
    for (const { span } of this.batch?.placed ?? []) span.marker.dispose();
    this.batch = undefined;
  }

  private discardSplitCommit() {
    for (const { span } of this.awaitingSlash) span.marker.dispose();
    this.split = [];
    this.awaitingSlash = [];
  }

  private frame(body: string) {
    const write = this.writes[0];
    const stream = this.stream;
    if (!write || !stream || write.invalid) return;
    const witness = write.witnesses[write.cursor++];
    if (witness?.body !== body) {
      write.invalid = true;
      this.discardBatch();
      return;
    }
    const frame = decode(body);
    if (!object(frame) || frame.v !== 1 || frame.stream_id !== stream.streamId) return;
    const { writer_id: writer, event, batch: id } = frame;
    if (typeof writer !== 'string' || !writer || this.retired.has(writer)) return;
    const effects = witness.splitTerminator ? write.split : write.effects;
    if (event === 'work_ready') {
      const { presentation_stream_id: identity, sequence } = frame;
      if (typeof identity === 'string' && identity && ordinal(sequence))
        effects.push(() => this.pages?.wake(identity, sequence));
      return;
    }
    if (event !== 'coverage' && event !== 'range' && event !== 'end' && event !== 'commit'
      && event !== 'work_start' && event !== 'work_end') return;

    if (writer !== this.writer) {
      if (this.writer) this.retired.add(this.writer);
      this.writer = writer;
      this.lastBatch = 0;
      this.discardBatch();
    }
    if (event === 'coverage') {
      if (frame.status !== 'complete') effects.push(() => this.pages?.gap());
      return;
    }
    if (!ordinal(id) || id <= 0 || id < this.lastBatch) return;
    if (id > this.lastBatch) {
      this.discardBatch();
      this.lastBatch = id;
      if (event === 'range' || event === 'work_start' || event === 'commit')
        this.batch = { id, count: 0, placed: [], cuts: [] };
    }
    const batch = this.batch;
    if (!batch || batch.id !== id) {
      if (event === 'commit') effects.push(() => this.pages?.gap());
      return;
    }

    switch (event) {
      case 'work_start':
      case 'work_end': {
        const { index, boundary_id: boundary, presentation_id: divider } = frame;
        const start = event === 'work_start';
        if (batch.open || !ordinal(index) || index !== batch.count - (start ? 0 : 1)
          || batch.cuts.some(cut => cut.index === index && !!cut.divider === !start)
          || typeof boundary !== 'string' || !boundary ||
          (!start && (typeof divider !== 'string' || !divider))) {
          this.discardBatch();
          return;
        }
        const cut: Cut = { boundary, index, divider: start ? undefined : String(divider) };
        batch.cuts.push(cut);
        const occurrence = frame.occurrence_id;
        if (start && this.pages && typeof occurrence === 'string' && occurrence.trim()
          && this.terminal.buffer.active.type === 'normal') {
          const key = JSON.stringify([stream.streamId, writer, occurrence]);
          this.opening = () => {
            cut.key = key;
            this.pages?.start(key, writer, id);
          };
        }
        break;
      }
      case 'range': {
        const { index, origin, placed } = frame;
        const source = sourceRange(frame.source, stream.workspace);
        if (index !== batch.count || batch.open || (origin !== 'live' && origin !== 'replay')
          || typeof placed !== 'boolean' || (frame.source !== null && !source)) {
          this.discardBatch();
          return;
        }
        batch.count++;
        if (placed) batch.open = { index, source, start: source && source.end > source.start ? this.rows.start() : undefined,
          token: witness.token, replay: origin === 'replay' };
        break;
      }
      case 'end': {
        const open = batch.open;
        if (!open || frame.index !== open.index || open.token !== witness.previous) {
          this.discardBatch();
          return;
        }
        batch.open = undefined;
        if (open.source && open.start) {
          const span = this.rows.finish(open.start, witness.hardLines);
          if (span) batch.placed.push({ source: open.source, span, replay: open.replay });
        }
        break;
      }
      case 'commit':
        if (batch.open || frame.count !== batch.count ||
          (frame.work_count === undefined ? 0 : frame.work_count) !== batch.cuts.length ||
          batch.cuts.some(cut => cut.index >= batch.count)) {
          this.discardBatch();
          effects.push(() => this.pages?.gap());
        }
        else {
          const committed = witness.splitTerminator ? write.awaitingSlash : write.committed;
          committed.push(...batch.placed);
          effects.push(() => this.pages?.commit(writer, id, batch.cuts));
          this.batch = undefined;
        }
        break;
    }
  }
}
