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
  private changes?: MutationObserver;

  attach(root: HTMLElement, moved: (root: HTMLElement) => void) {
    const mixed = this.mixed = new MixedSearch(root, moved);
    this.observeMixed();
    this.refresh();
    return () => {
      mixed.clear();
      if (this.mixed === mixed) {
        this.mixed = undefined;
        this.observeMixed();
      }
    };
  }

  showTerminal(restoreScroll: (line: number) => void) {
    if (this.state.open && this.state.query) {
      const { viewportY } = this.terminal.buffer.active;
      const selection = this.terminal.getSelectionPosition();
      this.find(false, true);
      if (this.terminal.buffer.active.viewportY !== viewportY) restoreScroll(viewportY);
      if (selection) {
        const { start, end } = selection;
        this.terminal.select(start.x, start.y, (end.y - start.y) * this.terminal.cols + end.x - start.x);
      } else this.terminal.clearSelection();
    }
    return () => {
      const addon = this.addon;
      this.addon = undefined;
      addon?.dispose();
    };
  }

  private observeMixed() {
    if (!this.mixed || !this.state.open || !this.state.query) {
      this.changes?.disconnect();
      this.changes = undefined;
    } else if (!this.changes) {
      // CSS highlights track layout. Only an active query needs DOM edits.
      this.changes = new MutationObserver(() => this.refresh());
      this.changes.observe(this.mixed.root, { subtree: true, childList: true, characterData: true });
    }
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
    this.observeMixed();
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
      const addon = this.addon = new SearchAddon({ highlightLimit: searchHighlightLimit });
      this.terminal.loadAddon(addon);
      addon.onDidChangeResults(result => {
        if (this.addon === addon && !this.mixed && this.state.open) this.update(result);
      });
    }
    const options = { decorations, incremental };
    if (previous) this.addon.findPrevious(query, options);
    else this.addon.findNext(query, options);
  }
}
