import type { Terminal } from '@xterm/xterm';

// xterm 6 has no public bulk load operation. Only load PageCells' resolved
// text and absolute SGR here. Raw history still needs the terminal parser.
type Attributes = { clone(): Attributes; isBgDefault(): boolean };
type Row = {
  clone(): Row;
  copyFrom(line: Row): void;
  addCodepointToCell(column: number, code: number, width: number): void;
  isWrapped: boolean;
  setCellFromCodepoint(column: number, code: number, width: number, style: Attributes): void;
};
type Core = {
  _inputHandler: { parse(data: string): void; getAttrData(): Attributes; _eraseAttrData(): Attributes };
  unicodeService: { wcwidth(code: number): number; activeVersion: string };
  _bufferService: {
    buffer: {
      lines: { get(i: number): Row; set(i: number, row: Row): void; length: number; maxLength: number };
      getBlankLine(attr: Attributes): Row;
      x: number; y: number; ybase: number; ydisp: number;
    };
    _onScroll: { fire(position: number): void };
  };
};

export async function loadHistoryRows(terminal: Terminal, lines: string[], cancelled: () => boolean) {
  const core = (terminal as unknown as { _core?: Core })._core;
  const service = core?._bufferService;
  const input = core?._inputHandler;
  const blank = service?.buffer?.lines?.get?.(0);
  if (!blank?.setCellFromCodepoint || !blank.clone || !service?._onScroll?.fire ||
    !input?.getAttrData || !input.parse || core?.unicodeService?.activeVersion !== '6') return false;

  const { cols, rows } = terminal;
  const buffer = service.buffer;
  // Keep the mounted buffer blank during yields. Painting even hidden
  // partial rows would force xterm to measure each glyph separately.
  const empty = blank;
  const capacity = buffer.lines.maxLength;
  if (!capacity || !buffer.lines.set || !blank.copyFrom) return false;
  const staged: Row[] = [];
  const styles = new Map<string, Attributes>();
  const erase = new Map<Attributes, Attributes>();
  input.parse('\x1b[?25l\x1b[0m');
  let style = input.getAttrData().clone();
  styles.set('\x1b[0m', style);
  let y = 0, x = 0, precedingWidth = 0;
  let row = blank.clone();
  staged.push(row);
  function advance(wrapped: boolean) {
    x = 0;
    const index = ++y % capacity;
    const background = y >= rows && erase.get(style);
    if (background) row = buffer.getBlankLine(background);
    else if (staged[index]) {
      row = staged[index];
      row.copyFrom(empty);
    } else row = empty.clone();
    staged[index] = row;
    row.isWrapped = wrapped;
  }

  // Queue a normal task between slices so pending live writes can run.
  // Limit the time between checks even when logical lines are very long.
  const scheduler = (window as Window & { scheduler?: { postTask?(task: () => void): Promise<void> } }).scheduler;
  let start = performance.now(), checked = 0;
  for (let i = 0; i < lines.length; i++) {
    if (i) advance(false);
    const line = lines[i];
    if (line.length > 65536) return false;
    for (let j = 0; j < line.length; j++) {
      const code = line.codePointAt(j)!;
      if (code === 27) {
        const end = line.indexOf('m', j);
        if (end < 0) return false;
        const sgr = line.slice(j, end + 1);
        let next = styles.get(sgr);
        if (!next) {
          if (!/^\x1b\[0(?:;\d+)*m$/.test(sgr)) return false;
          input.parse(sgr);
          next = input.getAttrData().clone();
          if (!next.isBgDefault()) {
            if (!input._eraseAttrData || !buffer.getBlankLine) return false;
            erase.set(next, input._eraseAttrData().clone());
          }
          if (styles.size >= 1024) return false;
          styles.set(sgr, next);
        }
        precedingWidth = 0;
        style = next;
        j = end;
        continue;
      }
      if (code > 0xffff) j++;
      const width = code < 127 ? 1 : core.unicodeService.wcwidth(code);
      if (code < 32 || code >= 127 && code <= 159) return false;
      if (!width) {
        if (!x || !precedingWidth || !row.addCodepointToCell) return false;
        row.addCodepointToCell(x - precedingWidth, code, precedingWidth);
        continue;
      }
      precedingWidth = width;
      if (x + width > cols) {
        if (x < cols) row.setCellFromCodepoint(x, 0, 1, style);
        advance(true);
      }
      row.setCellFromCodepoint(x++, code, width, style);
      if (width === 2) row.setCellFromCodepoint(x++, 0, 0, style);
    }
    checked += line.length + 1;
    if (checked < 8192) continue;
    checked = 0;
    if (performance.now() - start >= 6) {
      await (scheduler?.postTask?.(() => {}) ?? new Promise(resolve => setTimeout(resolve, 0)));
      if (cancelled() || terminal.cols !== cols || terminal.rows !== rows) return false;
      start = performance.now();
    }
  }
  const first = y + 1 - staged.length;
  buffer.lines.length = Math.max(rows, staged.length);
  for (let i = 0; i < staged.length; i++) buffer.lines.set(i, staged[(first + i) % capacity]);
  buffer.x = x;
  buffer.y = Math.min(y, rows - 1);
  buffer.ybase = buffer.ydisp = buffer.lines.length - rows;
  service._onScroll.fire(buffer.ydisp);
  return true;
}
