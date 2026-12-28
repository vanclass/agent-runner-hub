import { isDigest, record, same, workloadDetail, type FeatureResult } from './runnerConfigContract';
import { controlTiming, submitRunnerFeature, type AuthenticatedRunnerConnection } from './runnerControlTransport';
import type { RunnerControl } from './runnerControl';

export type ReportPage = { run_mode: 'issue-run'; issue_run_id: string };
export type ReportIdentity = { page: ReportPage; purpose: 'interim' | 'final'; report_id: string };
export type ReportMetadata = ReportIdentity & { creation_order: string; created_at: string };
export type ReportControl = Pick<RunnerControl, 'snapshot' | 'authenticatedConnection' | 'when'>;
export const identity = ({ page, purpose, report_id }: ReportIdentity) =>
  JSON.stringify([page.issue_run_id, purpose, report_id]);

function check(ok: unknown, reason = 'REPORT_RESPONSE_INVALID'): asserts ok {
  if (!ok) throw new Error(reason);
}

function metadata(value: unknown, page: ReportPage): ReportMetadata {
  check(record(value) && same(value.page, page) && (value.purpose === 'interim' || value.purpose === 'final')
    && typeof value.report_id === 'string' && value.report_id.trim()
    && typeof value.creation_order === 'string' && /^\d+$/.test(value.creation_order)
    && typeof value.created_at === 'string' && value.created_at);
  return { page, purpose: value.purpose, report_id: value.report_id,
    creation_order: value.creation_order, created_at: value.created_at };
}

type Operation = 'issue_reports.list' | 'issue_reports.read';
export function supports(control: ReportControl, operation: Operation) {
  const cap = control.snapshot.features?.issueReports;
  return cap?.version === 1 && cap.operations.includes(operation);
}

export class ReportTransfer {
  constructor(private control: ReportControl, private connection: AuthenticatedRunnerConnection,
    private current: () => boolean) {}

  private async request(operation: Operation, fields: object) {
    const { control, connection } = this;
    const valid = () => this.current() && same(control.authenticatedConnection, connection);
    check(valid(), 'REPORT_SELECTION_CHANGED');
    check(supports(control, operation), operation + ' unavailable');
    const sent = await submitRunnerFeature(connection.id, 'issue_reports', { operation, api_version: 1, ...fields });
    if (sent.state !== 'submitted') throw new Error(sent.detail);
    check(sent.generation === connection.generation, 'REPORT_CONNECTION_CHANGED');
    const result = await control.when<FeatureResult | false>(() => {
      if (!valid()) return false;
      return control.snapshot.features?.results.find(item => item.id === sent.id && item.feature === 'issue_reports'
        && item.operation === operation && !['sending', 'queued', 'pending-interaction'].includes(item.state));
    }, controlTiming.completionMs);
    check(valid() && result, 'REPORT_RECEIPT_UNAVAILABLE');
    check(result.state === 'accepted' && result.phase === 'completed' && record(result.reply),
      workloadDetail(result) || result.code || 'REPORT_REQUEST_FAILED');
    return result.reply;
  }

  async list(page: ReportPage) {
    // A continuation has no snapshot token. Restart once if the collection shifted.
    const first = await this.scan(page);
    if (first) return first;
    const restarted = await this.scan(page);
    check(restarted, 'REPORT_COLLECTION_CHANGED');
    return restarted;
  }

  private async scan(page: ReportPage) {
    const entries = new Map<string, ReportMetadata>();
    const diagnostics: unknown[] = [];
    let offset = 0, baseline;
    for (;;) {
      const reply = await this.request('issue_reports.list', { page, offset }).catch(reason => {
        if (offset && String(reason).includes('REPORT_OFFSET_INVALID')) return;
        throw reason;
      });
      if (!reply) return;
      const { coverage, total_count, unaccepted_interim_count, issue_status, completion_status,
        final_report_status, next_offset, reports } = reply;
      check(same(reply.page, page) && Array.isArray(reports) && Array.isArray(reply.diagnostics)
        && (coverage === 'observed' || coverage === 'incomplete')
        && typeof total_count === 'number' && Number.isSafeInteger(total_count) && total_count >= 0
        && typeof unaccepted_interim_count === 'number' && Number.isSafeInteger(unaccepted_interim_count)
        && unaccepted_interim_count >= 0 && typeof issue_status === 'string'
        && (completion_status === null || typeof completion_status === 'string') && typeof final_report_status === 'string');
      const status = { coverage, total_count, unaccepted_interim_count, issue_status, completion_status, final_report_status };
      if (baseline && !same(baseline, status)) return;
      baseline = status;
      diagnostics.push(...reply.diagnostics);
      for (const value of reports) {
        const item = metadata(value, page);
        const key = identity(item);
        if (entries.has(key)) return;
        entries.set(key, item);
      }
      if (next_offset === null) {
        if (entries.size !== total_count) return;
        const ordered = [...entries.values()].sort((a, b) => {
          const difference = BigInt(a.creation_order) - BigInt(b.creation_order);
          return difference < 0n ? -1 : difference > 0n ? 1 : 0;
        });
        return { ...status, diagnostics, reports: ordered, empty: coverage === 'observed' && !diagnostics.length
          && !total_count && !unaccepted_interim_count && final_report_status === 'none' };
      }
      check(typeof next_offset === 'number' && Number.isSafeInteger(next_offset) && next_offset > offset
        && next_offset === offset + reports.length + reply.diagnostics.length);
      offset = next_offset;
    }
  }

  async read(item: ReportMetadata) {
    const { page, purpose, report_id } = item;
    let offset = 0, digest = '';
    const chunks: Uint8Array[] = [];
    let total: number | undefined;
    for (;;) {
      const reply = await this.request('issue_reports.read', { page, purpose, report_id, offset, sha256: digest });
      const { sha256, total_bytes, data_base64, next_offset } = reply;
      check(same(metadata(reply.report, page), item) && reply.offset === offset && isDigest(sha256)
        && (!digest || digest === sha256) && typeof total_bytes === 'number' && Number.isSafeInteger(total_bytes)
        && total_bytes > 0 && (total === undefined || total === total_bytes) && typeof data_base64 === 'string');
      digest = sha256;
      total = total_bytes;
      const binary = atob(data_base64);
      check(binary.length && btoa(binary) === data_base64);
      chunks.push(Uint8Array.from(binary, c => c.charCodeAt(0)));
      offset += binary.length;
      check(offset <= total && next_offset === (offset === total ? null : offset));
      if (next_offset === null) break;
    }
    const bytes = new Uint8Array(offset);
    let index = 0;
    for (const chunk of chunks) { bytes.set(chunk, index); index += chunk.length; }
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    check(Array.from(hash, b => b.toString(16).padStart(2, '0')).join('') === digest, 'REPORT_DIGEST_MISMATCH');
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  }
}
