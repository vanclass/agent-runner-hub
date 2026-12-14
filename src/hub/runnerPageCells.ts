import type { IBufferCell, Terminal } from '@xterm/xterm';
import type { IMarker } from '@xterm/xterm';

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
  private frozen: string[] = [];
  private through = 0;
  private readonly scroll;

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

  finish() {
    const tail = this.screen();
    const first = this.through - this.frozen.length;
    let text = '';
    for (let i = first; i < this.through; i++) text += this.frozen[i % logScrollback];
    this.dispose();
    return tail === undefined ? undefined : text + tail;
  }

  private screen() {
    const { terminal, next } = this;
    if (!next || next.isDisposed || terminal.buffer.active.type !== 'normal') return;
    const buffer = terminal.buffer.normal;
    // A retained update may leave the cursor above or inside visible text.
    // Inspect the mutable screen only once, when the execution ends.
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
    this.next?.dispose();
    this.next = undefined;
    this.scroll.dispose();
  }
}
