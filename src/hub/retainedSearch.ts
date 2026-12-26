import { createContext } from 'react';
import type { RunnerPages } from './RunnerPages';
import { sameOccurrence, type RunnerLogSearch } from './runnerLogSearch';
import { searchPattern, type LogMatch, type SearchOptions } from './logMatches';

export type SearchTab = { id: string; name: string; pages: RunnerPages };
type Destination = { pages: RunnerPages; page: object };
export type RetainedHit = LogMatch & Destination & { tab: SearchTab; number: number };
type Origin = Destination & ReturnType<RunnerLogSearch['readingPosition']>;
type State = Omit<ReturnType<RunnerLogSearch['snapshot']>, 'results'> & {
  scope: 'runner' | 'all'; results: RetainedHit[]; collapsed: Set<RunnerPages>; pending: boolean;
};
const empty = { resultIndex: -1, resultCount: 0, results: [] as RetainedHit[], invalid: false };

function pageIndex({ pages, page }: Destination) {
  for (let i = 0; i < pages.count; i++) if (pages.identity(i) === page) return i;
  return -1;
}

export const SearchContext = createContext<RetainedSearch | null>(null);

export class RetainedSearch {
  private state: State = {
    open: false, expanded: true, query: '', focusRequest: 0, ...empty,
    options: { caseSensitive: false, wholeWord: false, regex: false },
    scope: 'all', collapsed: new Set(), pending: false,
  };
  private listeners = new Set<() => void>();
  private tabs: SearchTab[] = [];
  private current?: RunnerPages;
  private origin?: Origin;
  private reader?: RunnerLogSearch;
  private pattern?: RegExp;
  private recent: string[] = [];
  private subscriptions: (() => void)[] = [];
  private cache = new WeakMap<object, LogMatch[]>();
  private frame?: number;
  private navigation?: number;
  private dirty = new Set<object>();
  private destination?: RetainedHit | Origin;
  scrollTop = 0;

  constructor(private activate: (id: string) => void) {}

  snapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  private update(change: Partial<State>) {
    this.state = { ...this.state, ...change };
    this.listeners.forEach(listener => listener());
  }

  sync(tabs: SearchTab[], selected: string | null) {
    const current = tabs.find(tab => tab.id === selected)?.pages;
    const changed = tabs.length !== this.tabs.length || tabs.some(({ pages, name }, i) =>
      this.tabs[i]?.pages !== pages || this.tabs[i]?.name !== name);
    const switched = this.current !== current;
    this.current = current;
    this.tabs = tabs;
    if (!this.state.open) return;
    if (!current || switched && this.state.scope === 'runner' && !this.destination) return this.close(false);
    if (switched && this.destination?.pages !== current) this.destination = undefined;
    if (changed && this.origin && !tabs.some(tab => tab.pages === this.origin?.pages)) {
      this.origin.release();
      this.origin = undefined;
    }
    if (changed || switched) this.watch();
  }

  private watch() {
    this.unsubscribe();
    for (const { pages } of this.members()) {
      this.subscriptions.push(pages.watchSearch(page => {
        if (page) this.dirty.add(page);
        else {
          for (let i = 0; i < pages.count; i++) this.dirty.add(pages.identity(i)!);
        }
        this.schedule();
      }));
    }
    this.schedule();
  }

  private members() {
    return this.tabs.filter(tab => this.state.scope === 'all' || tab.pages === this.current);
  }

  private unsubscribe() {
    this.subscriptions.splice(0).forEach(dispose => dispose());
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);
    this.frame = undefined;
  }

  open = (scope: State['scope'] = 'all') => {
    const pages = this.current;
    if (!pages) return;
    const local = pages.searchReader;
    const { query, options, open } = local.snapshot();
    if (!this.state.open) {
      this.origin = { pages, page: pages.identity(pages.index)!, ...local.readingPosition() };
      if (open) local.close();
      this.update({ query: open ? query : this.state.query || query,
        options: open || !this.state.query ? options : this.state.options, collapsed: new Set() });
    }
    if (this.state.open && scope === this.state.scope) {
      this.update({ focusRequest: this.state.focusRequest + 1 });
      return;
    }
    this.update({ open: true, scope, expanded: true, focusRequest: this.state.focusRequest + 1 });
    this.watch();
    this.restart();
  };

  page = () => {
    const local = this.current?.searchReader;
    this.close(false);
    local?.open(this.state);
  };

  close = (focus = true) => {
    this.remember();
    this.destination = undefined;
    this.unsubscribe();
    this.dirty.clear();
    if (this.navigation !== undefined) cancelAnimationFrame(this.navigation);
    this.origin?.release();
    this.origin = undefined;
    if (this.reader?.attached) this.reader.preview();
    this.reader = undefined;
    this.cache = new WeakMap();
    this.update({ open: false, ...empty, collapsed: new Set(), pending: false });
    if (focus) this.current?.searchReader.focusLog();
  };

  history = () => this.recent;
  private remember() {
    const { query, invalid } = this.state;
    if (query && !invalid) this.recent = [query, ...this.recent.filter(item => item !== query)].slice(0, 10);
  }
  toggleList = () => this.update({ expanded: !this.state.expanded });
  toggleGroup = (pages: RunnerPages) => {
    const collapsed = new Set(this.state.collapsed);
    if (!collapsed.delete(pages)) collapsed.add(pages);
    this.update({ collapsed });
  };
  toggle = (key: keyof SearchOptions) => {
    const { options } = this.state;
    this.update({ options: { ...options, [key]: !options[key] } });
    this.restart();
  };
  setQuery = (query: string) => {
    this.update({ query });
    this.restart();
  };

  private restart() {
    this.destination = undefined;
    if (this.reader?.attached) this.reader.preview();
    this.reader = undefined;
    this.cache = new WeakMap();
    this.dirty.clear();
    this.scrollTop = 0;
    const { query, options } = this.state;
    this.pattern = undefined;
    try {
      if (query) this.pattern = searchPattern(query, options);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
    this.update({ ...empty, invalid: !!query && !this.pattern, pending: !!this.pattern });
    this.schedule();
  }

  private schedule() {
    if (this.frame !== undefined || !this.state.open) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = undefined;
      this.scan();
    });
  }

  private scan() {
    const pattern = this.pattern;
    if (!pattern) return;
    // Finish one sweep even while a live stream keeps changing. Coalesce its
    // invalidations into the next sweep so later tabs cannot starve.
    const batches: (Destination & { tab: SearchTab; number: number; hits: LogMatch[] })[] = [];
    let scanned = false;
    for (const tab of this.members()) {
      const { pages } = tab;
      for (let i = 0; i < pages.count; i++) {
        const page = pages.identity(i)!;
        let hits = this.cache.get(page);
        if (!hits) {
          if (scanned) return this.schedule();
          hits = pages.matches(page, pattern);
          this.cache.set(page, hits);
          scanned = true;
        }
        if (hits.length) batches.push({ hits, pages, page, tab, number: i + 1 });
      }
    }
    const results: RetainedHit[] = [];
    for (const { hits, ...location } of batches)
      for (const hit of hits) results.push({ ...hit, ...location });
    const active = this.state.results[this.state.resultIndex];
    const resultIndex = active ? results.findIndex(hit => hit.pages === active.pages && hit.page === active.page
      && sameOccurrence(hit, active)) : -1;
    this.update({ results, resultCount: results.length, resultIndex, pending: false });
    this.present();
    if (this.dirty.size) {
      for (const page of this.dirty) this.cache.delete(page);
      this.dirty.clear();
      this.schedule();
    }
  }

  navigate = (previous = false) => {
    const { resultCount, resultIndex } = this.state;
    if (resultCount) this.select(previous ? (resultIndex <= 0 ? resultCount : resultIndex) - 1
      : (resultIndex + 1) % resultCount);
  };
  select = (resultIndex: number) => {
    const hit = this.state.results[resultIndex];
    if (!hit || !this.go(hit)) return;
    this.remember();
    const collapsed = new Set(this.state.collapsed);
    collapsed.delete(hit.pages);
    this.update({ resultIndex, collapsed });
  };
  resume = () => {
    if (!this.origin || !this.go(this.origin)) this.close();
  };

  private go(target: Origin | RetainedHit) {
    const tab = this.tabs.find(item => item.pages === target.pages);
    const index = pageIndex(target);
    if (!tab || index < 0) return false;
    if ('source' in target && this.pattern &&
      (!this.cache.has(target.page) || this.dirty.has(target.page)) &&
      !target.pages.matches(target.page, this.pattern).some(hit => sameOccurrence(hit, target))) return false;
    this.destination = target;
    this.activate(tab.id);
    target.pages.select(index);
    this.revealWhenReady();
    return true;
  }

  private revealWhenReady() {
    if (this.navigation !== undefined) cancelAnimationFrame(this.navigation);
    this.navigation = requestAnimationFrame(() => {
      const target = this.destination;
      if (!target) return;
      const { pages, page } = target;
      if (pages !== this.current || pages.identity(pages.index) !== page) {
        this.destination = undefined;
        return;
      }
      const reader = pages.searchReader;
      if (!reader.attached || pages.viewer && !pages.viewer.ready) return this.revealWhenReady();
      this.destination = undefined;
      if ('read' in target) {
        reader.restorePosition(target.read());
        return this.close();
      }
      this.reader = reader;
      reader.preview(this.pattern, target, true);
    });
  }

  present() {
    const pages = this.current;
    if (!pages || !this.state.open) return;
    const reader = pages.searchReader;
    if (!reader.attached || this.destination || pages.viewer && !pages.viewer.ready) return;
    const page = pages.identity(pages.index);
    const active = this.state.results[this.state.resultIndex];
    const hit = active?.pages === pages && active.page === page ? active : undefined;
    this.reader = reader;
    reader.preview(this.pattern, hit);
  }
}
