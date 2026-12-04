import { isTauri } from '@tauri-apps/api/core';
import { writeText } from '@tauri-apps/plugin-clipboard-manager';
import type { Terminal } from '@xterm/xterm';
import { logKeyAction } from './runnerLogKeys';
import { RunnerLogSearch } from './runnerLogSearch';

export class RunnerLogViewportState {
  readonly search: RunnerLogSearch;
  private copyFailed = false;
  private copyListeners = new Set<() => void>();

  constructor(private readonly terminal: Terminal) {
    // xterm keeps its own historical position, including when scrollback trims.
    terminal.options.scrollOnUserInput = false;
    terminal.options.allowProposedApi = true; // Search result decorations.
    this.search = new RunnerLogSearch(terminal);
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

  jumpToLatest = () => this.terminal.scrollToBottom();

  reset() {
    this.search.reset();
    this.copyFailed = false;
  }

  copyError = () => this.copyFailed;
  subscribeCopy = (listener: () => void) => {
    this.copyListeners.add(listener);
    return () => { this.copyListeners.delete(listener); };
  };

  private async copy() {
    const selected = this.terminal.getSelection();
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

  handleKey = (event: KeyboardEvent) => {
    switch (logKeyAction(event, 'terminal')) {
      case 'top': this.terminal.scrollToTop(); break;
      case 'latest': this.jumpToLatest(); break;
      case 'lineUp': this.terminal.scrollLines(-1); break;
      case 'lineDown': this.terminal.scrollLines(1); break;
      case 'pageUp': this.terminal.scrollLines(-this.terminal.rows); break;
      case 'pageDown': this.terminal.scrollLines(this.terminal.rows); break;
      case 'selectAll': this.terminal.selectAll(); break;
      case 'copy': void this.copy(); break;
      case 'openSearch': this.search.open(); break;
      case 'nextMatch': this.search.navigate(); break;
      case 'previousMatch': this.search.navigate(true); break;
      case 'escape':
        if (this.search.snapshot().open) this.search.close();
        else this.terminal.clearSelection();
        break;
      default: return false;
    }
    return true;
  };
}
