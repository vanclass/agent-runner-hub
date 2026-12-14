import { Terminal } from '@xterm/xterm';
import { logScrollback, type PageCells } from './runnerPageCells';
import { RunnerLogViewportState } from './runnerLogViewportState';

// A changed logical row can span several physical rows after reflow. Locate
// its start in the display buffer, where cursor addressing is screen-relative.
function replacement(terminal: Terminal, previous: string, text: string) {
  let common = 0;
  while (common < previous.length && previous[common] === text[common]) common++;
  const separator = previous.slice(0, common).lastIndexOf('\r\n');
  const start = separator < 0 ? 0 : separator + 2;
  const buffer = terminal.buffer.normal;
  let y = buffer.baseY + buffer.cursorY;
  const count = previous.slice(start).split('\r\n').length;
  for (let i = 0; i < count; i++) {
    if (i) y--;
    while (y >= buffer.baseY && buffer.getLine(y)?.isWrapped) y--;
    if (y < buffer.baseY) return;
  }
  return '\x1b[' + (y - buffer.baseY + 1) + ';1H\x1b[0m\x1b[J' + text.slice(start);
}

export class RunnerPageProjection {
  readonly terminal: Terminal;
  readonly logViewport: RunnerLogViewportState;
  private page?: object;
  private rendered = '';
  private writes = 0;
  private pending?: () => void;
  private cursor?: { cells: PageCells; through: number };

  constructor(source: Terminal) {
    this.terminal = new Terminal({ disableStdin: true, cols: source.cols, rows: source.rows,
      theme: source.options.theme, scrollback: logScrollback, fontFamily: source.options.fontFamily,
      minimumContrastRatio: source.options.minimumContrastRatio });
    this.logViewport = new RunnerLogViewportState(this.terminal);
  }

  project(page: object, spans: readonly { start: { cells?: PageCells } }[]) {
    const cells = spans.at(-1)?.start.cells;
    if (!cells) return false;
    const cursor = this.cursor;
    const frame = cells.read(cursor?.cells === cells ? cursor.through : undefined);
    if (!frame) return false;
    let text = frame.incremental ? frame.text : undefined;
    if (cursor && cursor.cells !== cells && this.page === page) {
      // A follow-up may seal the prior interval and begin another in one write.
      const prior = spans.findIndex(span => span.start.cells === cursor.cells);
      const end = cursor.cells.read(cursor.through);
      if (prior >= 0 && end?.incremental) {
        const middle = spans.slice(prior + 1, -1).map(span => span.start.cells?.read()?.text);
        if (middle.includes(undefined)) return false;
        text = end.text + middle.join('') + frame.text;
      }
    }
    // Every frame includes all rows since the last submitted cursor. A newer
    // frame supersedes any deferred rewrite, including its intervening appends.
    this.pending = undefined;
    const submit = (update: string) => {
      if (update) this.write(update);
      this.cursor = { cells, through: frame.through };
      this.rendered = frame.tail;
      return true;
    };
    if (text !== undefined) {
      if (text.startsWith(this.rendered)) return submit(text.slice(this.rendered.length));
      const rewrite = () => replacement(this.terminal, this.rendered, text);
      if (this.writes) {
        this.pending = () => {
          const update = rewrite();
          if (update === undefined) this.project(page, spans);
          else submit(update);
        };
        return true;
      }
      const update = rewrite();
      if (update !== undefined) return submit(update);
    }
    const parts = spans.slice(0, -1).map(span => span.start.cells?.read()?.text);
    if (parts.includes(undefined)) return false;
    const full = frame.incremental ? cells.read()! : frame;
    this.reset(page, parts.join('') + full.text);
    return submit('');
  }

  private write(text: string) {
    this.writes++;
    this.terminal.write(text, () => {
      if (--this.writes) return;
      const pending = this.pending;
      this.pending = undefined;
      pending?.();
    });
  }

  render(page: object, text: string) {
    if (!this.cursor && this.page === page && text === this.rendered) return;
    this.reset(page, text);
    this.cursor = undefined;
    this.rendered = text;
  }

  private reset(page: object, text: string) {
    const { terminal, logViewport } = this;
    if (logViewport.search.snapshot().open) logViewport.search.close();
    terminal.clearSelection();
    this.pending = undefined;
    this.write('\x1bc\x1b[?25l' + text);
    this.page = page;
  }

  remove(page: object) {
    if (this.page !== page) return;
    this.pending = undefined;
    this.page = undefined;
    this.cursor = undefined;
    this.rendered = '';
  }
}
