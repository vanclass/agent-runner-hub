import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import type { PtyProvenance } from '../../.project-config/managed/web-app-desktop/terminal/bridge';
import { RunnerLogViewportState } from './runnerLogViewportState';
import { RunnerPtyProvenance } from './runnerPtyProvenance';
import { terminalPalettes, type TerminalTheme } from './terminalTheme';
import '@xterm/xterm/css/xterm.css';

// A logical tab keeps this presentation when its RunnerProcess is replaced.
export class RunnerTerminalPresentation {
  headerDismissals = new RunnerHeaderDismissals();
  readonly usesConPty = /\bWindows\b/.test(navigator.userAgent);
  readonly terminal = new Terminal({
    cursorBlink: false,
    scrollback: 10000,
    // Keep rows in scrollback when a Windows viewport grows.
    windowsPty: this.usesConPty ? { backend: 'conpty' } : undefined,
    fontFamily: 'Consolas, "Malgun Gothic", Menlo, monospace',
    minimumContrastRatio: 4.5,
    theme: terminalPalettes.light,
  });
  readonly logViewport = new RunnerLogViewportState(this.terminal);
  private readonly provenance = new RunnerPtyProvenance(this.terminal);
  private readonly fit = new FitAddon();
  private host?: HTMLElement;
  private outputReceived = false;
  get hasOutput() { return this.outputReceived; }

  constructor() {
    this.terminal.loadAddon(this.fit);
  }

  write(bytes: Uint8Array, parsed: () => void, stream?: PtyProvenance) {
    this.outputReceived = true;
    if (stream) this.provenance.begin(stream);
    this.provenance.write(bytes, parsed);
  }

  drained() {
    return new Promise<void>(resolve => this.terminal.write('', resolve));
  }

  beginReplacementOutput(boundary: () => void) {
    this.provenance.begin();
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
      boundary();
    });
  }

  beginNewTab() {
    this.headerDismissals = new RunnerHeaderDismissals();
    // Only a released pool session can reach this boundary. Keep the live
    // process's parser modes and cursor while separating the closed tab's cells.
    this.terminal.write('\x1b[2J\x1b[3J', () => this.provenance.clear());
    this.outputReceived = false;
    this.logViewport.reset();
  }

  measuredGeometry() {
    const host = this.host;
    if (!host?.clientWidth || !host.clientHeight || !host.isConnected) return;
    const size = this.fit.proposeDimensions();
    if (!size || !Number.isInteger(size.cols) || !Number.isInteger(size.rows)
      || size.cols === this.terminal.cols && size.rows === this.terminal.rows) return;
    return size;
  }

  attach(container: HTMLElement, measure: () => void) {
    if (this.terminal.element) container.appendChild(this.terminal.element);
    else this.terminal.open(container);
    this.syncBackground();
    this.host = container;
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    return () => {
      observer.disconnect();
      if (this.host === container) this.host = undefined;
      if (this.terminal.element?.parentElement === container) this.terminal.element.remove();
    };
  }

  setTheme(theme: TerminalTheme) {
    this.terminal.options.theme = terminalPalettes[theme];
    this.syncBackground();
  }

  private syncBackground() {
    this.terminal.element?.style.setProperty('background-color', this.terminal.options.theme!.background!);
  }

  dispose() {
    this.provenance.dispose();
    this.terminal.dispose();
  }
}
import { RunnerHeaderDismissals } from './RunnerHeaderMessages';
