import type { IBufferCell, Terminal } from '@xterm/xterm';
import type { IMarker } from '@xterm/xterm';
import { chunkSize, LiveLines } from './liveLines';
import type { PageSnapshot } from './pageContent';

// 러너 로그에서 화면 위에 보존할 최대 행 수
export const logScrollback = 10000;

function color(code: number, value: number, rgb: boolean) {
  return rgb ? [code, 2, value >>> 16, value >>> 8 & 255, value & 255] : [code, 5, value];
}

function rendition(cell: IBufferCell) {
  const codes = [0];
  if (cell.isBold()) codes.push(1);
  if (cell.isDim()) codes.push(2);
  if (cell.isItalic()) codes.push(3);
  if (cell.isUnderline()) codes.push(4);
  if (cell.isBlink()) codes.push(5);
  if (cell.isInverse()) codes.push(7);
  if (cell.isInvisible()) codes.push(8);
  if (cell.isStrikethrough()) codes.push(9);
  if (cell.isOverline()) codes.push(53);
  if (!cell.isFgDefault()) codes.push(...color(38, cell.getFgColor(), cell.isFgRGB()));
  if (!cell.isBgDefault()) codes.push(...color(48, cell.getBgColor(), cell.isBgRGB()));
  return '\x1b[' + codes.join(';') + 'm';
}

// A wrapped double-width glyph can leave one padding cell in the previous
// row. Its inherited SGR does not turn the padding into a space.
export function logicalWidth(terminal: Terminal, row: number) {
  const buffer = terminal.buffer.normal;
  const next = buffer.getLine(row + 1);
  if (next?.isWrapped && next.getCell(0)?.getWidth() === 2) {
    const last = buffer.getLine(row)?.getCell(terminal.cols - 1);
    if (last?.getCode() === 0 && last.getWidth() === 1) return terminal.cols - 1;
  }
  return terminal.cols;
}

// Project resolved cells, never control sequences from the PTY. Soft lines
// join before rendering so the display can wrap at its current width.
function rows(terminal: Terminal, first: number, left: number, last: number, right: number, continued: boolean) {
  const buffer = terminal.buffer.normal;
  if (first < 0 || last < first || last === first && right < left) return;
  const cell = buffer.getNullCell();
  let result = '';
  for (let y = first; y <= last; y++) {
    let style = '';
    const line = buffer.getLine(y);
    if (!line) return;
    if ((continued || y !== first) && !line.isWrapped) result += '\r\n';
    const limit = Math.min(y === last ? right : line.length, logicalWidth(terminal, y));
    let blanks = 0;
    for (let x = y === first ? left : 0; x < limit; x++) {
      if (!line.getCell(x, cell) || !cell.getWidth()) continue;
      if (!cell.getCode() && cell.isAttributeDefault()) { blanks++; continue; }
      if (blanks) { result += '\x1b[0m' + ' '.repeat(blanks); style = ''; blanks = 0; }
      const next = cell.isAttributeDefault() ? '\x1b[0m' : rendition(cell);
      if (next !== style) result += style = next;
      result += cell.getChars() || ' ';
    }
  }
  return result;
}

// Capture starts at parser execution, even when the commit or authenticated
// binding arrives later. Only RunnerPages can admit these cells for display.
export class PageCells {
  private next?: IMarker;
  private left: number;
  // The ring indexes physical eviction without retaining a second transcript.
  private frozen: { hard: boolean; length: number }[] = [];
  private through = 0;
  private hard = 0;
  private lines = new LiveLines();
  private cached?: { lines: LiveLines; first: number; tail: string };

  get first() { return this.lines.first; }

  // Count hard boundaries in the same coordinate system as the frozen ring.
  position(through?: number) {
    const { next, terminal } = this;
    if (!next || next.isDisposed || terminal.buffer.active.type !== 'normal') return;
    const buffer = terminal.buffer.normal;
    let line = this.hard;
    for (let y = next.line; y < (through ?? buffer.baseY + buffer.cursorY); y++) {
      if (!buffer.getLine(y + 1)?.isWrapped) line++;
    }
    return line;
  }
  private readonly scroll;

  constructor(private readonly terminal: Terminal, column: number, private readonly replayStart = () => Infinity, prior?: PageSnapshot) {
    this.left = column;
    this.next = terminal.registerMarker();
    this.scroll = terminal.onScroll(() => this.advance());
    if (prior?.lines.length) {
      // Continue the logical page without writing old bytes to the live PTY.
      const lines = prior.lines.slice(-logScrollback);
      const first = prior.first + prior.lines.length - lines.length;
      const offset = first % chunkSize;
      this.lines = new LiveLines([{ start: first - offset, chunks: [Array<string>(offset + 1).fill('')] }], first);
      for (const [index, text] of lines.entries()) {
        const hard = index > 0;
        this.lines.append(text, hard);
        this.frozen[this.through++] = { hard, length: text.length };
      }
      this.hard = first + lines.length;
    }
  }

  advance() {
    const { terminal, next } = this;
    const buffer = terminal.buffer.normal;
    if (!next || next.isDisposed || terminal.buffer.active.type !== 'normal' || next.line >= buffer.baseY) return;
    // A marker inside a soft wrap can vanish on widening. Keep that whole
    // logical line on the terminal side of the capture boundary.
    let stop = Math.min(buffer.baseY, this.replayStart());
    // Only an imminent physical eviction can take precedence over an
    // outstanding replay check. Preserve that whole logical line.
    if (stop <= next.line && next.line === 0
      && buffer.length >= terminal.rows + (terminal.options.scrollback ?? logScrollback)) {
      stop = 1;
      while (stop < buffer.baseY && buffer.getLine(stop)?.isWrapped) stop++;
    }
    if (stop <= next.line) return;
    while (stop > next.line && buffer.getLine(stop)?.isWrapped) stop--;
    if (stop === next.line) return;
    this.cached = undefined;
    for (let y = next.line; y < stop; y++) {
      const part = rows(terminal, y, this.left, y, terminal.cols, this.through > 0);
      if (part === undefined) { this.dispose(); return; }
      const dropped = this.frozen[this.through % logScrollback];
      if (dropped) this.lines.trim(dropped.hard, dropped.length);
      const hard = part.startsWith('\r\n');
      const text = hard ? part.slice(2) : part;
      this.lines.append(text, hard);
      if (!buffer.getLine(y + 1)?.isWrapped) this.hard++;
      this.frozen[this.through++ % logScrollback] = { hard, length: text.length };
      this.left = 0;
    }
    next.dispose();
    this.next = terminal.registerMarker(stop - buffer.baseY - buffer.cursorY);
  }

  get frozenThrough() { return this.hard; }
  get intact() {
    return this.through <= logScrollback && !!this.next && !this.next.isDisposed
      && this.terminal.buffer.active.type === 'normal';
  }

  prepareReplayRemoval(first: number, end: number) {
    const { next, terminal } = this;
    if (!next || next.isDisposed) return;
    if (first < next.line) return this.through > 0 || end > next.line ? false : undefined;
    const start = this.position(first);
    if (first === next.line) {
      if (this.left) return false;
      const buffer = terminal.buffer.normal;
      const after = terminal.registerMarker(end - buffer.baseY - buffer.cursorY);
      if (!after) return false;
      next.dispose();
      this.next = after;
    }
    this.cached = undefined;
    return start;
  }

  snapshot() {
    const tail = this.screen();
    if (tail === undefined) return;
    if (this.cached?.tail === tail) return this.cached;
    const lines = this.lines.fork();
    const screen = tail.split('\r\n');
    for (let i = 0; i < screen.length; i++) lines.append(screen[i], i > 0);
    return this.cached = { lines, first: lines.first, tail };
  }

  finish() {
    const snapshot = this.snapshot();
    this.dispose();
    if (!snapshot) return;
    const { lines, first } = snapshot;
    return { lines: Array.from({ length: lines.length }, (_, i) => lines.at(i)), first };
  }

  private screen() {
    const { terminal, next } = this;
    if (!next || next.isDisposed || terminal.buffer.active.type !== 'normal') return;
    const buffer = terminal.buffer.normal;
    // A retained update may leave the cursor above or inside visible text.
    let last = buffer.baseY + buffer.cursorY;
    let right = buffer.cursorX;
    for (let y = buffer.length - 1; y >= last; y--) {
      if (buffer.getLine(y)?.translateToString(true, y === last ? right : 0)) {
        last = y;
        right = terminal.cols;
        break;
      }
    }
    return rows(terminal, next.line, this.left, last, right, this.through > 0);
  }

  dispose() {
    this.frozen = [];
    this.lines = new LiveLines();
    this.cached = undefined;
    this.next?.dispose();
    this.next = undefined;
    this.scroll.dispose();
  }
}
