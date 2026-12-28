import { Terminal, type IBufferCellPosition } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import type { PtyProvenance } from '../../.project-config/managed/web-app-desktop/terminal/bridge';
import { RunnerLogViewportState } from './runnerLogViewportState';
import { RunnerPtyProvenance } from './runnerPtyProvenance';
import { RunnerPages } from './RunnerPages';
import { logicalWidth, logScrollback } from './runnerPageCells';
import { terminalPalettes, type TerminalTheme } from './terminalTheme';
import { TerminalRendering } from './terminalRendering';
import '@xterm/xterm/css/xterm.css';
import { RunnerStatusNotifications } from './RunnerStatusNotifications';

// A logical tab keeps this presentation when its RunnerProcess is replaced.
export class RunnerTerminalPresentation {
  readonly notifications = new RunnerStatusNotifications();
  readonly usesConPty = /\bWindows\b/.test(navigator.userAgent);
  readonly terminal = new Terminal({
    disableStdin: true,
    cursorBlink: false,
    scrollback: logScrollback,
    // Keep rows in scrollback when a Windows viewport grows.
    windowsPty: this.usesConPty ? { backend: 'conpty' } : undefined,
    fontFamily: 'Consolas, "Malgun Gothic", Menlo, monospace',
    minimumContrastRatio: 4.5,
    theme: terminalPalettes.light,
  });
  readonly logViewport = new RunnerLogViewportState(this.terminal);
  readonly pages = new RunnerPages(this.terminal, this.logViewport, this.notifications,
    (): number => this.provenance.replayStart);
  private readonly provenance = new RunnerPtyProvenance(this.terminal, this.pages);
  private readonly fit = new FitAddon();
  private host?: HTMLElement;
  private rendering?: TerminalRendering;
  private replacing = false;
  private currentStream?: string;
  private readonly retiredStreams = new Set<string>();

  retireStream() {
    if (this.currentStream) this.retiredStreams.add(this.currentStream);
    this.currentStream = undefined;
  }

  admitStream(stream: string) {
    if (this.retiredStreams.has(stream)) return 'retired';
    if (stream === this.currentStream) return 'current';
    this.retireStream();
    this.currentStream = stream;
    return 'new';
  }

  constructor() {
    this.terminal.loadAddon(this.fit);
  }

  write(bytes: Uint8Array, parsed: () => void, stream?: PtyProvenance) {
    if (stream || this.replacing) this.provenance.begin(stream);
    this.replacing = false;
    this.provenance.write(bytes, () => { this.pages.parsed(); parsed(); });
  }

  drained() {
    return new Promise<void>(resolve => this.terminal.write('', resolve));
  }

  beginReplacementOutput(boundary: () => void) {
    this.replacing = true;
    const { terminal } = this;
    const buffer = terminal.buffer.normal;
    let occupied = buffer.cursorY;
    const cell = buffer.getNullCell();
    for (let row = terminal.rows - 1; row >= occupied; row--) {
      const line = buffer.getLine(buffer.baseY + row);
      for (let column = 0; line && column < line.length; column++) {
        const value = line.getCell(column, cell);
        if (!value || (!value.getCode() && value.isAttributeDefault())) continue;
        occupied = row + 1;
        break;
      }
    }
    // Abort any incomplete control from the retired process, leave its alternate
    // screen, and reset modes without discarding the normal buffer. Scroll the old
    // viewport into history before a new native cursor starts at row 1, column 1.
    terminal.write('\x18\x1b[?1049l\x1b[!p\x1b[?25l'
      + '\x1b[' + terminal.rows + ';1H' + '\n'.repeat(occupied) + '\x1b[H', () => {
      this.provenance.parsed();
      this.pages.parsed();
      boundary();
    });
  }

  measuredGeometry() {
    const host = this.host;
    if (!host?.clientWidth || !host.clientHeight || !host.isConnected) return;
    const size = this.fit.proposeDimensions();
    if (!size || !Number.isInteger(size.cols) || !Number.isInteger(size.rows)) return;
    return size;
  }

  resize(cols: number, rows: number) {
    this.resizePreservingSelection(this.terminal, cols, rows);
    this.pages.trimHistory();
    const view = this.pages.displayTerminal;
    if (view) this.resizePreservingSelection(view, cols, rows);
  }

  private resizePreservingSelection(terminal: Terminal, cols: number, rows: number) {
    if (terminal.cols === cols && terminal.rows === rows) return;
    const buffer = terminal.buffer.active;
    const reading = buffer.type === 'normal' && buffer.viewportY < buffer.baseY
      ? terminal.registerMarker(buffer.viewportY - buffer.baseY - buffer.cursorY) : undefined;
    const selection = terminal.getSelectionPosition();
    const start = selection && this.selectionAnchor(terminal, selection.start);
    const end = selection && this.selectionAnchor(terminal, selection.end);
    try {
      if (terminal === this.terminal) this.provenance.resize(cols, rows);
      else terminal.resize(cols, rows);
      if (reading && !reading.isDisposed) RunnerLogViewportState.scrollTo(terminal, reading.line);
      const first = start?.position(), last = end?.position();
      if (first && last) {
        const length = (last.y - first.y) * cols + last.x - first.x;
        if (length > 0) terminal.select(first.x, first.y, length);
      }
    } finally {
      reading?.dispose();
      start?.dispose();
      end?.dispose();
    }
  }

  // Follow the start of the wrapped line through xterm's reflow. Xterm 6
  // clears its selection on row changes and does not remap it on column changes.
  private selectionAnchor(terminal: Terminal, { x, y }: IBufferCellPosition) {
    const buffer = terminal.buffer.active;
    const width = (row: number) => logicalWidth(terminal, row);
    let offset = x;
    while (y > 0 && buffer.getLine(y)?.isWrapped) offset += width(--y);
    const marker = terminal.registerMarker(y - buffer.baseY - buffer.cursorY);
    if (!marker) return;
    return {
      position() {
        if (marker.isDisposed) return;
        let row = marker.line, col = offset;
        while (col >= width(row) && buffer.getLine(row + 1)?.isWrapped) col -= width(row++);
        return { x: Math.min(col, terminal.cols), y: row };
      },
      dispose: () => marker.dispose(),
    };
  }

  attach(container: HTMLElement, measure: () => void) {
    if (this.terminal.element) container.appendChild(this.terminal.element);
    else {
      this.terminal.open(container);
      this.rendering = new TerminalRendering(this.terminal);
      this.syncBackground();
    }
    this.host = container;
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    return () => {
      observer.disconnect();
      this.pages.trimHistory();
      if (this.host === container) this.host = undefined;
      if (this.terminal.element?.parentElement === container) this.terminal.element.remove();
    };
  }

  // Parsing continues without a visible terminal. Only its row DOM waits.
  showRows(visible: boolean) {
    this.rendering?.setVisible(visible);
  }

  setTheme(theme: TerminalTheme) {
    this.terminal.options.theme = terminalPalettes[theme];
    this.pages.theme();
    this.syncBackground();
  }

  private syncBackground() {
    this.terminal.element?.style.setProperty('background-color', this.terminal.options.theme!.background!);
  }

  dispose() {
    this.pages.dispose();
    this.provenance.dispose();
    this.terminal.dispose();
  }
}
