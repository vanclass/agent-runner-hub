import type { IMarker, Terminal } from '@xterm/xterm';

// xterm 6 exposes markers but no scrollback-only row deletion API. Keep the
// private buffer operations here, and use them only with ConPTY scrollback.
const rowWrites = ['set', 'setCell', 'setCellFromCodepoint', 'addCodepointToCell',
  'insertCells', 'deleteCells', 'replaceCells', 'resize', 'fill', 'copyFrom', 'copyCellsFrom'] as const;
type Row = { isWrapped: boolean; getTrimmedLength(): number }
  & Record<typeof rowWrites[number], (...args: unknown[]) => unknown>;
type Buffer = {
  lines: { length: number; get(index: number): Row | undefined; splice(start: number, count: number): void };
  x: number; y: number; ybase: number; ydisp: number; savedY: number;
  scrollTop: number; scrollBottom: number;
};
type BufferService = {
  buffer: Buffer; buffers: { normal: Buffer };
  _onScroll: { fire(position: number): void };
};
type XtermCore = { _bufferService?: BufferService; _selectionService?: { selectionStart?: unknown } };
type RowStart = { buffer: Buffer; marker: IMarker; freeRows: number };
// A page observes loss of attribution, never the current physical row layout.
export type RangeValidity = { readonly valid: boolean };
type RowSpan = {
  buffer: Buffer; marker: IMarker; rows: Row[]; releaseWatches: Set<() => void>;
  validity: { valid: boolean };
};
export type SourceRange = {
  page: Record<string, string>; key: string; start: number; end: number;
  acceptance: number; final: boolean;
};
type Projection = { source: SourceRange; span: RowSpan };

// A write invalidates attribution even if it happens to reproduce identical
// glyphs. Restore the original methods when the row is retired or in scrollback.
function watchRow(row: Row, invalidated: () => void) {
  const previous = rowWrites.map(method => Object.getOwnPropertyDescriptor(row, method));
  for (const method of rowWrites) {
    const write = row[method];
    row[method] = (...args) => {
      invalidated();
      return write.apply(row, args);
    };
  }
  return () => rowWrites.forEach((method, i) => {
    const descriptor = previous[i];
    if (descriptor) Object.defineProperty(row, method, descriptor);
    else Reflect.deleteProperty(row, method);
  });
}

export class RunnerReplayRows {
  private readonly core?: XtermCore;
  private readonly service?: BufferService;
  private normal?: Buffer;
  private readonly retained = new Map<string, Set<Projection>>();
  private readonly possibleReplays = new Set<Projection>();
  private readonly mutable = new Set<RowSpan>();
  private readonly spans = new Set<RowSpan>();
  private readonly guards = new WeakMap<Row, IMarker>();

  get replayStart() {
    let first = Infinity;
    for (const { span } of this.possibleReplays)
      if (!span.marker.isDisposed) first = Math.min(first, span.marker.line);
    return first;
  }

  constructor(private readonly terminal: Terminal) {
    const core = (terminal as unknown as { _core?: XtermCore })._core;
    if (core) {
      this.core = core;
      const service = this.core?._bufferService;
      if (typeof service?.buffers.normal?.lines.splice === 'function' && typeof service._onScroll?.fire === 'function') {
        this.service = service;
        this.normal = service.buffers.normal;
      }
    }
  }

  start(): RowStart | undefined {
    this.checkBuffer();
    const service = this.service;
    if (!service || service.buffer !== service.buffers.normal || !this.terminal.modes.wraparoundMode) return;
    const buffer = service.buffer;
    if (buffer.x !== 0 || buffer.scrollTop !== 0 || buffer.scrollBottom !== this.terminal.rows - 1) return;
    const view = this.terminal.buffer.normal;
    const first = buffer.ybase + buffer.y;
    const cell = view.getNullCell();
    let free = first;
    for (; free < buffer.lines.length; free++) {
      const line = view.getLine(free);
      if (!line || line.isWrapped) break;
      let blank = true;
      for (let col = 0; col < line.length && blank; col++) {
        const value = line.getCell(col, cell);
        blank = !!value && value.isAttributeDefault() && !value.getCode() && value.getWidth() === 1;
      }
      if (!blank) break;
    }
    if (free === first) return;
    const marker = this.terminal.registerMarker();
    if (marker) return { buffer, marker, freeRows: free === buffer.lines.length ? Infinity : free - first };
  }

  private checkBuffer() {
    const normal = this.service?.buffers.normal;
    if (normal === this.normal) return;
    this.clear();
    this.normal = normal;
  }

  finish(start: RowStart, hardLines: number): RowSpan | undefined {
    const { buffer, marker } = start;
    const end = buffer.ybase + buffer.y;
    if (!hardLines || marker.isDisposed || this.service?.buffer !== buffer || buffer.x !== 0
      || end <= marker.line || end - marker.line > start.freeRows
      || buffer.lines.get(end)?.isWrapped !== false) {
      marker.dispose();
      return;
    }
    const rows: Row[] = [];
    for (let i = marker.line; i < end; i++) {
      const row = buffer.lines.get(i);
      if (row) rows.push(row);
    }
    if (rows.length !== end - marker.line || rows[0].isWrapped
      || rows.filter(row => !row.isWrapped).length !== hardLines) {
      marker.dispose();
      return;
    }
    const span: RowSpan = { buffer, marker, rows, releaseWatches: new Set(), validity: { valid: true } };
    this.spans.add(span);
    marker.onDispose(() => {
      span.validity.valid = false;
      this.releaseWatches(span);
      this.spans.delete(span);
    });
    this.watch(span);
    if (!marker.isDisposed) return span;
  }

  private watch(span: RowSpan) {
    const { rows, buffer, marker } = span;
    const mutableRows = rows.slice(Math.max(0, buffer.ybase - marker.line));
    const shared = mutableRows.map(row => this.guards.get(row)).filter(previous => previous !== undefined);
    if (shared.length) {
      for (const previous of shared) previous.dispose();
      marker.dispose();
      return;
    }
    if (mutableRows.some(row => !Object.isExtensible(row) || rowWrites.some(name => typeof row[name] !== 'function'))) {
      marker.dispose();
      return;
    }
    for (const row of mutableRows) {
      const release = watchRow(row, () => marker.dispose());
      this.guards.set(row, marker);
      span.releaseWatches.add(() => { release(); this.guards.delete(row); });
    }
    if (span.releaseWatches.size) this.mutable.add(span);
  }

  // xterm resizes and copies cells synchronously. Only hard-line heads keep
  // their identity across that operation. Never match replacement rows by text.
  resize(cols: number, rows: number, open?: RowStart) {
    for (const span of this.spans) {
      if (this.stillRetained(span)) this.releaseWatches(span);
    }
    // The producer appends to an isolated range. Unlike a shell it will not
    // repaint the cursor line after narrowing. xterm reflows it on request
    // but clamps cursorX, so restore the append point on its new last row.
    const buffer = open?.buffer;
    const append = buffer && this.service?.buffer === buffer && !open.marker.isDisposed
      && buffer.x > 0 && cols !== this.terminal.cols
      && buffer.lines.get(buffer.ybase + buffer.y)?.getTrimmedLength() === buffer.x;
    const previous = this.terminal.options.reflowCursorLine;
    try {
      if (append) this.terminal.options.reflowCursorLine = true;
      this.terminal.resize(cols, rows);
      if (append) {
        const last = buffer.lines.get(buffer.ybase + buffer.y);
        if (last) buffer.x = last.getTrimmedLength();
      }
    } finally {
      if (append) this.terminal.options.reflowCursorLine = previous;
      for (const span of this.spans) this.remap(span);
    }
  }

  private remap(span: RowSpan) {
    const { buffer, marker } = span;
    const rows: Row[] = [];
    let index = marker.line;
    for (const head of span.rows) {
      if (head.isWrapped) continue;
      if (buffer.lines.get(index++) !== head) {
        marker.dispose();
        return;
      }
      rows.push(head);
      while (index < buffer.lines.length && buffer.lines.get(index)?.isWrapped)
        rows.push(buffer.lines.get(index++)!);
    }
    if (!rows.length || index >= buffer.lines.length) {
      marker.dispose();
      return;
    }
    span.rows = rows;
    this.watch(span);
  }

  private releaseWatches(span: RowSpan) {
    for (const release of span.releaseWatches) release();
    span.releaseWatches.clear();
    this.mutable.delete(span);
  }

  private stillRetained(span: RowSpan) {
    const { buffer, marker, rows } = span;
    if (marker.isDisposed) return false;
    if (this.service?.buffers.normal === buffer && rows.every((row, i) => buffer.lines.get(marker.line + i) === row))
      return true;
    marker.dispose();
    return false;
  }

  private covers({ key, start, end }: SourceRange) {
    const sources = this.retained.get(key);
    if (!sources) return false;
    const ranges = [...sources].filter(({ span }) => this.stillRetained(span))
      .map(entry => entry.source).sort((a, b) => a.start - b.start);
    for (const range of ranges) {
      if (range.start > start) break;
      start = Math.max(start, range.end);
      if (start >= end) return true;
    }
    return false;
  }

  settle(source: SourceRange, span: RowSpan, replay: boolean) {
    this.checkBuffer();
    if (!this.stillRetained(span)) return;
    const projection = { source, span };
    if (this.terminal.options.windowsPty?.backend === 'conpty' && replay && this.covers(source)) {
      this.possibleReplays.add(projection);
      span.marker.onDispose(() => this.possibleReplays.delete(projection));
    } else {
      this.retain(projection);
    }
  }

  private retain(projection: Projection) {
    const { key } = projection.source;
    const entries = this.retained.get(key) ?? new Set();
    this.retained.set(key, entries);
    entries.add(projection);
    projection.span.marker.onDispose(() => {
      entries.delete(projection);
      if (!entries.size) this.retained.delete(key);
    });
  }

  parsed(beforeRemoval?: (first: number, end: number, hardLines: number) => boolean) {
    this.checkBuffer();
    for (const span of this.mutable) {
      if (this.stillRetained(span) && span.marker.line + span.rows.length <= span.buffer.ybase)
        this.releaseWatches(span);
    }
    const service = this.service;
    if (!service || !this.possibleReplays.size) return;
    const buffer = service.buffer;
    // Keep history navigation and ongoing selection anchored while the user is
    // reading it. Retry at the next ordered write boundary.
    if (buffer !== service.buffers.normal || buffer.ydisp !== buffer.ybase
      || this.terminal.hasSelection() || this.core?._selectionService?.selectionStart) return;
    let removed = false;
    for (const projection of this.possibleReplays) {
      const { span, source } = projection;
      if (!this.stillRetained(span)) continue;
      const first = span.marker.line;
      const count = span.rows.length;
      const end = first + count;
      if (end > buffer.ybase) continue;
      this.possibleReplays.delete(projection);
      if (span.rows[0].isWrapped || buffer.lines.get(end)?.isWrapped !== false || !this.covers(source)) {
        this.retain(projection);
        continue;
      }
      if (beforeRemoval && !beforeRemoval(first, end, span.rows.filter(row => !row.isWrapped).length)) {
        this.retain(projection);
        continue;
      }
      // This changes history indices only. Leave the live rows and their
      // coordinates intact, including the saved cursor's viewport position.
      buffer.ybase -= count;
      buffer.ydisp -= count;
      buffer.savedY = Math.max(0, buffer.savedY - count);
      buffer.lines.splice(first, count);
      removed = true;
    }
    if (removed) {
      service._onScroll.fire(buffer.ydisp);
      if (this.terminal.element) this.terminal.refresh(0, this.terminal.rows - 1);
    }
  }

  clear() {
    for (const span of this.spans) span.marker.dispose();
  }
}
