import { SearchAddon } from '@xterm/addon-search';
import { MixedSearch, searchHighlightLimit } from './mixedSearch';
import type { Terminal } from '@xterm/xterm';

export { searchHighlightLimit };
const decorations = {
  matchBorder: '#b88627', matchOverviewRuler: '#b88627',
  activeMatchBorder: '#4387d4', activeMatchColorOverviewRuler: '#4387d4',
};
const emptyResults = { resultIndex: -1, resultCount: 0 };

export class RunnerLogSearch {
  private addon?: SearchAddon;
  private mixed?: MixedSearch;

  attach(root: HTMLElement, moved: (root: HTMLElement) => void) {
    const mixed = this.mixed = new MixedSearch(root, moved);
    this.refresh();
    return () => {
      mixed.clear();
      this.mixed = undefined;
      if (this.state.open) this.find(false, true);
    };
  }

  refresh() {
    if (this.mixed && this.state.open && this.state.query)
      this.update(this.mixed.find(this.state.query, 0, false));
  }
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
    (this.mixed?.root ?? this.terminal).focus();
  };

  private clear() {
    this.mixed?.clear();
    this.addon?.clearDecorations();
    if (this.terminal.element) this.terminal.clearSelection();
    this.update({ open: false, ...emptyResults });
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
      this.mixed?.clear();
      this.addon?.clearDecorations();
      this.terminal.clearSelection();
      this.update(emptyResults);
      return;
    }
    if (this.mixed) {
      this.update(this.mixed.find(query, incremental ? 0 : previous ? -1 : 1, true));
      return;
    }
    if (!this.addon) {
      this.addon = new SearchAddon({ highlightLimit: searchHighlightLimit });
      this.terminal.loadAddon(this.addon);
      this.addon.onDidChangeResults(result => {
        if (!this.mixed && this.state.open) this.update(result);
      });
    }
    const options = { decorations, incremental };
    if (previous) this.addon.findPrevious(query, options);
    else this.addon.findNext(query, options);
  }
}
