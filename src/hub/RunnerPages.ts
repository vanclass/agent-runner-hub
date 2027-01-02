import type { Terminal } from '@xterm/xterm';
import { PageContent, type PageSnapshot } from './pageContent';
import type { Anchor } from './runnerContent';
import type { RangeValidity, SourceRange } from './runnerReplayRows';
import { checkpoint, retained } from './hubAttachment';
import { historyWarning, RunnerHistoryViewer } from './RunnerHistoryViewer';
import type { RunnerLogViewportState } from './runnerLogViewportState';
import { PageCells } from './runnerPageCells';
import { retainedMatches } from './retainedMatches';
import { ActivityStore } from './runnerStructuredActivity';
import { boundaryLimit, RunnerPageStream, type PageSelector, type RetainedWorkPage } from './runnerPageStream';
import type { RunnerControl } from './runnerControl';
import { coversPage, HistoryReadError, latestPageAttempt, refersTo, settledForHistory, settledPage, type HistoryPage } from './runnerPageHistory';
import { same } from './runnerConfigContract';
import { publishedRevision } from './runnerWork';
import type { RecoveryReference, RecoveryRecord } from './RunnerRecovery';
import { msg } from './i18n';
import { presentHistory, type HistoryStatus } from './runnerHistoryFeedback';
import type { RunnerStatusNotifications } from './RunnerStatusNotifications';
import type { WorkAttempt } from './runnerWork';
import { captureImages, projectHistoryImages, type HistoryImages, type PageImage, type RetainedPageImages } from './runnerPageImages';

type Link = { boundary: string; writer: string; batch: number; stream: string; divider?: string };
export type Cut = { boundary: string; index: number; divider?: string; key?: string };
type RecordState = { key?: string; selector?: PageSelector; completed: boolean; links: Link[];
  history?: HistoryPage; incomplete?: boolean; imageRecords?: PageImage[] };
type Page = RecordState & { reference?: RecoveryReference; replayMode?: string; replayWarning?: boolean;
  top?: number; content?: PageContent; cells?: PageSnapshot; imageOutput?: HistoryImages; releaseImages?: () => void;
  publication?: string; refreshOrigins?: boolean;
  historyAttempt?: string; historyFallback?: 'unverified' | 'incomplete' };
type Span = { writer: string; batch: number; start: Cut; end?: Cut; page: Page };
export type RunnerPageState = { pages: RecordState[]; selected: number; following: boolean;
  stream?: string; through: number; openings: Record<string, number> };

// Use the installed xterm's CSI handlers synchronously at ST. A terminal.write
// here would queue the erase behind the payload already being parsed.
function erase(terminal: Terminal) {
  type Input = {
    eraseInDisplay(params: { params: number[] }): void;
    cursorPosition(params: { params: number[]; length: number }): void;
  };
  const input = (terminal as unknown as { _core: { _inputHandler: Input } })._core._inputHandler;
  terminal.clearSelection();
  terminal.scrollToBottom();
  input.eraseInDisplay({ params: [2] });
  input.eraseInDisplay({ params: [3] });
  input.cursorPosition({ params: [1, 1], length: 2 });
}

export class RunnerPages {
  private readonly activityStore = new ActivityStore();
  readonly activity: Pick<ActivityStore, 'getSnapshot' | 'subscribe' | 'mount' | 'unavailable'> = this.activityStore;
  renewActivity() { this.connection?.renewActivity(); }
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
  private live?: Page;
  private liveOnly?: Page;
  private capture?: PageCells & { requested?: RecoveryReference; received?: boolean };
  private readonly seen = new Set<string>();
  private openings = new Map<string, number>();
  private replay = new Map<string, number>();
  private following = true;
  private followStart = false;
  private through = 0;
  private cold?: { selector: PageSelector; current?: () => boolean };
  private pendingImages?: RetainedPageImages[];
  private savingImages = false;
  private fallback?: PageSelector;
  private savedInventory?: string;
  private inventoryOwnsReference = false;
  private continuation?: Page;
  private directTurn?: { reference: RecoveryReference; turn: string };
  private owner?: RunnerControl;
  private save?: () => void;
  private restoredStream?: string;
  private capacity = Infinity;
  private listeners = new Set<() => void>();
  private controlListeners = new Set<() => void>();
  private revision = 0;
  private controls = 0;
  private readonly history = new RunnerHistoryViewer();
  private pendingSelection = false;
  private frame?: number;
  get liveCoverageLimited() {
    return this.selected === this.live && !this.viewer && !!(this.live?.incomplete || this.live?.historyFallback);
  }
  get liveCoverageMessage() {
    return this.live?.historyFallback === 'unverified' ? 'lifecycle.historyUnverified' : 'lifecycle.liveCoverageLimited';
  }

  constructor(private readonly source: Terminal, private readonly liveViewport: RunnerLogViewportState,
    private readonly notifications: RunnerStatusNotifications, private readonly replayStart: () => number) {}

  bind(control: RunnerControl, saved: PageSelector | undefined, cold: boolean, save: () => void,
    images?: RetainedPageImages[], workPages?: RetainedWorkPage[]) {
    this.owner = control;
    control.activityChanged = event => this.connection?.activityChanged(event);
    if (control.recovery) control.recovery.pageReplay = (reference, existing) => this.preference(reference, existing);
    this.save = save;
    // Placement receipts from older workspaces can reconstruct pages only
    // when no authoritative work-page inventory was saved.
    this.pendingImages ??= workPages?.length
      ? images?.filter(row => workPages.some(work => same(work.selector, row.page)))
      : images;
    this.fallback = saved ?? this.pendingImages?.at(-1)?.page;
    this.cold = cold && this.fallback && !workPages?.length ? { selector: this.fallback } : undefined;
    if (workPages?.length && !this.records.length) {
      this.records = workPages.map(row => ({ ...row, links: [], incomplete: true, cells: { first: 0, lines: [] } }));
      this.savedInventory = JSON.stringify(workPages);
    }
    if (!this.cold) this.restoreImagePages();
    this.syncImagePages();
  }

  private syncImagePages() {
    this.owner?.images?.syncPages(this.records.map((identity, index) => ({
      identity, number: this.position(index) + 1, selector: identity.selector, completed: identity.completed,
    })).reverse());
  }

  get latest() {
    return this.fallback;
  }

  get savedWorkPages() {
    const pages = this.records.flatMap(({ selector, completed }) => selector ? [{ selector, completed }] : []);
    return pages.length ? pages : undefined;
  }

  get savedImages() {
    if (!this.pendingImages?.length && !this.records.some(page => page.imageRecords?.length)) return;
    const pages = new Map(this.pendingImages?.map(row => [JSON.stringify(row.page), row]));
    for (const { selector: page, imageRecords } of this.records) {
      if (page && imageRecords?.length) pages.set(JSON.stringify(page), { page, placements: imageRecords });
    }
    return [...pages.values()];
  }

  subscribeControls(listener: () => void) {
    this.controlListeners.add(listener);
    return () => { this.controlListeners.delete(listener); };
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    if (this.listeners.size === 1) this.loadSelectedHistory();
    return () => {
      this.listeners.delete(listener);
      if (!this.listeners.size) this.cancelFrame();
    };
  };
  snapshot = () => this.revision;
  // Live output frames leave the page controls as they are.
  get controlsRevision() { return this.controls; }
  // The idle xterm occupies page one without becoming a retained occurrence.
  get count() { return this.records.length + (this.live ? 0 : 1); }
  // Checkpoints and eviction retain admission order. Navigation counts from newest.
  private position(index: number) { return this.count - 1 - index; }
  selector(index: number) { return this.records[this.position(index)]?.selector; }
  get index() { return this.selected ? this.position(this.records.indexOf(this.selected)) : 0; }
  get viewer() { return this.history.active; }
  identity(index: number) { return index === 0 && !this.live ? this.source : this.records[this.position(index)]; }

  get searchReader() { return (this.viewer?.logViewport ?? this.liveViewport).search; }

  watchSearch(change: (page?: object) => void) {
    const live = () => change(this.live ?? this.source);
    const parsed = this.source.onWriteParsed(live);
    const resized = this.source.onResize(live);
    const unsubscribe = this.subscribeControls(() => change());
    return () => {
      parsed.dispose();
      resized.dispose();
      unsubscribe();
    };
  }

  matches(identity: object, pattern: RegExp) {
    const source = this.searchSource(identity);
    return source ? retainedMatches(source, pattern) : [];
  }

  searchSource(identity: object) {
    if (identity === (this.live ?? this.source) && (!this.live?.history || this.live === this.liveOnly)) {
      const cells = this.live?.content?.active && this.capture?.snapshot();
      const mixed = cells ? this.live?.content?.project(cells) : undefined;
      return { terminal: this.source, mixed, warning: '' };
    }
    const page = this.records.find(item => item === identity);
    if (!page || (!page.cells && !page.history)) return;
    const { history, cells } = page;
    const warning = historyWarning(page);
    const mixed = !history && cells && page.content?.active ? page.content.project(cells) : undefined;
    return { history, cells, warning, mixed: mixed && warning
      ? { ...mixed, lines: [...cells!.lines, warning] } : mixed };
  }

  state(): RunnerPageState {
    // The native attachment checkpoint has a shared size cap. Runner retains
    // the transcript and can serve it again using the saved selector.
    return { pages: this.records.map(({ key, selector, completed, links, incomplete, imageRecords }) =>
      ({ key, selector, completed, links, incomplete, imageRecords })),
      selected: this.selected ? this.records.indexOf(this.selected) : -1,
      following: this.following, openings: Object.fromEntries(this.openings),
      stream: this.connection?.stream ?? this.restoredStream, through: this.through };
  }

  private disconnect() {
    this.cancelFrame();
    this.connection?.dispose();
    this.connection = undefined;
    this.pending = [];
    this.open = undefined;
    for (const page of this.records) page.content?.disconnect();
    this.history.trim();
    if (this.viewer?.mixed) this.refresh();
  }

  // Exit banners can resize xterm before the next session is constructed.
  // Freeze committed placements while their row witnesses are still valid.
  finishOutput() {
    this.live?.content?.seal();
  }

  replace(saved?: RecoveryRecord, retainLive = false) {
    this.followStart = false;
    this.finishOutput();
    this.disconnect();
    if (this.owner) this.owner.activityChanged = undefined;
    this.owner = undefined;
    this.ready = undefined;
    this.needsRead = false;
    this.attempts = [];
    this.continuation = undefined;
    if (!this.live) {
      this.capture?.dispose();
      this.capture = undefined;
      return;
    }
    const reference = saved?.reference;
    // Work observations and presentation bindings arrive independently.
    // A Task or Issue selector can already identify the saved workload.
    if (reference && (same(this.live.reference, reference) || !this.live.reference
      && reference.family !== 'direct-run' && this.live.selector && coversPage(this.live.selector, reference))
      && (!saved.runMode || saved.runMode === (this.live.selector?.run_mode ?? this.live.replayMode))) {
      this.live.reference = reference;
      this.continuation = this.live;
      return;
    }
    if (retainLive) return;
    this.seal();
    erase(this.source);
    this.refresh();
  }

  private beginReplayPage(reference: RecoveryReference, replayMode: string, replayWarning = false) {
    if (this.capture) this.capture.requested = undefined;
    this.live = { reference, replayMode, links: [], completed: false, replayWarning };
    this.records.push(this.live);
    if (this.following) this.selected = this.live;
    this.publish();
    return this.live;
  }

  observe(control: RunnerControl) {
    if (this.owner && control !== this.owner) return;
    const id = control.sessionId;
    const { state, presentationSupported, presentationGeneration: generation } = control.snapshot;
    this.attempts = control.work.presentedAttempts;
    const reference = control.recovery?.connectedReference;
    const work = control.work.latestLiveAllocation;
    if (reference?.family === 'direct-run' && work?.work_id?.kind === 'direct_turn'
      && (work.run_mode === 'direct-run' || work.run_mode === 'pure-direct-run')
      && work.execution_id === reference.source_exec_run_id && control.work.matchesAdmittedWork(work.run_mode, reference))
      this.directTurn = { reference, turn: work.work_id.id };
    // End live reads without tearing down retained page content on process exit.
    if (state === 'disconnected') this.connection?.dispose();
    else if (this.connection && generation && generation !== this.connection.generation) this.disconnect();
    if (state === 'ready' && id && presentationSupported && generation &&
      (this.connection?.id !== id || this.connection.generation !== generation)) {
      if (this.connection) this.disconnect();
      const capability = control.snapshot.structuredActivity;
      const selection = capability?.version === 1 ? { store: this.activityStore, capability,
        seconds: control.snapshot.activityPresentationSeconds } : undefined;
      this.connection = new RunnerPageStream(id, generation, () => this.reconcile(), control.snapshot.presentationContent,
        selection, control.snapshot.presentationReferenceContextVersion === 1);
      if (this.slot || selection) this.connection.wake(undefined, 0, !!this.slot);
    }
    // Management adoption has an exact receipt before connected-context observation.
    const recovery = control.recovery;
    const adopted = recovery?.replayReference ?? (recovery?.outcome === 'recovered' ? reference : undefined);
    const status = recovery?.history;
    const uncertain = status !== 'displayed' && status !== 'uncorrelated';
    if (this.capture?.requested && this.live && !recovery.busy && !control.assignmentLocked) {
      if (same(recovery.replayReference, this.capture.requested)) this.separateReplay(this.capture.requested);
      else this.capture.requested = undefined;
    }
    if (this.capture?.requested && !this.live && !recovery.busy && !control.assignmentLocked) {
      const requested = this.capture.requested;
      if (same(adopted, requested) && (this.capture.received || !uncertain
        || status === 'incomplete' || status === 'unverified')) {
        const mode = same(reference, requested) ? recovery.connectedRunMode : undefined;
        this.beginReplayPage(requested, mode ?? requested.family, uncertain);
      } else if (this.capture.received) {
        // Keep the rows for sealing, but an unconfirmed request cannot bind later work.
        this.capture.requested = undefined;
      } else {
        this.capture.dispose();
        this.capture = undefined;
      }
    }
    // A replay warning does not invalidate independently witnessed live placements.
    if (this.live?.replayMode && !this.live.replayWarning && adopted && same(adopted, this.live.reference)
      && uncertain && status !== 'skipped') {
      this.live.replayWarning = true;
      this.publish();
    }
    if (this.settle(control)) this.publish();
    this.loadSelectedHistory();
    const cold = this.cold;
    if (!cold || this.owner !== control) return;
    if (cold.current) {
      if (!cold.current()) { this.cold = undefined; this.restoreImagePages(); }
      return;
    }
    if (control.tabClosing || work || this.records.some(page => !page.replayMode)
      || control.recovery.outcome === 'recovered' && coversPage(cold.selector, control.recovery.saved?.reference)) {
      this.cold = undefined;
      this.restoreImagePages();
      return;
    }
    if (control.work.historyReady && settledForHistory(control, cold.selector))
      void this.restoreHistory(control, cold);
  }

  private async restoreHistory(control: RunnerControl, cold: NonNullable<RunnerPages['cold']>) {
    const { selector } = cold;
    const { sessionId, recovery, work } = control;
    const { features, presentationGeneration, runnerSessionId } = control.snapshot;
    const reference = recovery.saved?.reference;
    const current = () => this.cold === cold && this.owner === control && this.latest === selector
      && control.sessionId === sessionId && control.snapshot.features?.generation === features?.generation
      && control.snapshot.presentationGeneration === presentationGeneration && control.snapshot.runnerSessionId === runnerSessionId
      && same(recovery.saved?.reference, reference) && !control.tabClosing && !work.latestLiveAllocation
      && control.snapshot.state === 'ready' && !recovery.busy && !work.writing;
    cold.current = current;
    const supported = work.supports('work.history', selector.run_mode);
    let history: HistoryPage | undefined;
    const cap = control.snapshot.features?.work;
    let diagnostic: HistoryStatus = !supported && cap?.version === 1 && Array.isArray(cap.operations)
      && (cap.history_version !== 2 || !cap.operations.includes('work.history') || !cap.run_modes?.includes(selector.run_mode))
      ? 'unsupported' : 'unverified';
    try {
      if (supported) history = await work.history(selector, current);
    } catch (error) {
      diagnostic = error instanceof HistoryReadError ? error.status : 'failed';
    }
    if (!current()) return;
    this.cold = undefined;
    const imageRecords = this.pendingImages?.find(row => same(row.page, selector))?.placements;
    if (!history?.text.trim() && !history?.attachments?.length) {
      presentHistory(this.notifications, cold, diagnostic);
      history = imageRecords?.length ? { text: '', incomplete: true } : undefined;
    }
    if (history) {
      const page = { selector, history, completed: true, links: [], imageRecords };
      this.records.unshift(page);
      this.restoreImagePages(selector);
      void this.projectImages(page);
      this.publish();
    } else { this.restoreImagePages(); this.save?.(); }
  }

  private restoreImagePages(except?: PageSelector) {
    const saved = this.pendingImages;
    this.pendingImages = undefined;
    if (!saved?.length) return;
    for (const { page: selector, placements } of [...saved].reverse()) {
      if (same(selector, except)) continue;
      const retained = this.records.find(page => same(page.selector, selector));
      if (retained) {
        retained.imageRecords ??= placements;
        void this.projectImages(retained);
        continue;
      }
      const page = { selector, imageRecords: placements, history: { text: '', incomplete: true }, completed: true, links: [] };
      this.records.unshift(page);
      void this.projectImages(page);
    }
    this.syncImagePages();
  }

  private async projectImages(page: Page) {
    const { selector, history } = page;
    const owner = this.owner;
    if (!owner || !selector || !history || !page.imageRecords?.length && !history.attachments?.some(row => row.imageId)) return;
    const output = await projectHistoryImages(selector, history, page.imageRecords);
    if (this.owner !== owner || page.history !== history || !this.records.includes(page)) return;
    page.imageOutput = output;
    page.releaseImages?.();
    page.releaseImages = owner.images.placeHistory(output.bindings);
    this.history.remove(page);
    this.refresh();
    this.notify();
  }

  private loadSelectedHistory() {
    const control = this.owner;
    if (!control || control.tabClosing || control.snapshot.state !== 'ready'
      || this.cold?.current || !control.work.historyReady) return;
    const { sessionId, snapshot: { features, presentationGeneration, runnerSessionId } } = control;
    const references = control.work.capability?.reference_context_version === 1;
    const attempt = JSON.stringify([sessionId, features?.generation, presentationGeneration, runnerSessionId, references]);
    const readable = (row: Page) => {
      const selector = row.selector;
      const upgrade = references && !row.history?.referenceOption && row.history?.messages?.some(m => m.markdown);
      if (!selector || row.historyAttempt === attempt
        || !upgrade && !row.refreshOrigins && row.history?.text.trim() && !row.history.retrievalFailure
        || !control.work.supports('work.history', selector.run_mode)) return false;
      const advisory = selector.run_mode === 'art-run' || selector.run_mode === 'subagent-run';
      if (row === this.live && (row === this.liveOnly || !row.completed && !advisory)) return false;
      // A captured occurrence can be browsed while Work is still catching up.
      // Only missing output or capacity pressure needs a settlement read here.
      if (!row.completed && !advisory && row.key && row.cells?.lines.length && !row.incomplete
        && this.records.length <= this.capacity) return false;
      return row.completed || !row.replayMode && settledForHistory(control, selector, row !== this.live);
    };
    // Missing settlement affects capacity and the visible restored page menus.
    // Share the serial history reader and prioritize the selected transcript.
    const page = this.selected && readable(this.selected) ? this.selected
      : this.records.find(row => row !== this.live && !row.completed
        && (this.records.length > this.capacity || !row.key && this.listeners.size) && readable(row));
    const selector = page?.selector;
    if (!page || !selector) return;
    const liveSettled = () => {
      const allocation = control.work.latestLiveAllocation;
      return (!allocation || allocation.terminal) && !control.work.writing
        && (page.completed || settledForHistory(control, selector));
    };
    if (page === this.live && !liveSettled()) return;
    page.historyAttempt = attempt;
    const current = () => this.owner === control && this.records.includes(page) && page.selector === selector && page.historyAttempt === attempt
      && (page !== this.live || liveSettled()) && control.sessionId === sessionId && control.snapshot.features?.generation === features?.generation
      && control.snapshot.presentationGeneration === presentationGeneration && control.snapshot.runnerSessionId === runnerSessionId
      && control.snapshot.state === 'ready' && !control.tabClosing;
    void control.work.history(selector, current).then(history => {
      if (!current()) return;
      if (!page.completed && !settledForHistory(control, selector, page !== this.live)) {
        page.historyAttempt = undefined;
        return;
      }
      // A committed result establishes settlement even with limited coverage.
      page.completed = true;
      if (history.incomplete && this.keepOutput(page, history)) {
        page.historyFallback = history.retrievalFailure ? 'unverified' : 'incomplete';
        this.publish();
        return;
      }
      page.historyFallback = undefined;
      this.releaseTranscript(page);
      page.history = history;
      page.refreshOrigins = false;
      void this.projectImages(page);
      this.publish();
    }, error => {
      if (!current()) return;
      page.historyFallback = 'unverified';
      this.publish();
      if (page !== this.selected || this.keepOutput(page)) return;
      presentHistory(this.notifications, page, error instanceof HistoryReadError ? error.status : 'failed');
    }).finally(() => {
      if (!current() && page.historyAttempt === attempt) page.historyAttempt = undefined;
      this.loadSelectedHistory();
    });
  }

  private keepOutput(page: Page, prefix?: HistoryPage) {
    // Compare only output already bound to this occurrence. Never append PTY
    // cells to the journal, which can use different wrapping and styling.
    const size = (text: string) => text.replace(/\x1b\[[\d;]*m|\s/g, '').length;
    const received = prefix ? size(prefix.text) : 0;
    if (page.history && page.history !== prefix) return size(page.history.text) >= received;
    const lines = page.cells?.lines ?? (page === this.live ? this.capture?.snapshot()?.lines : undefined);
    if (!lines) return false;
    let retained = 0;
    for (let i = 0; i < lines.length; i++) {
      retained += size(lines.at(i)!);
      if (retained > received) return true;
    }
    return false;
  }

  private settle(control = this.owner) {
    let changed = false;
    for (const page of this.records) {
      if (page.replayMode && !page.selector && page === this.live) {
        const lifecycle = control?.recovery?.connectedLifecycle;
        if (lifecycle && same(page.reference, lifecycle.reference)) {
          const completed = lifecycle.terminal || !!lifecycle.idleConversation;
          if (page.completed !== completed) { page.completed = completed; changed = true; }
        }
      }
      if (!page.selector) continue;
      const latest = latestPageAttempt(page.selector, this.attempts);
      const reference = control?.recovery?.connectedReference ?? control?.recovery?.saved?.reference;
      if (page === this.live && latest?.work && reference && !latest.uncertain && refersTo(page.selector, reference, latest.work)
        && (!page.reference || reference.family !== 'issue-run')) page.reference = reference;
      const completed = settledPage(page.selector, latest, control, page.completed);
      const revision = publishedRevision(latest?.work) ?? (page.publication || control?.operations?.publicationFor(page.selector));
      const published = revision && revision !== page.publication;
      if (published) page.publication = revision;
      if ((completed && !page.completed || published) &&
        (page.selector.run_mode === 'task-run' || page.selector.run_mode === 'issue-run')) {
        page.content?.retireExecutions();
        if (published && page.history?.publishedRevision !== revision || completed && !page.completed && page.history) {
          for (const message of page.history?.messages ?? []) {
            const origin = message.markdown?.origin;
            if (origin?.kind === 'execution') origin.lifetime.abort();
          }
          if (control?.work.capability?.reference_context_version === 1) {
            page.refreshOrigins = true;
            page.historyAttempt = undefined;
          }
        }
      }
      if (completed !== page.completed) {
        changed = true;
        page.completed = completed;
        if (!completed && page === this.live) this.clearHistory(page);
      }
    }
    return changed;
  }

  private releaseTranscript(page: Page) {
    if (!page.history) return;
    page.history = page.imageOutput = undefined;
    page.releaseImages?.();
    page.releaseImages = undefined;
  }

  // Work settlement and PTY delivery are independent. A prefix that was
  // useful on receipt may be overtaken before the next work boundary.
  private preferCapture(page: Page) {
    const history = page.history;
    if (!history?.incomplete || !this.keepOutput(page, history)) return false;
    page.historyFallback = history.retrievalFailure ? 'unverified' : 'incomplete';
    this.releaseTranscript(page);
    return true;
  }

  private clearHistory(page: Page) {
    page.historyFallback = page.historyAttempt = undefined;
    this.releaseTranscript(page);
    if (this.liveOnly === page) this.liveOnly = undefined;
  }

  begin(stream?: string) {
    this.cancelFrame();
    this.ready = undefined;
    this.open = undefined;
    this.pending = [];
    this.seen.clear();
    this.openings.clear();
    this.replay.clear();
    this.writer = undefined;
    this.batch = this.through = 0;
    if (this.slot) void checkpoint(this.slot, undefined);
    if (!stream || this.cold?.current) this.cold = undefined;
    this.slot = stream && 'pages:' + stream;
    if (this.slot) this.connection?.wake();
    const saved = this.slot && retained<RunnerPageState>(this.slot);
    if (!saved) {
      if (!this.cold) this.restoreImagePages();
      if (this.slot && this.records.length) this.publish();
      return;
    }
    const restored = saved.pages.map(page => ({ ...page, links: [...page.links] }));
    for (const page of this.records) { page.content?.clear(); page.releaseImages?.(); }
    this.capture?.dispose();
    this.capture = undefined;
    this.live = this.continuation = undefined;
    this.history.dispose();
    this.records = restored.filter(page => page.key || page.selector || page.history?.text.trim() || page.imageRecords?.length);
    for (const page of this.records) {
      if (!page.key && page.imageRecords?.length) page.history ??= { text: '', incomplete: true };
      if (!page.key && !page.history) Object.assign(page, { incomplete: true, cells: { first: 0, lines: [] } });
      void this.projectImages(page);
    }
    this.openings = new Map(Object.entries(saved.openings));
    this.replay = new Map(this.openings);
    this.inventoryOwnsReference = true;
    this.selected = saved.following ? undefined : this.records.find(page => page === restored[saved.selected]);
    this.following = !this.selected;
    this.restoredStream = saved.stream;
    this.through = saved.through;
    this.settle();
    this.publish();
  }

  private preference(reference: RecoveryReference, existing = false) {
    const page = this.live;
    if (existing && page) {
      if (!page.reference && page.selector && reference.family !== 'direct-run' && coversPage(page.selector, reference))
        page.reference = reference;
      // Keep the current capture through confirmation. Only replay or a verified
      // adoption may separate the new output from this tab's completed work.
      if (!same(page.reference, reference) && this.capture) this.capture.requested = reference;
    }
    if (!page) {
      if (this.capture?.received && !same(this.capture.requested, reference)) this.seal();
      this.capture ??= new PageCells(this.source, this.source.buffer.normal.cursorX, this.replayStart);
      this.capture.requested = reference;
    }
    if (page && same(page.reference, reference)) {
      if (!page.incomplete && !page.replayWarning && this.capture?.intact && (page.replayMode || page.links.length))
        return { intact: true };
      if (page.selector) return { turn: page.selector.direct_turn_id };
    }
    if (reference.family === 'direct-run') {
      if (this.directTurn && same(reference, this.directTurn.reference)) return { turn: this.directTurn.turn };
      const prior = this.records.find(record => same(reference, record.reference));
      if (prior?.selector) return { turn: prior.selector.direct_turn_id };
      if (this.records.some(({ selector }) => selector?.session_id === reference.session_id
        && selector.direct_generation_id === reference.generation_id)) return { unscoped: true };
    }
    return {};
  }

  private separateReplay(reference: RecoveryReference) {
    this.seal();
    erase(this.source);
    this.preference(reference);
    this.following = true;
    this.selected = undefined;
    this.publish();
  }

  receivedReplay() {
    if (this.live && this.capture?.requested) this.separateReplay(this.capture.requested);
    if (this.capture?.requested) this.capture.received = true;
  }

  private seal(followStart = false) {
    let discarded = false;
    this.continuation = undefined;
    if (!this.live && this.capture?.received) {
      // An independent cut overtook the receipt. Keep these cells without a selector.
      this.live = { links: [], completed: true, incomplete: true };
      this.records.push(this.live);
    }
    if (this.live && this.capture) {
      this.live.content?.seal();
      this.live.cells = this.capture.finish();
      this.preferCapture(this.live);
      if (!this.live.cells?.lines.some(line => line.replace(/\x1b\[[\d;]*m/g, '').trim())) {
        if (this.live.selector) {
          this.live.cells = { first: 0, lines: [] };
          this.live.incomplete = true;
        } else {
          const empty = this.live;
          this.remove(this.records.indexOf(empty));
          this.notifications.publish(empty, { tone: 'warning', text: msg('lifecycle.historyUnverified') });
          discarded = true;
        }
      } else if (this.following && !followStart && (this.live.content?.scrollTop !== undefined || this.liveViewport.awayFromLatest())) {
        this.live.top = this.source.buffer.normal.viewportY;
        this.following = false;
      }
    } else this.capture?.dispose();
    this.capture = undefined;
    this.live = undefined;
    if (this.following) this.selected = undefined;
    if (discarded) this.save?.();
  }

  opening(key: string, writer: string, batch: number, boundary: string) {
    if (this.seen.has(key)) return;
    // An attached stream can replay before Local Control connects. Its
    // checkpoint already identifies the admitted cuts. start also separates
    // deleted occurrences without readmitting them.
    if (batch <= (this.replay.get(writer) ?? 0)) return this.start(key, writer, batch);
    let page = this.live;
    const reader = this.connection;
    const recovery = this.owner?.recovery;
    const capture = this.capture;
    const pendingReplay = !page && capture?.requested?.family !== 'direct-run' && capture?.requested;
    const startup = !this.owner?.work?.latestLiveAllocation && (this.cold || recovery?.busy
      || this.continuation || page?.replayMode || !page && (recovery?.saved?.reference || this.records.some(record => record.selector) || this.fallback));
    if (!reader && (startup || pendingReplay)) return;
    if (!reader || !page && !startup && !pendingReplay && !this.records.some(record => record.selector))
      return this.start(key, writer, batch, reader?.bindings.get(boundary)?.page);
    return reader.opening(boundary).then(selector => {
      if (reader !== this.connection) return;
      // A Direct generation can emit startup output before any turn is bound.
      // An unbound opening cannot establish that replay belongs to different work.
      if (!selector && (pendingReplay || page?.replayMode && !page.key
        || startup && !this.owner?.work?.latestLiveAllocation)) return;
      // The first live boundary can follow replay before the recovery receipt.
      // Join it only to the authenticated Task or Issue that owns the replay.
      if (pendingReplay && selector && coversPage(selector, pendingReplay) && this.capture === capture
        && (!this.live || same(this.live.reference, pendingReplay))) {
        page = this.live ?? this.beginReplayPage(pendingReplay, pendingReplay.family);
      }
      if (!page) return this.start(key, writer, batch, selector);
      if (this.live !== page) return;
      if (selector && page.replayMode && page.reference?.family !== 'direct-run' && coversPage(selector, page.reference)) {
        page.selector = selector;
        page.content ??= new PageContent();
      }
      if (!selector || !same(selector, page.selector)) return this.start(key, writer, batch, selector);
      this.followStart = false;
      this.clearHistory(page);
      this.seen.add(key);
      this.openings.set(writer, Math.max(batch, this.openings.get(writer) ?? 0));
      page.key = key;
      this.continuation = undefined;
    });
  }

  start(key: string, writer: string, batch: number, selector?: PageSelector) {
    if (this.seen.has(key)) return;
    this.cold = undefined;
    this.seen.add(key);
    const prior = this.records.find(page => page.key === key || selector && same(page.selector, selector));
    this.seal(!prior && this.followStart);
    this.followStart = false;
    if (this.liveViewport.search.snapshot().open) this.liveViewport.search.close();
    erase(this.source);
    // During attachment replay, cuts of deleted pages still separate bytes.
    if (!prior && batch <= (this.replay.get(writer) ?? 0)) return;
    this.openings.set(writer, Math.max(batch, this.openings.get(writer) ?? 0));
    this.live = prior ?? { key, selector, completed: false, links: [] };
    if (!prior) this.records.push(this.live);
    const continuation = prior && prior.key !== key;
    const prefix = continuation ? prior.cells : undefined;
    if (continuation && prior !== this.records.at(-1)) {
      this.records.splice(this.records.indexOf(prior), 1);
      this.records.push(prior);
    }
    if (!this.live.key) this.live.incomplete = false;
    this.live.key = key;
    this.clearHistory(this.live);
    if (!prefix?.lines.length) {
      this.live.content?.clear(this.connection);
      this.live.content = new PageContent();
    }
    this.live.cells = undefined;
    this.capture = new PageCells(this.source, this.source.buffer.normal.cursorX, this.replayStart, prefix);
    if (this.following && (!prior || prior === this.records.at(-1))) this.selected = this.live;
    this.publish();
  }

  missingPrefix() {
    for (const page of this.records) if (page.key && page.cells === undefined) page.incomplete = true;
    this.pending = [];
    this.gap();
  }

  gap(cuts: Cut[] = []) {
    // Starts rotate synchronously, so the live page may already be a later occurrence.
    const keys = new Set(cuts.map(cut => cut.key).filter(Boolean));
    if (keys.size) {
      for (const page of this.records) if (page.key && keys.has(page.key)) page.incomplete = true;
    } else if (this.open) {
      this.open.page.incomplete = true;
      this.pending = this.pending.filter(span => span !== this.open);
    }
    this.open = undefined;
    for (const page of this.records) if (page.incomplete) page.content?.clear(this.connection, true);
    this.refresh();
    this.notify();
  }

  wake(stream: string, through: number) {
    if (this.connection?.stream && this.connection.stream !== stream) return;
    this.ready = { stream, through };
  }

  witness(anchor: Anchor, count: number, validity: RangeValidity, source: SourceRange) {
    if (this.connection && !this.connection.supportsContent) return;
    const end = this.capture?.position();
    if (end !== undefined && end >= count) return this.live?.content?.witness(anchor, end, count, validity, source);
  }

  commit(writer: string, batch: number, cuts: Cut[], anchors = new Map<number, (boundary: string) => boolean>()) {
    if (this.open && (this.writer !== writer || this.batch + 1 !== batch)) this.gap();
    this.writer = writer;
    this.batch = batch;
    let boundary = this.open?.start.boundary;
    let publication = false;
    let cursor = 0;
    for (const [index, bind] of anchors) {
      while (cursor < cuts.length) {
        const cut = cuts[cursor];
        if (cut.index > index || cut.index === index && cut.divider) break;
        boundary = cut.divider ? undefined : cut.boundary;
        cursor++;
      }
      if (boundary && bind(boundary)) publication = true;
    }
    if (!cuts.length && !publication) return;
    for (const cut of cuts) {
      if (cut.divider) {
        if (this.open?.start.boundary === cut.boundary) this.open.end = cut;
        else if (this.open) this.gap();
        this.open = undefined;
      } else {
        if (this.open) this.open.end = cut;
        const page = cut.key && this.records.find(p => p.key === cut.key);
        this.open = page ? { writer, batch, start: cut, page } : undefined;
        if (this.open) this.pending.push(this.open);
      }
    }
    this.needsRead = true;
  }

  private reconcile() {
    const reader = this.connection;
    if (reader?.stream && this.restoredStream !== reader.stream) {
      this.restoredStream = reader.stream;
      this.through = 0;
    }
    let links = this.records.reduce((sum, page) => sum + page.links.length, 0);
    this.pending = this.pending.filter(span => {
      const { start: { boundary }, writer, batch, end, page } = span;
      const binding = reader?.bindings.get(boundary);
      let link = page.links.find(l => l.writer === writer && l.batch === batch && l.boundary === boundary);
      if (!link && binding && reader?.stream) {
        if (page.selector && !same(page.selector, binding.page)) {
          page.incomplete = true;
          return false;
        }
        page.selector ??= binding.page;
        if (links >= boundaryLimit) { page.incomplete = true; return false; }
        link = { writer, batch, boundary, stream: reader.stream };
        page.links.push(link);
        links++;
        this.through = Math.max(this.through, binding.sequence);
      }
      if (!link) return true;
      if (!end) return span === this.open;
      if (end.divider) {
        if (link.divider !== end.divider &&
          !(binding && reader?.stream === link.stream && reader.complete(binding, end.divider))) return true;
        link.divider = end.divider;
      } else {
        const next = reader?.bindings.get(end.boundary);
        if (!next || !same(next.page, page.selector)) return true;
      }
      return false;
    });
    while (this.pending.length > boundaryLimit) this.pending.shift()!.page.incomplete = true;
    if (reader) for (const page of this.records) {
      if (page.incomplete) page.content?.clear(reader, true);
      else page.content?.resolve(reader, page.links, content => {
        if ((page.completed || page.publication) && content.origin?.kind === 'execution' &&
          (page.selector?.run_mode === 'task-run' || page.selector?.run_mode === 'issue-run'))
          content.origin.lifetime.abort();
        const capture = page.selector && this.owner?.snapshot.generatedImageFiles?.retainedWorkPage
          ? captureImages(page.selector, content, placement => this.saveImage(page, placement)) : undefined;
        return this.owner?.images.place(content, capture);
      });
    }
    this.settle();
    this.publish();
  }

  private saveImage(page: Page, image: PageImage) {
    if (!this.records.includes(page)) return;
    const rows = page.imageRecords ??= [];
    if (rows.some(row => row.executionId === image.executionId && row.contentId === image.contentId
      && row.image.imageId === image.image.imageId && row.inline?.node === image.inline?.node)) return;
    rows.push(image);
    if (this.savingImages) return;
    this.savingImages = true;
    queueMicrotask(() => {
      this.savingImages = false;
      if (this.owner && this.slot) void checkpoint(this.slot, this.state());
      this.save?.();
    });
  }

  setCapacity(value: number) {
    this.capacity = value;
    if (this.settle() || this.records.length > value) this.publish();
  }

  removable(index: number) {
    return !!this.records[this.position(index)]?.completed;
  }

  get idle() { return !this.live; }

  hasEarlier(index: number) {
    const end = this.position(index);
    return this.records.some((page, i) => i < end && page.completed);
  }

  private remove(index: number) {
    const [page] = this.records.splice(index, 1);
    if (page.selector) {
      if (same(page.selector, this.fallback)) this.inventoryOwnsReference = true;
      this.pendingImages = this.pendingImages?.filter(row => !same(row.page, page.selector));
    }
    this.history.remove(page);
    page.content?.clear(this.connection);
    page.releaseImages?.();
    if (this.open?.page === page) this.open = undefined;
    this.pending = this.pending.filter(span => span.page !== page);
    if (this.live === page) {
      if (this.liveOnly === page) this.liveOnly = undefined;
      this.continuation = undefined;
      this.capture?.dispose();
      this.capture = undefined;
      this.live = undefined;
    }
    if (this.selected === page) {
      this.selected = this.records[index];
      this.following = this.selected === this.live;
    }
    if (!this.records.length) {
      this.following = true;
    }
  }

  delete(index: number, earlier: boolean) {
    const position = this.position(index);
    if (!this.identity(index) || (!earlier && !this.records[position])) return;
    for (let i = earlier ? position - 1 : position; i >= (earlier ? 0 : position); i--)
      if (this.records[i].completed) this.remove(i);
    this.publish();
  }

  select(index: number) {
    this.followStart = false;
    const page = this.records[this.position(index)];
    const reviewLive = !!page && page === this.liveOnly;
    // A fresh selection can retry a broken read. Ordinary publication and
    // control observations must not repeatedly restart the same failed chain.
    const retry = page?.historyFallback === 'unverified' || page?.history?.retrievalFailure;
    if (retry && this.owner?.work.historyReady) page.historyAttempt = undefined;
    if ((!page && index !== 0) || !retry && !reviewLive && page === this.selected && this.following === (page === this.live)) return;
    if (reviewLive) this.liveOnly = undefined;
    this.selected = page;
    this.following = page === this.live;
    if (!this.source.element) return this.publish();
    if (this.pendingSelection) return;
    this.pendingSelection = true;
    queueMicrotask(() => {
      if (this.pendingSelection) this.publish();
    });
  }

  cancelStartFollow() { this.followStart = false; }

  follow(independent = false) {
    this.followStart = independent;
    if (this.live?.content) this.live.content.scrollTop = undefined;
    if (this.live?.completed) this.liveOnly = this.live;
    this.following = true;
    this.selected = this.live;
    this.publish();
    this.liveViewport.jumpToLatest();
  }

  private publish() {
    this.pendingSelection = false;
    if (!this.inventoryOwnsReference && this.fallback) {
      const saved = JSON.stringify(this.fallback);
      this.inventoryOwnsReference = this.records.some(page => JSON.stringify(page.selector) === saved);
    }
    while (this.records.length > this.capacity) {
      const index = this.records.findIndex(page => page.completed);
      if (index < 0) break;
      this.remove(index);
    }
    this.syncImagePages();
    let last: PageSelector | undefined;
    for (const page of this.records) if (page.completed && page.selector) last = page.selector;
    this.inventoryOwnsReference ||= !!last;
    const inventory = JSON.stringify(this.savedWorkPages);
    if (this.inventoryOwnsReference && last !== this.fallback || inventory !== this.savedInventory) {
      if (this.inventoryOwnsReference) this.fallback = last;
      this.savedInventory = inventory;
      this.save?.();
    }
    if (this.slot && (this.records.length || this.through || this.inventoryOwnsReference)) void checkpoint(this.slot, this.state());
    this.refresh();
    this.notify();
    this.loadSelectedHistory();
  }

  private cancelFrame() {
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);
    this.frame = undefined;
  }

  private presentLive() {
    if (this.frame !== undefined || !this.listeners.size || this.live !== this.selected) return;
    const page = this.live;
    this.frame = requestAnimationFrame(() => {
      this.frame = undefined;
      if (page === this.live && page === this.selected) this.present();
    });
  }

  private notify() {
    this.controls++;
    this.controlListeners.forEach(listener => listener());
    this.present();
  }

  private present() {
    this.cancelFrame();
    this.revision++;
    this.listeners.forEach(listener => listener());
  }

  reflow() {
    if (this.live?.content?.active) this.presentLive();
  }

  prepareReplayRemoval(first: number, end: number, hardLines: number) {
    const start = this.capture?.prepareReplayRemoval(first, end);
    if (start === false) return false;
    if (start !== undefined) this.live?.content?.removeLines(start, hardLines);
    return true;
  }

  parsed() {
    this.capture?.advance();
    const visible = this.live?.content?.active && this.selected === this.live;
    if (this.capture) this.live?.content?.seal(this.capture.frozenThrough, this.capture.first);
    if (this.live && this.preferCapture(this.live)) this.publish();
    else if (visible) this.presentLive();
    if (this.ready && !this.needsRead) this.connection?.wake(this.ready.stream, this.ready.through);
    this.ready = undefined;
    if (this.needsRead) {
      this.needsRead = false;
      if (this.connection) this.connection.wake();
      else this.reconcile();
    }
  }

  private refresh() {
    const page = this.selected;
    this.history.show(this.source, page === this.live && (!page?.history || page === this.liveOnly) ? undefined : page);
  }

  mixed() {
    const page = this.selected;
    if (page !== this.live || this.viewer) return this.viewer?.mixed;
    if (!page?.content?.active) return;
    const cells = this.capture?.snapshot();
    return cells && page.content.project(cells);
  }

  get displayTerminal() { return this.history.terminal; }
  get restoredViewer() { return this.history.restored; }
  trimHistory() {
    const spare = this.restoredViewer;
    this.history.trim();
    if (spare && spare !== this.viewer) this.notify();
  }
  theme() {
    this.history.theme(this.source);
    if (this.selected?.content?.active) this.notify();
  }

  dispose() {
    if (this.owner) this.owner.activityChanged = undefined;
    this.owner?.images?.syncPages([]);
    this.activityStore.dispose();
    this.cancelFrame();
    this.listeners.clear();
    this.controlListeners.clear();
    for (const page of this.records) { page.content?.clear(this.connection); page.releaseImages?.(); }
    this.owner = undefined;
    this.save = undefined;
    this.capture?.dispose();
    this.connection?.dispose();
    this.capture = this.connection = undefined;
    this.records = [];
    this.selected = this.live = this.continuation = undefined;
    this.pending = [];
    this.open = undefined;
    this.pendingSelection = false;
    this.history.dispose();
    if (this.slot) void checkpoint(this.slot, undefined);
  }
}
