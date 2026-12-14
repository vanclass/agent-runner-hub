import { Terminal } from '@xterm/xterm';
import { logScrollback } from './runnerPageCells';
import { RunnerLogViewportState } from './runnerLogViewportState';

export class RunnerHistoryViewer {
  readonly terminal: Terminal;
  readonly logViewport: RunnerLogViewportState;

  constructor(source: Terminal) {
    this.terminal = new Terminal({ disableStdin: true, cols: source.cols, rows: source.rows,
      theme: source.options.theme, scrollback: logScrollback, fontFamily: source.options.fontFamily,
      minimumContrastRatio: source.options.minimumContrastRatio });
    this.logViewport = new RunnerLogViewportState(this.terminal);
  }

  render(text: string, top?: number) {
    if (this.logViewport.search.snapshot().open) this.logViewport.search.close();
    this.terminal.clearSelection();
    this.terminal.write('\x1bc\x1b[?25l' + text, () => {
      if (top !== undefined) this.terminal.scrollToLine(top);
    });
  }
}
