import type { Terminal } from '@xterm/xterm';
import { checkpoint, retained } from './hubAttachment';
import { RunnerPageProjection } from './RunnerPageProjection';
import type { RunnerLogViewportState } from './runnerLogViewportState';
import { releaseCut, type Cut } from './runnerPageCells';
import { boundaryLimit, RunnerPageStream, type PageSelector } from './runnerPageStream';
import type { RunnerControl } from './runnerControl';
import { latestPageAttempt, settledForHistory, settledPage, type HistoryPage } from './runnerPageHistory';
import { t } from './i18n';
import type { WorkAttempt } from './runnerWork';

type Link = { boundary: string; writer: string; batch: number; stream: string; divider?: string };
type RecordState = { selector: PageSelector; completed: boolean; links: Link[]; history?: HistoryPage; incomplete?: boolean };
export type RunnerPageState = { pages: RecordState[]; selected: number; following: boolean; continuous: boolean;
  stream?: string; through: number };
type Span = { writer: string; batch: number; start: Cut; end?: Cut; invalid?: boolean; page?: Page; confirmed?: boolean };
type Page = RecordState & { spans: Span[] };

function release(span: Span) {
  releaseCut(span.start);
  span.end?.marker?.dispose();
}

export class RunnerPages {
  private connection?: RunnerPageStream;
  private slot?: string;
  private writer?: string;
  private batch = 0;
  private pending: Span[] = [];
  private open?: Span;
  private attempts: WorkAttempt[] = [];
  private records: Page[] = [];
  private selected?: Page;
  private needsRead = false;
  private ready?: { stream: string; through: number };
  private continuous = false;
  private following = true;
  private through = 0;
  private replayThrough = 0;
  private cold?: PageSelector;
  private fallback?: PageSelector;
  private inventoryOwnsReference = false;
  private owner?: RunnerControl;
  private save?: () => void;
  private restoredStream?: string;
  private capacity = Infinity;
  private listeners = new Set<() => void>();
  private revision = 0;
  private display?: RunnerPageProjection;
  private showing?: Page;
  private limited = false;
  get liveCoverageLimited() { return this.limited; }
  private frame?: number;

  constructor(private readonly source: Terminal, private readonly liveViewport: RunnerLogViewportState) {}

  bind(control: RunnerControl, saved: PageSelector | undefined, cold: boolean, save: () => void) {
    this.owner = control;
    this.save = save;
    this.fallback = saved;
    this.cold = cold ? saved : undefined;
  }

  get latest() {
    return this.fallback;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  snapshot = () => this.revision;
  get count() { return this.records.length; }
  // Checkpoints and eviction retain admission order. Navigation counts from newest.
  private position(index: number) { return this.count - 1 - index; }
  selector(index: number) { return this.records[this.position(index)]?.selector; }
  get index() { return this.selected ? this.position(this.records.indexOf(this.selected)) : -1; }
  get projection() { return this.showing ? this.display : undefined; }
  get isContinuous() { return !this.showing; }

  state(): RunnerPageState {
    return { pages: this.records.map(({ selector, completed, links, history, incomplete }) =>
      ({ selector, completed, links, history, incomplete })),
      selected: this.selected ? this.records.indexOf(this.selected) : -1,
      following: this.following, continuous: this.continuous,
      stream: this.connection?.stream ?? this.restoredStream, through: this.through };
  }

  observe(control: RunnerControl) {
    const id = control.sessionId;
    const { state, presentationSupported, presentationGeneration: generation } = control.snapshot;
    this.attempts = control.work.presentedAttempts;
    if (state === 'ready' && id && presentationSupported && generation &&
      (this.connection?.id !== id || this.connection.generation !== generation)) {
      this.connection?.dispose();
      this.connection = new RunnerPageStream(id, generation, () => this.reconcile());
      if (this.slot) this.connection.wake();
    }
    if (this.settle(control)) this.publish();
    const selector = this.cold;
    if (!selector || this.owner !== control) return;
    if (this.count || control.work.latestLiveAllocation) { this.cold = undefined; return; }
    if (!settledForHistory(control, selector) || !control.work.historyReady) return;
    this.cold = undefined;
    const workGeneration = control.snapshot.features?.generation;
    const current = () => this.owner === control && this.latest === selector && !this.count
      && control.sessionId === id && control.snapshot.features?.generation === workGeneration
      && !control.work.latestLiveAllocation && control.snapshot.state === 'ready';
    const restore = (history?: HistoryPage) => {
      if (!current() || !settledForHistory(control, selector)) return;
      this.selected = { selector, history, completed: true, links: [], spans: [] };
      this.records.push(this.selected);
      this.publish();
    };
    if (!control.work.supports('work.history', selector.run_mode)) restore();
    else void control.work.history(selector, current).then(restore, () => restore());
  }

  private settle(control = this.owner) {
    let changed = false;
    for (const page of this.records) {
      const latest = latestPageAttempt(page.selector, this.attempts);
      if (!latest) continue;
      const completed = settledPage(page.selector, latest, control);
      if (completed !== page.completed) { changed = true; page.completed = completed; }
    }
    return changed;
  }

  begin(stream?: string) {
    this.gap();
    this.writer = undefined;
    this.batch = this.through = this.replayThrough = 0;
    if (this.slot) void checkpoint(this.slot, undefined);
    if (!stream) this.cold = undefined;
    this.slot = stream && 'pages:' + stream;
    if (this.slot) this.connection?.wake();
    const saved = this.slot && retained<RunnerPageState>(this.slot);
    if (!saved) {
      if (this.slot && this.count) this.publish();
      return;
    }
    this.records = saved.pages.map(page => ({ ...page, spans: [] }));
    this.inventoryOwnsReference = true;
    this.selected = this.records[saved.selected];
    this.following = saved.following;
    this.continuous = saved.continuous;
    this.restoredStream = saved.stream;
    this.through = this.replayThrough = saved.through;
    this.settle();
    this.publish();
  }

  missingPrefix() {
    for (const page of this.records) if (page.links.length) page.incomplete = true;
    this.gap();
  }

  gap() {
    if (this.open) {
      this.open.invalid = true;
      this.open.start.cells?.dispose();
    }
    this.open = undefined;
    for (const span of this.pending) if (!span.page) release(span);
    this.pending = [];
    this.refreshAndNotify();
  }

  wake(stream: string, through: number) {
    if (this.connection?.stream && this.connection.stream !== stream) return;
    this.ready = { stream, through };
  }

  commit(writer: string, batch: number, cuts: Cut[]) {
    if (this.writer !== writer || this.batch + 1 !== batch) this.gap();
    this.writer = writer;
    this.batch = batch;
    if (!cuts.length) return;
    for (const cut of cuts) {
      if (cut.divider) {
        if (!this.open || this.open.start.boundary !== cut.boundary) {
          cut.marker?.dispose();
          this.gap();
          continue;
        }
        this.open.end = cut;
        this.open = undefined;
      } else {
        if (this.open) {
          const point = cut.marker;
          const buffer = this.source.buffer.normal;
          this.open.end = { ...cut, marker: point && !point.isDisposed
            ? this.source.registerMarker(point.line - buffer.baseY - buffer.cursorY) : undefined };
        }
        this.open = { writer, batch, start: cut };
        this.pending.push(this.open);
      }
    }
    // Several transactions may share a single ordered xterm write.
    this.needsRead = true;
  }

  private reconcile() {
    const reader = this.connection;
    if (reader?.stream && this.restoredStream !== reader.stream) {
      this.restoredStream = reader.stream;
      this.through = this.replayThrough = 0;
    }
    let links = this.records.reduce((sum, page) => sum + page.links.length, 0);
    for (const span of this.pending) {
      const { start: { boundary }, writer, batch, end } = span;
      const binding = reader?.bindings.get(boundary);
      const prior = this.records.find(page => page.links.some(l =>
        l.writer === writer && l.batch === batch && l.boundary === boundary));
      let page = span.page ?? prior;
      if (!page && binding && reader?.stream) {
        if (binding.sequence <= this.replayThrough || links >= boundaryLimit) {
          // Deleted on the preceding attachment or outside retained coverage.
          span.invalid = true;
          release(span);
          continue;
        }
        links++;
        page = this.records.find(p => JSON.stringify(p.selector) === JSON.stringify(binding.page));
        if (!page) {
          page = { selector: binding.page, completed: false, links: [], spans: [] };
          this.records.push(page);
        }
        page.links.push({ writer, batch, boundary, stream: reader.stream });
        this.through = Math.max(this.through, binding.sequence);
        if (this.following && this.selected !== page) {
          if (this.projection?.logViewport.awayFromLatest()) this.following = false;
          else {
            this.continuous = !this.showing && this.liveViewport.awayFromLatest();
            this.selected = page;
          }
        }
      }
      if (!page) continue;
      if (!span.page) {
        span.page = page;
        page.spans.push(span);
      }
      const link = page.links.find(l => l.boundary === boundary && l.writer === writer && l.batch === batch)!;
      if (end?.divider && (link.divider === end.divider ||
        binding && reader?.stream === link.stream && reader.complete(binding, end.divider))) {
        link.divider = end.divider;
        span.confirmed = true;
      } else if (end && !end.divider) {
        const next = reader?.bindings.get(end.boundary);
        span.confirmed = !!next && JSON.stringify(next.page) === JSON.stringify(page.selector);
      }
    }
    this.pending = this.pending.filter(span => !span.confirmed && !span.invalid);
    while (this.pending.length > boundaryLimit) {
      const span = this.pending.shift()!;
      if (!span.page) release(span);
    }
    this.settle();
    this.publish();
  }

  setCapacity(value: number) {
    this.capacity = value;
    if (this.count > value) this.publish();
  }

  removable(index: number) {
    return !!this.records[this.position(index)]?.completed;
  }

  private remove(index: number) {
    const [page] = this.records.splice(index, 1);
    if (this.open?.page === page) this.open = undefined;
    this.pending = this.pending.filter(span => span.page !== page);
    page.spans.forEach(release);
    this.display?.remove(page);
    if (this.closed?.page === page) this.closed = undefined;
    if (this.showing === page) this.showing = undefined;
    if (this.selected === page) this.selected = this.records[Math.min(index, this.count - 1)];
    if (!this.count) {
      this.following = true;
      this.display?.terminal.dispose();
      this.display = undefined;
    }
  }

  delete(index: number, earlier: boolean) {
    const position = this.position(index);
    if (!this.records[position]) return;
    for (let i = earlier ? position - 1 : position; i >= (earlier ? 0 : position); i--)
      if (this.records[i].completed) this.remove(i);
    this.publish();
  }

  select(index: number) {
    const page = this.records[this.position(index)];
    if (!page) return;
    this.continuous = page === this.selected && !!this.showing;
    this.selected = page;
    this.following = page === this.open?.page;
    this.publish();
  }

  follow() {
    this.following = true;
    this.continuous = false;
    this.selected = this.open?.page ?? this.records.at(-1);
    this.publish();
    this.liveViewport.jumpToLatest();
    this.projection?.logViewport.jumpToLatest();
  }

  private publish() {
    if (!this.inventoryOwnsReference && this.fallback) {
      const saved = JSON.stringify(this.fallback);
      this.inventoryOwnsReference = this.records.some(page => JSON.stringify(page.selector) === saved);
    }
    while (this.count > this.capacity) {
      const index = this.records.findIndex(page => page.completed);
      if (index < 0) break;
      this.remove(index);
    }
    let last: PageSelector | undefined;
    for (const page of this.records) if (page.completed) last = page.selector;
    this.inventoryOwnsReference ||= !!last;
    if (this.inventoryOwnsReference && last !== this.fallback) {
      this.fallback = last;
      this.save?.();
    }
    if (this.slot && (this.count || this.through || this.inventoryOwnsReference)) void checkpoint(this.slot, this.state());
    this.refresh();
    this.notify();
  }

  private notify() {
    this.revision++;
    this.listeners.forEach(listener => listener());
  }

  parsed() {
    if (this.ready && !this.needsRead) this.connection?.wake(this.ready.stream, this.ready.through);
    this.ready = undefined;
    if (this.needsRead) {
      this.needsRead = false;
      // The stream callback reconciles committed cuts after the corresponding
      // read. Publishing before that read briefly exposes the live terminal.
      if (this.connection) this.connection.wake();
      else this.reconcile();
      return;
    }
    if (!this.selected || !this.following || this.frame !== undefined) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = undefined;
      if (!this.connection?.reading || !this.pending.length) this.refreshAndNotify();
    });
  }

  private refreshAndNotify() {
    const { showing, limited } = this;
    this.refresh();
    if (showing !== this.showing || limited !== this.limited) this.notify();
  }

  private unavailable(page: Page) {
    if (this.following && page.links.length) {
      this.showing = undefined;
      this.limited = true;
    } else this.render(page, t('lifecycle.historyUnverified'));
  }

  private refresh() {
    this.limited = false;
    const { selected, source } = this;
    const last = selected?.spans.at(-1);
    const buffer = source.buffer.normal;
    const outside = this.following && (this.open ? this.open.page !== selected :
      !last?.end || last.end.marker?.line !== buffer.baseY + buffer.cursorY || last.end.column !== buffer.cursorX);
    if (this.continuous || !selected) {
      this.showing = undefined;
      return;
    }
    if (selected.history) {
      const { text, incomplete } = selected.history;
      this.render(selected, text + (incomplete ? '\r\n' + t('lifecycle.historyIncomplete') : ''));
      return;
    }
    if (!last || selected.incomplete || selected.spans.length !== selected.links.length ||
      selected.spans.some(span => span.invalid || span.end && !span.confirmed)) {
      this.unavailable(selected);
      return;
    }
    if (outside && !this.projection?.logViewport.awayFromLatest()) { this.showing = undefined; return; }
    if (this.showing === selected && last.confirmed && this.closed === last) return;
    this.display ??= new RunnerPageProjection(source);
    if (!this.display.project(selected, selected.spans)) return this.unavailable(selected);
    this.showing = selected;
    this.closed = last.confirmed ? last : undefined;
  }

  private render(selected: Page, text: string) {
    this.display ??= new RunnerPageProjection(this.source);
    this.display.render(selected, text);
    this.showing = selected;
    this.closed = undefined;
  }
  private closed?: Span;

  get displayTerminal() { return this.display?.terminal; }
  theme() { if (this.display) this.display.terminal.options.theme = this.source.options.theme; }

  dispose() {
    this.owner = undefined;
    this.save = undefined;
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);
    this.connection?.dispose();
    this.display?.terminal.dispose();
    this.records.forEach(page => page.spans.forEach(release));
    for (const span of this.pending) if (!span.page) release(span);
    if (this.slot) void checkpoint(this.slot, undefined);
  }
}
