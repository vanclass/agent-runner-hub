import { Terminal, type IMarker } from '@xterm/xterm';
import { checkpoint, retained } from './hubAttachment';
import { RunnerLogViewportState } from './runnerLogViewportState';
import { pageCells, type Scrollback } from './runnerPageCells';
import { boundaryLimit, RunnerPageStream, type PageSelector } from './runnerPageStream';
import type { RunnerControl } from './runnerControl';
import { settledForHistory, type HistoryPage } from './runnerPageHistory';
import { t } from './i18n';
import type { WorkAttempt, WorkObservation } from './runnerWork';

export type Cut = { boundary: string; index: number; marker?: IMarker; column: number; divider?: string };
type Link = { boundary: string; writer: string; batch: number; stream: string; divider?: string };
type RecordState = { selector: PageSelector; completed: boolean; links: Link[]; history?: HistoryPage; incomplete?: boolean };
export type RunnerPageState = { pages: RecordState[]; selected: number; following: boolean; continuous: boolean;
  stream?: string; through: number };
type Span = { writer: string; batch: number; start: Cut; end?: Cut; invalid?: boolean; page?: Page; confirmed?: boolean };
type Page = RecordState & { spans: Span[] };

function matches(page: PageSelector, work: WorkObservation) {
  const id = work.work_id;
  if (!id || work.run_mode !== page.run_mode || work.admission !== 'admitted') return false;
  switch (id.kind) {
    case 'task': return id.id === page.task_workload_id;
    case 'issue': return id.id === page.issue_run_id;
    case 'direct_turn': return id.id === page.direct_turn_id;
    case 'subagent_turn': return id.id === page.subagent_run_id && work.execution_id === page.invocation_id
      && id.role_id === page.role_id && id.workload_name === page.workload_name && id.original_session_id === page.original_session_id;
    default: return false;
  }
}

function release(span: Span) {
  span.start.marker?.dispose();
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
  private active?: Page;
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
  private display?: { terminal: Terminal; logViewport: RunnerLogViewportState };
  private showing?: Page;
  private rendered = '';
  private scrollback?: { start: Cut; cache: Partial<Scrollback> };
  private frame?: number;

  constructor(private readonly source: Terminal) {}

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
  selector(index: number) { return this.records[index]?.selector; }
  get index() { return this.selected ? this.records.indexOf(this.selected) : -1; }
  get projection() { return this.showing ? this.display : undefined; }
  get isContinuous() { return !this.showing; }

  state(): RunnerPageState {
    return { pages: this.records.map(({ selector, completed, links, history, incomplete }) =>
      ({ selector, completed, links, history, incomplete })),
      selected: this.index, following: this.following, continuous: this.continuous,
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
    if (this.settle()) this.publish();
    const selector = this.cold;
    if (!selector || this.owner !== control) return;
    if (this.count || control.work.latestLiveAllocation) { this.cold = undefined; return; }
    if (!settledForHistory(control) || !control.work.historyReady) return;
    this.cold = undefined;
    const workGeneration = control.snapshot.features?.generation;
    const current = () => this.owner === control && this.latest === selector && !this.count
      && control.sessionId === id && control.snapshot.features?.generation === workGeneration
      && !control.work.latestLiveAllocation && control.snapshot.state === 'ready';
    const restore = (history?: HistoryPage) => {
      if (!current() || !settledForHistory(control)) return;
      this.selected = { selector, history, completed: true, links: [], spans: [] };
      this.records.push(this.selected);
      this.publish();
    };
    if (!control.work.supports('work.history', selector.run_mode)) restore();
    else void control.work.history(selector, current).then(restore, () => restore());
  }

  private settle() {
    let changed = false;
    for (const page of this.records) {
      let latest: WorkObservation | undefined;
      let uncertain = false;
      for (const attempt of this.attempts) {
        const work = attempt.work;
        if (!attempt.notSent && work && matches(page.selector, work) && (!latest || latest.event_id < work.event_id)) {
          latest = work;
          uncertain = attempt.uncertain;
        }
      }
      if (!latest) continue;
      const completed = !uncertain && latest.terminal && (latest.outcome === 'succeeded' || latest.outcome === 'failed');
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
    if (this.open) this.open.invalid = true;
    this.open = undefined;
    this.active = undefined;
    this.scrollback = undefined;
    for (const span of this.pending) if (!span.page) release(span);
    this.pending = [];
    const previous = this.showing;
    this.refresh();
    if (previous !== this.showing) this.notify();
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
        if (this.following) { this.selected = page; this.continuous = false; }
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
      if (span === this.open) this.active = page;
    }
    this.pending = this.pending.filter(span => !span.confirmed && !span.invalid && !span.start.marker?.isDisposed);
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
    const page = this.records[index];
    return !!page?.completed;
  }

  private remove(index: number) {
    const [page] = this.records.splice(index, 1);
    if (this.open?.page === page) this.open = undefined;
    this.pending = this.pending.filter(span => span.page !== page);
    page.spans.forEach(release);
    if (this.closed?.page === page || this.showing === page) {
      this.closed = this.showing = undefined;
      this.rendered = '';
      this.display?.terminal.write('\x1bc');
    }
    if (this.selected === page) this.selected = this.records[Math.min(index, this.count - 1)];
    if (this.active === page) this.active = undefined;
    if (!this.count) this.following = true;
  }

  delete(index: number, earlier: boolean) {
    for (let i = earlier ? index - 1 : index; i >= (earlier ? 0 : index); i--)
      if (this.removable(i)) this.remove(i);
    this.publish();
  }

  select(index: number) {
    const page = this.records[index];
    if (!page) return;
    this.continuous = page === this.selected && !!this.showing;
    this.selected = page;
    this.following = page === this.open?.page;
    this.publish();
  }

  follow() {
    this.following = true;
    this.continuous = false;
    this.selected = this.active ?? this.records.at(-1);
    this.publish();
  }

  private publish() {
    while (this.count > this.capacity) {
      const index = this.records.findIndex((_, i) => this.removable(i));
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
      this.connection?.wake();
      this.reconcile();
    }
    if (!this.selected || !this.following || this.frame !== undefined) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = undefined;
      const old = this.showing;
      this.refresh();
      if (old !== this.showing) this.notify();
    });
  }

  private refresh() {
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
      this.render(selected, t('lifecycle.historyUnverified'));
      return;
    }
    if (outside) { this.showing = undefined; return; }
    if (this.showing === selected && last.confirmed && this.closed === last) return;
    if (last.end) this.scrollback = undefined;
    else if (last.start !== this.scrollback?.start) this.scrollback = { start: last.start, cache: {} };
    const parts = selected.spans.map(span => pageCells(source, span.start, span.end,
      span === last ? this.scrollback?.cache : undefined));
    if (parts.includes(undefined)) this.render(selected, t('lifecycle.historyUnverified'));
    else this.render(selected, parts.join(''), last);
  }

  private render(selected: Page, text: string, last?: Span) {
    const { source } = this;
    if (!this.display) {
      const terminal = new Terminal({ disableStdin: true, cols: source.cols, rows: source.rows,
        theme: source.options.theme, scrollback: source.options.scrollback, fontFamily: source.options.fontFamily,
        minimumContrastRatio: source.options.minimumContrastRatio });
      this.display = { terminal, logViewport: new RunnerLogViewportState(terminal) };
    }
    const { terminal, logViewport } = this.display;
    const append = selected === this.showing && text.startsWith(this.rendered);
    if (!append) {
      if (logViewport.search.snapshot().open) logViewport.search.close();
      terminal.clearSelection();
      terminal.write('\x1bc\x1b[?25l' + text);
    } else if (text.length > this.rendered.length) terminal.write(text.slice(this.rendered.length));
    this.rendered = text;
    this.showing = selected;
    this.closed = last?.confirmed ? last : undefined;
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
