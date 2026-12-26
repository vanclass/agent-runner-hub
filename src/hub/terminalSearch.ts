import type { IMarker, Terminal } from '@xterm/xterm';
import { occurrences, searchHighlightLimit, type LogMatch } from './logMatches';

type Cells = { row: number; x: number; length: number };

export class TerminalSearch {
  private passive: IMarker[] = [];
  private active: IMarker[] = [];
  private spans: Cells[] = [];
  private origin?: IMarker;

  constructor(private readonly terminal: Terminal) {}

  capture() {
    const { viewportY, baseY, cursorY } = this.terminal.buffer.active;
    this.origin = this.terminal.registerMarker(viewportY - baseY - cursorY);
  }

  returnLine() {
    return Math.max(0, this.origin?.line ?? 0);
  }

  release() {
    this.origin?.dispose();
    this.origin = undefined;
  }

  clear() {
    for (const marker of this.passive) marker.dispose();
    for (const marker of this.active) marker.dispose();
    this.passive = [];
    this.active = [];
    this.spans = [];
  }

  find(pattern: RegExp, decorate = true) {
    this.clear();
    const buffer = this.terminal.buffer.active;
    const results: LogMatch[] = [];
    for (let row = 0, logical = 0; row < buffer.length; logical++) {
      const block = row;
      const offsets: number[] = [];
      let text = '';
      do {
        offsets.push(text.length);
        const line = buffer.getLine(row++)!;
        const next = buffer.getLine(row);
        let part = line.translateToString(!next?.isWrapped);
        if (next?.isWrapped && next.getCell(0)?.getWidth() === 2) {
          const last = line.getCell(line.length - 1);
          if (last?.getWidth() === 1 && !last.getCode()) part = part.slice(0, -1);
        }
        text += part;
      } while (buffer.getLine(row)?.isWrapped);

      // Translate UTF-16 boundaries to terminal cells, including combined and wide glyphs.
      let segment = 0, column = 0, offset = 0;
      const position = (index: number, trailing: boolean) => {
        while (offsets[segment + 1] <= index) {
          offset = offsets[++segment];
          column = 0;
        }
        const line = buffer.getLine(block + segment)!;
        for (; column < line.length; column++) {
          const cell = line.getCell(column)!;
          if (!cell.getWidth()) continue;
          const next = offset + (cell.getChars().length || 1);
          if (next > index)
            return segment * this.terminal.cols + column + (trailing ? cell.getWidth() : 0);
          offset = next;
        }
        return (segment + 1) * this.terminal.cols;
      };
      for (const hit of occurrences(text, pattern, 'terminal', logical)) {
        if (!decorate) {
          results.push(hit);
          continue;
        }
        const start = position(hit.start, false);
        const end = position(hit.end - 1, true);
        const span = { row: block + Math.floor(start / this.terminal.cols),
          x: start % this.terminal.cols, length: end - start };
        results.push(hit);
        this.spans.push(span);
        if (results.length <= searchHighlightLimit) this.decorate(span, false);
      }
    }
    return results;
  }

  private decorate({ row, x, length }: Cells, active: boolean) {
    const { baseY, cursorY } = this.terminal.buffer.active;
    const color = active ? '#4387d4' : '#b88627';
    while (length > 0) {
      const width = Math.min(length, this.terminal.cols - x);
      const marker = this.terminal.registerMarker(row++ - baseY - cursorY);
      const decoration = this.terminal.registerDecoration({ marker, x, width,
        layer: active ? 'top' : 'bottom', overviewRulerOptions: { color } });
      decoration?.onRender(element => { element.style.outline = '1px solid ' + color; });
      (active ? this.active : this.passive).push(marker);
      length -= width;
      x = 0;
    }
  }

  select(index: number, reveal: boolean, scroll: (line: number) => void) {
    for (const marker of this.active) marker.dispose();
    this.active = [];
    const span = this.spans[index];
    if (!span) return;
    this.decorate(span, true);
    if (reveal) {
      this.terminal.select(span.x, span.row, span.length);
      scroll(Math.max(0, span.row - Math.floor(this.terminal.rows / 2)));
    }
  }
}
