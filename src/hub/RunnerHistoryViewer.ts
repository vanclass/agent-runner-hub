import { Terminal } from '@xterm/xterm';
import { logScrollback } from './runnerPageCells';
import { loadHistoryRows } from './runnerHistoryRows';
import { measureHistoryGlyphs } from './historyGlyphWidths';
import { RunnerLogViewportState } from './runnerLogViewportState';
import type { PageContent, PageSnapshot } from './pageContent';
import type { HistoryPage } from './runnerPageHistory';
import type { HistoryImages } from './runnerPageImages';
import { historyOutput } from './outputRenderers';
import { t } from './i18n';

type Page = { cells?: PageSnapshot; history?: HistoryPage; incomplete?: boolean; replayWarning?: boolean;
  historyFallback?: 'unverified' | 'incomplete';
  top?: number; content?: PageContent;
  scrollTop?: number; imageOutput?: HistoryImages };
type Mixed = ReturnType<PageContent['project']>;

export function historyWarning(page?: Page) {
  if (page?.historyFallback === 'incomplete') return t('lifecycle.historyCoverageIncomplete');
  if (page?.historyFallback || page?.history?.retrievalFailure) return t('lifecycle.historyUnverified');
  if (page?.history) return page.history.incomplete ? t('lifecycle.historyCoverageIncomplete') : '';
  return page?.incomplete || page?.replayWarning ? t('lifecycle.historyUnverified') : '';
}

class HistoryView {
  readonly terminal: Terminal;
  readonly logViewport: RunnerLogViewportState;

  constructor(source: Terminal) {
    this.terminal = new Terminal({ disableStdin: true, cols: source.cols, rows: source.rows,
      theme: source.options.theme, scrollback: logScrollback, fontFamily: source.options.fontFamily,
      minimumContrastRatio: source.options.minimumContrastRatio });
    this.logViewport = new RunnerLogViewportState(this.terminal);
  }

  ready = false;
  mixed?: Mixed;
  restored?: { owner: Page; output: React.ReactNode[] };

  leave(page: Page) {
    const { terminal, logViewport } = this;
    const { viewportY, baseY } = terminal.buffer.normal;
    if (this.ready && !this.mixed && !this.restored) page.top = viewportY < baseY ? viewportY : undefined;
    if (logViewport.search.snapshot().open) logViewport.search.close();
    terminal.clearSelection();
  }

  async render(page: Page, suffix: string) {
    const host = this.terminal.element;
    if (this.ready) {
      // Recycle only a drained parser. Keep its previous rows off screen
      // until xterm has painted this snapshot.
      if (host) host.style.visibility = 'hidden';
      this.terminal.reset();
    }
    this.ready = false;
    const finish = () => {
      if (this.disposed) return;
      if (page.top !== undefined) RunnerLogViewportState.scrollTo(this.terminal, page.top);
      const target = this.terminal.element;
      if (target) {
        measureHistoryGlyphs(this.terminal);
        const painted = this.terminal.onRender(() => {
          painted.dispose();
          target.style.visibility = '';
          this.ready = true;
        });
        this.terminal.refresh(0, this.terminal.rows - 1);
      } else this.ready = true;
    };
    if (!page.history && page.cells && !suffix) {
      await Promise.resolve();
      if (this.disposed) return;
      const loaded = await loadHistoryRows(this.terminal, page.cells.lines, () => this.disposed);
      if (this.disposed) return;
      if (loaded) return finish();
      this.terminal.reset();
    }
    const text = page.history?.text ?? page.cells!.lines.join('\r\n');
    const prefix = '\x1b[?25l';
    // Yield between parser batches. One pending slice bounds cancelled work.
    // xterm keeps split Unicode and SGR state and paints the completed update.
    // Dense styled snapshots contain many escape bytes per cell. Keep the
    // slice close to two thousand rows without exceeding the input cap.
    const batch = Math.min(512 * 1024, Math.max(256 * 1024,
      Math.ceil(text.length * 2000 / (page.cells?.lines.length || logScrollback))));
    if (text.length <= batch) return this.terminal.write(prefix + text + suffix, finish);
    let offset = 0;
    const next = () => {
      if (this.disposed) return;
      const start = offset;
      offset += batch;
      const part = (start ? '' : prefix + '\x1b[?2026h') + text.slice(start, offset);
      if (offset < text.length) this.terminal.write(part, next);
      else this.terminal.write(part + suffix + '\x1b[?2026l', finish);
    };
    next();
  }

  private disposed = false;
  dispose() {
    this.disposed = true;
    this.terminal.dispose();
  }
}

type Entry = { page: Page; snapshot: PageSnapshot | HistoryPage; suffix: string; view: HistoryView };

// Only the attached reader keeps a previous terminal. Navigation never
// transfers a pending parser or its viewport callback to another page.
export class RunnerHistoryViewer {
  private recent: Entry[] = [];
  private current?: Entry;

  get active() { return this.current?.view; }
  get restored() { return this.recent.find(entry => entry.view.restored)?.view; }
  get terminal() { return this.recent[0]?.view.terminal; }

  show(source: Terminal, page?: Page) {
    const snapshot = page?.history ?? page?.cells;
    const warning = historyWarning(page);
    const suffix = warning ? '\r\n' + warning : '';
    const mixed = !page?.history && page?.cells && page.content?.active ? page.content.project(page.cells) : undefined;
    const previous = this.current;
    const hit = this.recent.find(entry => entry.page === page && entry.snapshot === snapshot
      && entry.suffix === suffix && (page?.history || !!entry.view.mixed === !!mixed));
    if (previous && previous !== hit) {
      previous.view.leave(previous.page);
      if (!previous.view.ready) this.remove(previous.page);
    }
    this.current = undefined;
    if (!page || !snapshot) return;

    let entry = hit;
    if (entry) {
      this.recent.splice(this.recent.indexOf(entry), 1);
    } else {
      const obsolete = this.recent.findIndex(item => item.page === page);
      const limit = source.element?.isConnected ? 2 : 1;
      const recycled = obsolete >= 0 ? this.recent.splice(obsolete, 1)[0]
        : this.recent.length >= limit ? this.recent.pop() : undefined;
      let view: HistoryView;
      if (recycled?.view.ready && !recycled.view.mixed && !recycled.view.restored && !mixed) {
        view = recycled.view;
      } else {
        recycled?.view.dispose();
        view = new HistoryView(source);
      }
      entry = { page, snapshot, suffix, view };
      // Wait for historical image bindings before rendering Markdown with local destinations.
      if (page.history && (page.imageOutput || !page.history.attachments?.some(row => row.imageId))) {
        // The ordinary xterm viewer is bounded. Longer transcripts use the
        // same read-only DOM reader as Markdown to retain every row.
        const width = Math.max(1, Math.min(40, source.cols));
        const rows = page.history.text.replace(/\x1b\[[\d;]*m/g, '').replaceAll('\t', '        ').split('\n')
          .reduce((total, line) => total + Math.max(1, Math.ceil(line.length * 2 / width)), 0);
        const output = historyOutput(page.history, view.logViewport.copy, suffix, page.imageOutput, rows >= logScrollback);
        if (output) view.restored = { owner: page, output };
      }
      if (mixed || view.restored) view.ready = true;
      else view.render(page, suffix);
    }
    if (!page.history)
      entry.view.mixed = mixed && warning ? { ...mixed, lines: [...page.cells!.lines, warning] } : mixed;
    this.recent.unshift(entry);
    this.current = entry;
  }

  remove(page: Page) {
    const index = this.recent.findIndex(entry => entry.page === page);
    if (index < 0) return;
    const [entry] = this.recent.splice(index, 1);
    if (this.current === entry) this.current = undefined;
    entry.view.dispose();
  }

  trim() {
    for (const entry of [...this.recent]) if (entry !== this.current) this.remove(entry.page);
  }

  theme(source: Terminal) {
    for (const { view } of this.recent) view.terminal.options.theme = source.options.theme;
  }

  dispose() {
    this.current = undefined;
    this.trim();
  }
}
