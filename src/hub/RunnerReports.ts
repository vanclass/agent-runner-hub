import { writeText } from '@tauri-apps/plugin-clipboard-manager';
import { record, same } from './runnerConfigContract';
import type { RunnerControl } from './runnerControl';
import type { RunnerPages } from './RunnerPages';
import { identity, ReportTransfer, supports, type ReportIdentity, type ReportMetadata,
  type ReportPage } from './issueReportTransport';

type Collection = Awaited<ReturnType<ReportTransfer['list']>>;
export type ReportMark = ReportIdentity & { copied: boolean; dismissed: boolean };

export function reportMarks(value: unknown): ReportMark[] | undefined {
  if (!Array.isArray(value)) return;
  const marks = value.flatMap<ReportMark>(item => {
    if (!record(item) || !record(item.page) || item.page.run_mode !== 'issue-run'
      || typeof item.page.issue_run_id !== 'string' || !item.page.issue_run_id
      || item.purpose !== 'interim' && item.purpose !== 'final'
      || typeof item.report_id !== 'string' || !item.report_id || !item.copied && !item.dismissed) return [];
    return [{ page: { run_mode: 'issue-run', issue_run_id: item.page.issue_run_id },
      purpose: item.purpose, report_id: item.report_id, copied: item.copied === true, dismissed: item.dismissed === true }];
  });
  return marks.length ? marks : undefined;
}

type Control = Pick<RunnerControl, 'snapshot' | 'authenticatedConnection' | 'when' | 'work' | 'recovery'>;
type Pages = Pick<RunnerPages, 'selector' | 'index' | 'subscribe' | 'controlsRevision'>;

export class RunnerReports {
  private marks = new Map<string, ReportMark>();
  private collections = new Map<string, Collection>();
  private selection?: ReportPage;
  private observation?: string;
  private lastReceipt?: { issue: string; report: string };
  private refresh?: object;
  private copying?: string;
  private error?: string;
  private copyError?: string;
  private failedCopy?: string;
  private unsubscribe: () => void;
  private disposed = false;
  private revision = 0;
  private listeners = new Set<() => void>();
  subscribe = (notify: () => void) => {
    this.listeners.add(notify);
    return () => { this.listeners.delete(notify); };
  };
  snapshot = () => this.revision;
  private publish() {
    this.revision++;
    this.listeners.forEach(notify => notify());
  }

  constructor(private control: Control, private pages: Pages, private changed: () => void, saved?: ReportMark[]) {
    for (const mark of saved ?? []) this.marks.set(identity(mark), mark);
    let revision = pages.controlsRevision;
    this.unsubscribe = pages.subscribe(() => {
      if (revision === pages.controlsRevision) return;
      revision = pages.controlsRevision;
      this.observe();
    });
  }

  dispose() {
    this.disposed = true;
    this.refresh = undefined;
    this.unsubscribe();
  }

  get saved() { return this.marks.size ? [...this.marks.values()] : undefined; }

  get state() {
    const page = this.selection;
    if (!page) return;
    const collection = this.collections.get(page.issue_run_id);
    return { ...collection, page, loading: !!this.refresh, error: this.error, copyError: this.copyError,
      empty: !!collection?.empty && !this.error && !this.refresh,
      canRead: !!this.control.authenticatedConnection && supports(this.control, 'issue_reports.read'),
      copying: this.copying, failedCopy: this.failedCopy, reports: (collection?.reports ?? []).map(item => {
        const key = identity(item), mark = this.marks.get(key);
        return { ...item, copied: !!mark?.copied, dismissed: !!mark?.dismissed };
      }) };
  }

  private page() {
    const selected = this.pages.selector(this.pages.index);
    if (selected) return selected.run_mode === 'issue-run' ? selected.issue_run_id : undefined;
    const { observation } = this.control.snapshot;
    if (this.pages.index || observation?.run_mode !== 'issue-run') return;
    return (observation.issue_run_execution_ownership ?? observation.issue_run_execution)?.issue_run_id;
  }

  observe() {
    if (this.disposed) return;
    const id = this.page(), { authenticatedConnection: connection, snapshot, work, recovery } = this.control;
    const { observation } = snapshot;
    const live = observation?.issue_run_execution_ownership ?? observation?.issue_run_execution;
    const current = work.current?.work;
    const receipt = snapshot.results.find(r => r.command.trim() === '/report' && r.phase === 'completed'
      && r.state === 'accepted' && r.ownerStatus === 'SUCCESS' && r.issueRunId && r.reportId);
    if (receipt?.issueRunId && receipt.reportId)
      this.lastReceipt = { issue: receipt.issueRunId, report: receipt.reportId };
    const expected = this.lastReceipt?.issue === id ? this.lastReceipt?.report : undefined;
    const signature = JSON.stringify([id, connection, snapshot.features?.issueReports,
      live && live.issue_run_id === id ? [live, observation?.issue_run_execution, observation?.issue_run_pause_status, snapshot.activity] : null,
      current && current.work_id?.id === id ? [current.event_id, current.owner_revision, current.state, current.terminal] : null,
      recovery.outcome, expected]);
    if (signature === this.observation) return;
    this.observation = signature;
    this.discover(id, expected);
    this.publish();
  }

  private discover(id: string | undefined, expected: string | undefined) {
    const connection = this.control.authenticatedConnection;
    if (this.selection?.issue_run_id !== id || !connection) {
      this.selection = id ? { run_mode: 'issue-run', issue_run_id: id } : undefined;
      this.copyError = undefined;
    }
    this.refresh = undefined;
    this.error = undefined;
    const page = this.selection;
    if (!page) return;
    if (!connection || !supports(this.control, 'issue_reports.list')) {
      this.error = connection ? 'issue_reports.list unavailable' : 'REPORT_CONNECTION_UNAVAILABLE';
      return;
    }
    const token = this.refresh = {};
    const valid = () => this.refresh === token && same(connection, this.control.authenticatedConnection);
    void new ReportTransfer(this.control, connection, valid).list(page).then(collection => {
      if (!valid()) return;
      this.collections.set(page.issue_run_id, collection);
      if (expected && !collection.reports.some(item => item.purpose === 'interim' && item.report_id === expected))
        this.error = 'REPORT_RECEIPT_UNVERIFIED';
    }).catch(reason => {
      if (valid()) this.error = String(reason);
    }).finally(() => {
      if (this.refresh === token) {
        this.refresh = undefined;
        this.publish();
        this.changed();
      }
    });
  }

  private selected(target: ReportIdentity) {
    if (this.disposed || !same(this.selection, target.page) || this.page() !== target.page.issue_run_id) return;
    return this.collections.get(target.page.issue_run_id)?.reports.find(item => identity(item) === identity(target));
  }

  private mark({ page, purpose, report_id }: ReportMetadata, field: 'copied' | 'dismissed') {
    const key = identity({ page, purpose, report_id });
    this.marks.set(key, { page, purpose, report_id, copied: false, dismissed: false, ...this.marks.get(key), [field]: true });
    this.changed();
  }

  dismiss(target: ReportIdentity) {
    const item = this.selected(target);
    if (!item) return;
    if (this.failedCopy === identity(item)) this.copyError = undefined;
    this.mark(item, 'dismissed');
    this.publish();
  }

  async copy(target: ReportIdentity) {
    const item = this.selected(target), connection = this.control.authenticatedConnection;
    if (!item || !connection || this.copying || this.marks.get(identity(item))?.dismissed) return false;
    const page = this.selection;
    const valid = () => page === this.selection && same(connection, this.control.authenticatedConnection)
      && !this.marks.get(identity(item))?.dismissed && same(this.selected(item), item);
    this.copying = identity(item);
    this.copyError = undefined;
    this.publish();
    try {
      const text = await new ReportTransfer(this.control, connection, valid).read(item);
      if (!valid()) return false;
      await writeText(text);
      if (!valid()) return false;
      this.mark(item, 'copied');
      return true;
    } catch (reason) {
      if (valid()) {
        this.failedCopy = identity(item);
        this.copyError = String(reason);
      }
      return false;
    } finally {
      this.copying = undefined;
      if (!this.disposed) this.publish();
    }
  }
}
