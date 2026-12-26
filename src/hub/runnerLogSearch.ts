import type { Terminal } from '@xterm/xterm';
import { MixedSearch } from './mixedSearch';
import { searchPattern, type LogMatch, type SearchOptions } from './logMatches';
import { TerminalSearch } from './terminalSearch';

export function sameOccurrence(a: LogMatch, b: LogMatch) {
  return a.source === b.source && a.block === b.block && a.rich === b.rich && a.start === b.start && a.end === b.end
    && a.text.slice(0, a.end) === b.text.slice(0, b.end);
}

const emptyResults = { resultIndex: -1, resultCount: 0, results: [] as LogMatch[], invalid: false };

export class RunnerLogSearch {
  private readonly rows: TerminalSearch;
  private scroll?: (line: number) => void;
  private mixedOrigin?: number;
  private recent: string[] = [];
  private mixed?: MixedSearch;
  private changes?: MutationObserver;
  private integrated?: { pattern: RegExp; hit?: LogMatch; expanding?: boolean };

  readingPosition() {
    const { viewportY, baseY, cursorY } = this.terminal.buffer.active;
    const top = this.state.open ? this.mixedOrigin ?? this.rows.returnLine()
      : this.mixed?.root.scrollTop ?? viewportY;
    const marker = !this.mixed && this.terminal.registerMarker(top - baseY - cursorY);
    return {
      read: () => marker && !marker.isDisposed ? marker.line : top,
      release: () => { if (marker) marker.dispose(); },
    };
  }

  restorePosition(top: number) {
    if (this.mixed) this.mixed.restore(top);
    else this.scroll?.(top);
  }

  get attached() { return !!(this.mixed || this.scroll); }
  focusLog() { (this.mixed?.root ?? this.terminal).focus(); }

  attach(root: HTMLElement, moved: (root: HTMLElement) => void) {
    const mixed = this.mixed = new MixedSearch(root, moved);
    this.observeMixed();
    this.refresh();
    return () => {
      mixed.clear();
      this.integrated = undefined;
      if (this.mixed === mixed) {
        this.mixed = undefined;
        this.observeMixed();
      }
    };
  }

  showTerminal(scroll: (line: number) => void) {
    this.scroll = scroll;
    this.refresh();
    const parsed = this.terminal.onWriteParsed(this.refresh);
    const resized = this.terminal.onResize(this.refresh);
    return () => {
      this.scroll = undefined;
      this.integrated = undefined;
      parsed.dispose();
      resized.dispose();
      this.rows.clear();
    };
  }

  private observeMixed() {
    if (!this.mixed || (!this.integrated && (!this.state.open || !this.state.query))) {
      this.changes?.disconnect();
      this.changes = undefined;
    } else if (!this.changes) {
      // CSS highlights track layout. Only an active query needs DOM edits.
      this.changes = new MutationObserver(() => this.refresh());
      this.changes.observe(this.mixed.root, { subtree: true, childList: true, characterData: true });
    }
  }

  refresh = () => {
    if (this.integrated) this.preview(this.integrated.pattern, this.integrated.hit, this.integrated.expanding);
    else if (this.state.open && this.state.query) this.find(false);
  };

  preview(pattern?: RegExp, hit?: LogMatch, reveal = false) {
    const renderer = this.mixed ?? this.rows;
    this.integrated = pattern && { pattern, hit };
    this.observeMixed();
    if (!pattern) {
      renderer.clear();
      this.refresh();
      return;
    }
    if (hit && reveal && this.mixed?.expand(hit)) {
      this.integrated = { pattern, hit, expanding: true };
      return;
    }
    const results = renderer.find(pattern, true);
    if (!hit) return;
    const index = results.findIndex(candidate => sameOccurrence(candidate, hit));
    if (index >= 0) this.highlight(index, reveal);
  }

  private state = {
    open: false, expanded: false, query: '', focusRequest: 0, ...emptyResults,
    options: { caseSensitive: false, wholeWord: false, regex: false },
  };
  private listeners = new Set<() => void>();

  constructor(private readonly terminal: Terminal) {
    this.rows = new TerminalSearch(terminal);
  }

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

  open = (seed?: { query: string; options: SearchOptions }) => {
    const { open, focusRequest, query } = this.state;
    let selected = '';
    if (!open) {
      if (this.mixed) {
        this.mixedOrigin = this.mixed.root.scrollTop;
        const selection = window.getSelection();
        if (selection && this.mixed.root.contains(selection.anchorNode)
          && this.mixed.root.contains(selection.focusNode)) selected = selection.toString();
      } else {
        this.rows.capture();
        selected = this.terminal.getSelection();
      }
    }
    this.update({ open: true, focusRequest: focusRequest + 1 });
    if (seed) {
      this.update({ options: seed.options });
      this.setQuery(seed.query);
    } else if (!open) this.setQuery(selected || query);
  };

  resume = () => {
    if (this.mixed && this.mixedOrigin !== undefined) this.mixed.restore(this.mixedOrigin);
    else this.scroll?.(this.rows.returnLine());
    this.close();
  };

  close = () => {
    this.remember();
    this.mixed?.clear();
    this.mixedOrigin = undefined;
    this.rows.clear();
    this.rows.release();
    if (!this.mixed && this.terminal.element) this.terminal.clearSelection();
    this.update({ open: false, expanded: false, ...emptyResults });
    (this.mixed?.root ?? this.terminal).focus();
  };

  private remember() {
    const { query, invalid } = this.state;
    if (query && !invalid)
      this.recent = [query, ...this.recent.filter(value => value !== query)].slice(0, 10);
  }

  history = () => this.recent;
  toggleList = () => this.update({ expanded: !this.state.expanded });

  toggle = (key: keyof SearchOptions) => {
    const { options } = this.state;
    this.update({ options: { ...options, [key]: !options[key] } });
    this.find(true);
  };

  setQuery = (query: string) => {
    this.update({ query });
    this.find(true);
  };

  navigate = (previous = false) => {
    const { open, resultIndex, resultCount } = this.state;
    if (open && resultCount)
      this.select((resultIndex + (previous ? -1 : 1) + resultCount) % resultCount);
  };

  select = (resultIndex: number) => {
    if (!this.state.results[resultIndex]) return;
    this.remember();
    this.highlight(resultIndex, true);
    this.update({ resultIndex });
  };

  private highlight(index: number, reveal: boolean) {
    if (this.mixed) this.mixed.select(index, reveal);
    else this.rows.select(index, reveal, this.scroll ?? (line => this.terminal.scrollToLine(line)));
  }

  private find(reveal: boolean) {
    const { query, options, resultIndex } = this.state;
    let pattern: RegExp | undefined;
    if (query) {
      try {
        pattern = searchPattern(query, options);
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
      }
    }
    if (reveal && !this.mixed) this.terminal.clearSelection();
    const renderer = this.mixed ?? this.rows;
    if (!pattern) {
      renderer.clear();
      this.update({ ...emptyResults, invalid: !!query });
      return;
    }
    const results = renderer.find(pattern);
    const index = Math.min(reveal ? 0 : Math.max(0, resultIndex), results.length - 1);
    this.highlight(index, reveal);
    this.update({ results, resultIndex: index, resultCount: results.length, invalid: false });
  }
}
