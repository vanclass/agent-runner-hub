import type { IBufferCell, Terminal } from '@xterm/xterm';
import type { IMarker } from '@xterm/xterm';

export type Cut = { boundary: string; index: number; marker?: IMarker; column: number; divider?: string; cells?: PageCells };
export function releaseCut(cut: Cut) {
  cut.marker?.dispose();
  cut.cells?.dispose();
}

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
    const limit = y === last ? right : line.length;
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
  private frozen: string[] = [];
  private through = 0;
  private readonly scroll;
  private closed = false;
  private snapshot?: string;

  constructor(private readonly terminal: Terminal, column: number) {
    this.left = column;
    this.next = terminal.registerMarker();
    this.scroll = terminal.onScroll(() => this.advance());
  }

  private advance() {
    const { terminal, next } = this;
    const buffer = terminal.buffer.normal;
    if (!next || next.isDisposed || terminal.buffer.active.type !== 'normal' || next.line >= buffer.baseY) return;
    for (let y = next.line; y < buffer.baseY; y++) {
      const part = rows(terminal, y, this.left, y, terminal.cols, this.through > 0);
      if (part === undefined) { this.dispose(); return; }
      this.frozen[this.through++ % logScrollback] = part;
      this.left = 0;
    }
    next.dispose();
    this.next = terminal.registerMarker(-buffer.cursorY);
  }

  // Only the screen can still change. Supply the projection with rows newly
  // frozen since its last update, then the current screen.
  read(since?: number) {
    const tail = this.closed ? this.snapshot : this.screen();
    if (tail === undefined) return;
    const first = this.through - this.frozen.length;
    const incremental = since !== undefined && since >= first;
    let text = '';
    for (let i = incremental ? since : first; i < this.through; i++)
      text += this.frozen[i % logScrollback];
    return { text: text + tail, tail, through: this.through, incremental };
  }

  private screen() {
    const { terminal, next } = this;
    if (!next || next.isDisposed || terminal.buffer.active.type !== 'normal') return;
    const buffer = terminal.buffer.normal;
    return rows(terminal, next.line, this.left, buffer.baseY + buffer.cursorY, buffer.cursorX, this.through > 0);
  }

  finish() {
    this.snapshot = this.screen();
    this.closed = true;
    this.stop();
  }

  private stop() {
    this.next?.dispose();
    this.next = undefined;
    this.scroll.dispose();
  }

  dispose() {
    this.stop();
    this.snapshot = undefined;
    this.frozen = [];
  }
}
