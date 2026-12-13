import type { IBufferCell, Terminal } from '@xterm/xterm';
import type { Cut } from './RunnerPages';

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
export type Scrollback = { first: number; cols: number; next: number; text: string; style: string };

export function pageCells(terminal: Terminal, start: Cut, end?: Cut, cache?: Partial<Scrollback>) {
  const buffer = terminal.buffer.normal;
  if (!start.marker || start.marker.isDisposed || end && (!end.marker || end.marker.isDisposed)
    || !end && terminal.buffer.active.type !== 'normal') return;
  const first = start.marker.line;
  const last = end?.marker?.line ?? buffer.baseY + buffer.cursorY;
  const right = end?.column ?? buffer.cursorX;
  if (last < first || last === first && right < start.column) return;
  const cell = buffer.getNullCell();
  // Revisit the mutable screen, but reuse cells already scrolled out.
  const reuse = cache?.first === first && cache.cols === terminal.cols &&
    cache.next !== undefined && cache.next <= Math.min(buffer.baseY, last);
  let result = reuse ? cache.text! : '', style = reuse ? cache.style! : '';
  for (let y = reuse ? cache.next! : first; y <= last; y++) {
    if (cache && y === buffer.baseY) Object.assign(cache, { first, cols: terminal.cols, next: y, text: result, style });
    const line = buffer.getLine(y);
    if (!line) return;
    if (y !== first && !line.isWrapped) result += '\r\n';
    const limit = y === last ? right : line.length;
    let blanks = 0;
    for (let x = y === first ? start.column : 0; x < limit; x++) {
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
