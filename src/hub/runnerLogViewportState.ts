import { isTauri } from '@tauri-apps/api/core';
import { writeText } from '@tauri-apps/plugin-clipboard-manager';
import type { Terminal } from '@xterm/xterm';
import { logKeyAction } from './runnerLogKeys';
import { RunnerLogSearch } from './runnerLogSearch';

type XtermViewport = {
  _sync(): void;
  scrollToLine(line: number, disableSmoothScroll: boolean): void;
};

export class RunnerLogViewportState {
  readonly search: RunnerLogSearch;
  private copyFailed = false;
  private copyListeners = new Set<() => void>();

  constructor(private readonly terminal: Terminal) {
    // xterm keeps its own historical position, including when scrollback trims.
    terminal.options.scrollOnUserInput = false;
    terminal.options.allowProposedApi = true; // Search result decorations.
    this.search = new RunnerLogSearch(terminal);
    terminal.attachCustomKeyEventHandler(event => {
      if (event.type === 'keydown' && !event.defaultPrevented && this.handleKey(event))
        event.preventDefault();
      return false;
    });
  }

  awayFromLatest = () => {
    const { viewportY, baseY } = this.terminal.buffer.active;
    return viewportY < baseY;
  };

  subscribeScroll = (listener: () => void) => {
    const scroll = this.terminal.onScroll(listener);
    const resize = this.terminal.onResize(listener);
    return () => { scroll.dispose(); resize.dispose(); };
  };

  jumpToLatest = () => {
    RunnerLogViewportState.scrollTo(this.terminal, this.terminal.buffer.active.baseY);
  };

  static scrollTo(terminal: Terminal, line: number) {
    const viewport = (terminal as unknown as { _core?: { _viewport?: XtermViewport } })._core?._viewport;
    if (typeof viewport?._sync !== 'function' || typeof viewport.scrollToLine !== 'function') {
      terminal.scrollToLine(line);
      return;
    }
    // xterm 6's public jump applies a buffer-relative delta to the scrollbar.
    // A fit can move those positions apart until the viewport syncs.
    viewport._sync();
    viewport.scrollToLine(line, true);
  }

  scrollPage(direction: -1 | 1) {
    this.terminal.scrollLines(direction * this.terminal.rows);
  }

  copyError = () => this.copyFailed;
  subscribeCopy = (listener: () => void) => {
    this.copyListeners.add(listener);
    return () => { this.copyListeners.delete(listener); };
  };

  copy = async (selected: string) => {
    if (!selected) return;
    try {
      if (isTauri()) await writeText(selected);
      else await navigator.clipboard.writeText(selected);
      this.copyFailed = false;
    } catch {
      this.copyFailed = true;
    }
    for (const listener of this.copyListeners) listener();
  }

  private handleKey(event: KeyboardEvent) {
    switch (logKeyAction(event, 'terminal')) {
      case 'top': this.terminal.scrollToTop(); break;
      case 'latest': this.jumpToLatest(); break;
      case 'lineUp': this.terminal.scrollLines(-1); break;
      case 'lineDown': this.terminal.scrollLines(1); break;
      case 'pageUp': this.scrollPage(-1); break;
      case 'pageDown': this.scrollPage(1); break;
      case 'selectAll': this.terminal.selectAll(); break;
      case 'copy': void this.copy(this.terminal.getSelection()); break;
      case 'openSearch': this.search.open(); break;
      case 'nextMatch': this.search.navigate(); break;
      case 'previousMatch': this.search.navigate(true); break;
      case 'escape':
        if (this.search.snapshot().open) this.search.close();
        else if (this.terminal.hasSelection()) this.terminal.clearSelection();
        else return false;
        break;
      default: return false;
    }
    return true;
  };
}
