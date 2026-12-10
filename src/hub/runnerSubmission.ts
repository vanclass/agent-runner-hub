import { msg, type HubText } from './i18n';
import type { RunnerStatusNotifications } from './RunnerStatusNotifications';
import { isInputDelivery, type WorkAttempt } from './runnerWork';
import type { RunnerControl, RunnerObservation, CommandAttempt } from './runnerControl';
import type { BriefResult } from './RunnerBrief';
import type { RunnerTypedRun } from './RunnerTypedRun';
import type { RunnerReferenceSelection } from './referenceSelection';
import type { IBuffer, IBufferCell, IBufferLine } from '@xterm/xterm';


export type SubmissionReceipt = WorkAttempt | BriefResult | CommandAttempt
  | Awaited<ReturnType<RunnerTypedRun['submit']>>;

export async function submitInstruction(control: RunnerControl, text: string, brief: boolean,
  selection: RunnerReferenceSelection, prepare: boolean, assertDestination: () => void,
  assignment?: { beforeDelivery: () => void }) {
  assertDestination();
  if (prepare) {
    await selection.preflight(!!assignment);
    selection.assertReadyForDelivery();
    assertDestination();
  }
  assignment?.beforeDelivery();
  const lease = selection.deliveryLease;
  const receipt = brief ? await control.brief.submit(text, lease) : await control.work.submit(text, lease);
  if (!selection.ownsPendingReferences) selection.finishSubmission(false);
  return receipt;
}

const taskRejections = new Map<string, { operation: string; action: string | RegExp }>([
  ['TARGET_MALFORMED', { operation: 'parse_target_block', action: /.+[.。]$/ }],
  ['TARGET_BINDING_MISMATCH', {
    operation: 'validate_target_binding', action: /.*\/target.*\/clear.*[.。]$/,
  }],
  ['TARGET_REQUIRED', { operation: 'resolve_prompt_target', action: /.*Target.*[.。]$/ }],
  ['CODEX_PROFILE_MISSING', {
    operation: 'resolve_named_codex_profile',
    action: 'Use /account Add or Select to configure an existing runtime Codex profile.',
  }],
  ['CODEX_PROFILE_ROOT_INVALID', {
    operation: 'discover_codex_profiles',
    action: 'Fix the codex profile root path and rerun the runner.',
  }],
  ['CODEX_PROFILE_NAME_CASE_COLLISION', {
    operation: 'discover_codex_profiles',
    action: 'Rename or remove one of the conflicting local profile directories, then rerun the runner.',
  }],
]);

export function submissionRejectionCode(receipt: SubmissionReceipt) {
  if (!('notSent' in receipt) || receipt.notSent || receipt.uncertain) return;
  const { submission, work } = receipt;
  if (submission?.phase === 'completed' && submission.state === 'accepted'
    && work?.origin === 'api' && work.submission_request_id === submission.id
    && work.owner === 'input_admission'
    && work.admission === 'rejected' && work.state === 'rejected' && work.terminal
    && work.work_id === null && work.started_event_id === 0) {
    if (work.run_mode === 'task-run' && taskRejections.has(work.code)) return work.code;
    if (work.run_mode === 'subagent-run' && (work.code === 'TARGET_BINDING_REQUIRED'
      || work.code === 'SUBAGENT_RUN_REPORT_REQUIRED'
      || work.code === 'SUBAGENT_RUN_SELECT_ROLE_OR_NEW_SESSION')) return work.code;
  }
}

export const instructionCardKey = (instruction: string) => instruction.replace(/\s/g, '');

type TerminalRow = { text: string; submitted: boolean; firstRgb?: number; lastRgb?: number };

// Runner's submitted-input frame uses the runner-submitted-card semantic style.
function submittedCell(cell: IBufferCell | undefined) {
  return cell?.isBgRGB() && cell.getBgColor() === 0x303030
    && cell.isFgRGB() && cell.getFgColor() === 0xffffff;
}

function terminalRow(line: IBufferLine, cell: IBufferCell): TerminalRow {
  const text = line.translateToString(true);
  if (!text.trim()) return { text, submitted: false };
  const row: TerminalRow = { text, submitted: true };
  let first = true;
  for (let column = 0; column < line.length; column++) {
    const current = line.getCell(column, cell);
    if (!current?.getChars().trim()) continue;
    const rgb = current.isFgRGB() ? current.getFgColor() : undefined;
    if (first) row.firstRgb = rgb;
    first = false;
    row.lastRgb = rgb;
    row.submitted &&= !!submittedCell(current);
  }
  return row;
}

export function submissionOutputRows(buffer: IBuffer, start: number): TerminalRow[] {
  const rows: TerminalRow[] = [];
  const cell = buffer.getNullCell();
  for (let index = start; index <= buffer.baseY + buffer.cursorY; index++) {
    const line = buffer.getLine(index);
    if (!line) continue;
    const row = terminalRow(line, cell);
    const prior = rows.at(-1);
    if (line.isWrapped && prior) {
      if (!prior.text.trim()) prior.firstRgb = row.firstRgb;
      prior.text += row.text;
      if (row.text.trim()) {
        prior.submitted &&= row.submitted;
        prior.lastRgb = row.lastRgb;
      }
    } else rows.push({ ...row, submitted: row.submitted && !line.isWrapped });
  }
  return rows;
}

// These Runner routes publish complete localized console lines outside the submitted card.
const subagentGuidance = {
  TARGET_BINDING_REQUIRED: [
    'No Target selected. Use /target, then submit your instruction again. Your input is retained.',
    'Target이 선택되지 않았습니다. /target으로 선택한 뒤 지시를 다시 제출하세요. 입력은 보존됩니다.',
  ],
  SUBAGENT_RUN_REPORT_REQUIRED: [
    'Select a Project report with /handoff.',
    '/handoff로 프로젝트 보고서를 선택하세요.',
  ],
  SUBAGENT_RUN_SELECT_ROLE_OR_NEW_SESSION: [
    'Subagent Run could not proceed (SUBAGENT_RUN_SELECT_ROLE_OR_NEW_SESSION). Your input is retained. Use /run for a new session after a settled failure; an unverified session requires evidence inspection.',
    'Subagent Run을 진행할 수 없습니다(SUBAGENT_RUN_SELECT_ROLE_OR_NEW_SESSION). 입력은 보존됩니다. 실패가 확정된 뒤 /run으로 새 세션을 시작하세요. 미검증 세션은 증거 확인이 필요합니다.',
  ],
};

function consoleGuidanceCount(rows: string[], expected: string[]) {
  const messages = expected.map(instructionCardKey);
  return rows.filter((first, start) => first && messages.some(message => {
    // Runner may physically wrap the console message before xterm receives it.
    let text = first;
    for (let index = start + 1; text.length < message.length && message.startsWith(text)
      && rows[index]; index++) text += rows[index];
    return text === message;
  })).length;
}

function rejectionTree(rows: TerminalRow[], start: number) {
  const branches: string[] = [];
  for (let index = start; index < rows.length;) {
    const field = rows[index++];
    if (!/^[\u251c\u2514]/.test(field.text)) break;
    let text = field.text;
    let endRgb = field.lastRgb;
    // Runner can publish a physical CRLF within a styled tree field. Continue
    // through the same span, stopping at another tree marker or output boundary.
    while (index < rows.length && endRgb !== undefined) {
      const next = rows[index];
      if (!next.text || /^[\u2022\u251c\u2514]/.test(next.text) || next.firstRgb !== endRgb) break;
      text += next.text;
      endRgb = next.lastRgb;
      index++;
    }
    if (text.startsWith('\u2514')) return { branches, action: text };
    branches.push(text);
  }
  return { branches, action: '' };
}

export function hasCommandRejectionDiagnostic(lines: TerminalRow[], result: { code?: string; command: string }) {
  const { code, command } = result;
  if (code !== 'UNKNOWN_SLASH_BLOCKED_BY_STATE' && code !== 'RUNNER_COMMAND_USAGE_INVALID'
    && code !== 'COMMAND_NOT_ALLOWED_IN_STATE') return false;
  // The last row is still at the cursor. Wait for the action line to finish.
  const rows = lines.slice(0, -1).map(row => ({ ...row, text: row.submitted ? '' : row.text.trim() }));
  const matches: boolean[] = [];
  for (let index = 0; index < rows.length; index++) {
    if (!/^\u2022\s*(?:Input rejected|입력 거부됨)$/.test(rows[index].text)) continue;
    const { branches, action } = rejectionTree(rows, index + 1);
    if (!branches.some(row => /^\u251c\s*(?:Code|코드):\s*([A-Z_]+)$/.exec(row)?.[1] === code)) continue;
    if (branches.some(row => /^\u251c\s*(?:Input|입력):/.test(row)
      && row.slice(row.indexOf(':') + 1).trim() === command.trim())) {
      matches.push(/^\u2514\s*(?:Action|조치):\s*\S/.test(action));
    }
  }
  return matches.length === 1 && matches[0];
}

export function hasSubmissionRejectionDiagnostic(lines: TerminalRow[], instruction: string,
  code: NonNullable<ReturnType<typeof submissionRejectionCode>>) {
  const card = instruction.trim().split(/\r\n?|\n/).map(instructionCardKey).join('\n');
  const matchingEnds: number[] = [];
  for (let start = 0; start < lines.length;) {
    if (!lines[start].submitted) {
      start++;
      continue;
    }
    let end = start + 1;
    while (end < lines.length && (lines[end].submitted || !lines[end].text.trim())) end++;
    const text = lines.slice(start, end).map(row => instructionCardKey(row.text)).join('\n');
    if (text.trim() === card) matchingEnds.push(end);
    start = end;
  }
  if (matchingEnds.length !== 1) return false;
  const start = matchingEnds[0];
  let end = start;
  while (end < lines.length && !lines[end].submitted) end++;
  const rows = lines.slice(start, end).map(row => ({ ...row, text: instructionCardKey(row.text) }));
  if (code in subagentGuidance) {
    return consoleGuidanceCount(rows.map(row => row.text), subagentGuidance[code as keyof typeof subagentGuidance]) === 1;
  }
  const expected = taskRejections.get(code);
  if (!expected) return false;
  const diagnostics: boolean[] = [];
  for (let index = 0; index < rows.length; index++) {
    if (!rows[index].text.startsWith('\u2022')) continue;
    const { branches, action } = rejectionTree(rows, index + 1);
    const reported = branches
      .map(row => /^\u251c[^:]+:([A-Z_]+)$/.exec(row)?.[1])
      .filter(value => value !== undefined && taskRejections.has(value));
    if (!reported.length) continue;
    const guidance = /^\u2514[^:]+:(.+)$/.exec(action)?.[1];
    const completeAction = guidance !== undefined && (typeof expected.action === 'string'
      ? guidance === instructionCardKey(expected.action)
      : expected.action.test(guidance));
    diagnostics.push(reported.length === 1 && reported[0] === code
      && branches.some(row => /^\u251c[^:]+:/.test(row) && row.endsWith(':' + expected.operation))
      && completeAction);
  }
  return diagnostics.length === 1 && diagnostics[0];
}

export function submissionOutcome(control: RunnerControl, receipt: SubmissionReceipt, name: string) {
  if ('brief' in receipt) {
    const admission = receipt.runRequest ?? receipt.stagingRequest;
    if (admission?.state === 'not-sent') return {
      state: 'not-sent' as const, detail: msg('runtime.entry.unsent', { reason: admission.detail }),
    };
    return { state: receipt.status === 'completed' ? 'delivered' as const : receipt.status,
      detail: control.brief.detail };
  }
  if ('notSent' in receipt) {
    if (receipt.notSent) return { state: 'not-sent' as const,
      detail: msg('runtime.entry.unsent', { reason: receipt.submission?.code || msg('work.unavailable') }) };
    const state = control.work.delivery(receipt, control.observationFresh ? control.snapshot.observation : undefined);
    if (isInputDelivery(receipt.work) && (state === 'delivered' || state === 'rejected')) {
      const result = receipt.work?.result;
      const reason = result && typeof result === 'object' && 'reason' in result && typeof result.reason === 'string' ? result.reason : '';
      const code = reason || (receipt.work?.work_id?.kind === 'issue_input' ? receipt.work.code : '');
      return { state, detail: state === 'delivered' ? msg('work.inputDelivered') : msg('work.inputRejected', { code }) };
    }
    return { state, detail: state === 'rejected'
      ? msg('work.rejected', { code: receipt.work?.code || receipt.submission?.code || '' })
      : state === 'delivered' ? receipt.work?.started_event_id
        ? msg('work.started', { name, event: receipt.work.started_event_id })
        : receipt.work?.state === 'delivered' ? '' : msg('work.liveStarted', { name })
        : msg('work.retained', { state: state === 'unknown' ? state : receipt.work?.state || 'pending' }) };
  }
  if ('state' in receipt) {
    const rejected = receipt.state === 'completed' && receipt.result?.state !== 'accepted';
    return { state: rejected ? 'rejected' as const
      : receipt.state === 'completed' ? 'delivered' as const : receipt.state,
    detail: rejected ? msg('work.rejected', { code: receipt.result?.code || '' })
      : receipt.admission.state === 'not-sent' ? receipt.admission.detail
        : receipt.state === 'not-sent' ? msg('runtime.entry.unsent', { reason: receipt.result?.code || '' })
        : receipt.state === 'unknown' ? msg('runtime.session.deliveryFailure', {
          diagnostic: receipt.result?.code || (receipt.admission.state === 'outcome-unknown' ? receipt.admission.detail : ''),
        }) : msg('interaction.commandSubmitted') };
  }
  const result = receipt.settlement;
  return { state: !result ? 'pending' as const : result.state === 'accepted' ? 'delivered' as const : result.state,
  detail: !result ? msg('brief.runRequesting') : result.state === 'accepted'
    ? msg('interaction.runDelivered') : result.detail };
}

/** One FIFO per composer owner. Items can settle later in their feature owners. */
export function presentSubmission(notifications: RunnerStatusNotifications, source: object,
  detail: HubText | undefined, uncertainInput = false) {
  if (typeof detail === 'object') {
    if (detail.key === 'work.rejected') {
      notifications.publish(source, { text: msg('lifecycle.submissionRejected', { code: detail.values?.code }) });
      return;
    }
    if (['lifecycle.submissionBlocked', 'lifecycle.submissionResult', 'work.inputRejected',
      'runtime.session.deliveryFailure'].includes(detail.key)) {
      notifications.publish(source, { text: detail });
      return;
    }
    if (uncertainInput && detail.key === 'work.retained' && detail.values?.state === 'unknown') {
      notifications.publish(source, { text: msg('lifecycle.submissionUnverified'), tone: 'warning' }, true);
      return;
    }
  }
  notifications.remove(source);
}

export class SubmissionQueue {
  private tail?: Promise<void>;
  get pending() { return !!this.tail; }

  enqueue<T>(deliver: () => Promise<T>) {
    const previous = this.tail ?? Promise.resolve();
    // Retire the tail before callers awaiting this delivery resume, so `pending` is current for them.
    const result = previous.then(deliver).finally(() => {
      if (this.tail === next) this.tail = undefined;
    });
    const next: Promise<void> = result.then(() => {}, () => {});
    this.tail = next;
    return result;
  }
}

export class FailedSubmissionDrafts {
  private readonly drafts: { text: string; selection?: RunnerReferenceSelection }[] = [];
  get pending() { return this.drafts.length > 0; }

  retain(text: string, selection?: RunnerReferenceSelection, origin?: RunnerReferenceSelection) {
    if (selection && !selection.unbind()) {
      origin?.retainFailed(selection);
      selection.unbind();
    }
    this.drafts.push({ text, selection });
  }

  restore(into: RunnerReferenceSelection) {
    if (into.hasDraft || !into.available) return;
    const draft = this.drafts[0];
    if (draft?.selection) {
      into.takeFrom(draft.selection);
      draft.selection.dispose();
    }
    this.drafts.shift();
    return draft?.text;
  }

  transferTo(destination: FailedSubmissionDrafts) {
    destination.drafts.push(...this.drafts.splice(0));
  }

  dispose() { for (const draft of this.drafts.splice(0)) draft.selection?.dispose(); }
}
