import { SearchAddon } from '@xterm/addon-search';
import type { Terminal } from '@xterm/xterm';

export const searchHighlightLimit = 1000;
const decorations = {
  matchBorder: '#b88627', matchOverviewRuler: '#b88627',
  activeMatchBorder: '#4387d4', activeMatchColorOverviewRuler: '#4387d4',
};
const emptyResults = { resultIndex: -1, resultCount: 0 };

export class RunnerLogSearch {
  private addon?: SearchAddon;
  private state = { open: false, query: '', focusRequest: 0, ...emptyResults };
  private listeners = new Set<() => void>();

  constructor(private readonly terminal: Terminal) {}

  snapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private update(change: Partial<typeof this.state>) {
    this.state = { ...this.state, ...change };
    for (const listener of this.listeners) listener();
  }

  open = () => {
    this.update({ open: true, focusRequest: this.state.focusRequest + 1 });
    if (this.state.query && !this.state.resultCount) this.navigate();
  };

  close = () => {
    this.clear();
    this.terminal.focus();
  };

  reset() {
    this.clear('');
  }

  private clear(query = this.state.query) {
    this.addon?.clearDecorations();
    if (this.terminal.element) this.terminal.clearSelection();
    this.update({ open: false, query, ...emptyResults });
  }

  setQuery = (query: string) => {
    this.update({ query });
    this.find(false, true);
  };

  navigate = (previous = false) => {
    if (this.state.open && this.state.query) this.find(previous, false);
  };

  private find(previous: boolean, incremental: boolean) {
    const { query } = this.state;
    if (!query) {
      this.addon?.clearDecorations();
      this.terminal.clearSelection();
      this.update(emptyResults);
      return;
    }
    if (!this.addon) {
      this.addon = new SearchAddon({ highlightLimit: searchHighlightLimit });
      this.terminal.loadAddon(this.addon);
      this.addon.onDidChangeResults(result => {
        if (this.state.open) this.update(result);
      });
    }
    const options = { decorations, incremental };
    if (previous) this.addon.findPrevious(query, options);
    else this.addon.findNext(query, options);
  }
}
