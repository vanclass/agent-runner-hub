import { msg } from './i18n';
import { isInputDelivery, type WorkAttempt } from './runnerWork';
import type { RunnerControl, RunnerObservation, CommandAttempt } from './runnerControl';
import type { BriefResult } from './RunnerBrief';
import type { RunnerTypedRun } from './RunnerTypedRun';
import type { RunnerReferenceSelection } from './referenceSelection';


export type SubmissionReceipt = WorkAttempt | BriefResult | CommandAttempt
  | Awaited<ReturnType<RunnerTypedRun['submit']>>;

export function targetRejectionCode(receipt: SubmissionReceipt) {
  if (!('notSent' in receipt) || receipt.notSent || receipt.uncertain) return;
  const { submission, work } = receipt;
  if (submission?.phase === 'completed' && submission.state === 'accepted'
    && work?.origin === 'api' && work.submission_request_id === submission.id
    && work.owner === 'input_admission'
    && work.admission === 'rejected' && work.state === 'rejected' && work.terminal
    && work.work_id === null && work.started_event_id === 0) {
    if (work.run_mode === 'task-run'
      && (work.code === 'TARGET_BINDING_MISMATCH' || work.code === 'TARGET_REQUIRED')) return work.code;
    if (work.run_mode === 'subagent-run' && work.code === 'TARGET_BINDING_REQUIRED') return work.code;
  }
}

export const instructionCardKey = (instruction: string) => instruction.replace(/\s/g, '');

// This Runner route publishes a localized console line without the structured rejection tree.
const subagentTargetGuidance = new Set([
  'No Target selected. Use /target, then submit your instruction again. Your input is retained.',
  'Target이 선택되지 않았습니다. /target으로 선택한 뒤 지시를 다시 제출하세요. 입력은 보존됩니다.',
].map(instructionCardKey));

export function hasTargetRejectionDiagnostic(lines: string[], instruction: string,
  code: NonNullable<ReturnType<typeof targetRejectionCode>>) {
  const card = instruction.trim().split(/\r\n?|\n/).map(instructionCardKey);
  const rows = lines.map(instructionCardKey);
  const diagnostics: { start: number; matches: boolean }[] = [];
  const cardRows: (string | undefined)[] = [...rows];
  for (let index = 0; index < rows.length; index++) {
    if (code === 'TARGET_BINDING_REQUIRED') {
      if (subagentTargetGuidance.has(rows[index])) diagnostics.push({ start: index, matches: true });
      continue;
    }
    if (!rows[index].startsWith('\u2022')) continue;
    let end = index + 1;
    while (rows[end]?.startsWith('\u251c')) end++;
    const branch = rows.slice(index + 1, end);
    const reported = branch.find(row => /^\u251c[^:]+:TARGET_(BINDING_MISMATCH|REQUIRED)$/.test(row));
    if (!reported) continue;
    const operation = code === 'TARGET_REQUIRED' ? 'resolve_prompt_target' : 'validate_target_binding';
    const action = code === 'TARGET_REQUIRED' ? /^\u2514[^:]+:.*Target.*[.。]$/
      : /^\u2514[^:]+:.*\/target.*\/clear/;
    diagnostics.push({ start: index, matches: reported.endsWith(':' + code)
      && branch.some(row => /^\u251c[^:]+:/.test(row) && row.endsWith(':' + operation))
      && action.test(rows[end] ?? '') });
    // The rejection tree can quote the instruction. Only separate card rows can prove an echo.
    cardRows.fill(undefined, index, rows[end]?.startsWith('\u2514') ? end + 1 : end);
  }
  const cards = cardRows.flatMap((_, index) =>
    card.every((row, offset) => row === cardRows[index + offset]) ? [index + card.length] : []);
  if (cards.length !== 1) return false;
  const following = diagnostics.filter(diagnostic => diagnostic.start >= cards[0]);
  return following.length === 1 && following[0].matches;
}

export function submissionOutcome(control: RunnerControl, receipt: SubmissionReceipt, name: string) {
  if ('brief' in receipt) {
    return { state: receipt.status === 'completed' ? 'delivered' as const : receipt.status,
      detail: control.brief.detail };
  }
  if ('notSent' in receipt) {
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
    return { state: receipt.state === 'not-sent' || rejected ? 'rejected' as const
      : receipt.state === 'completed' ? 'delivered' as const : receipt.state,
    detail: rejected ? msg('work.rejected', { code: receipt.result?.code || '' })
      : receipt.admission.state === 'not-sent' ? receipt.admission.detail
        : receipt.state === 'unknown' ? msg('runtime.session.deliveryFailure', {
          diagnostic: receipt.result?.code || (receipt.admission.state === 'outcome-unknown' ? receipt.admission.detail : ''),
        }) : msg('interaction.commandSubmitted') };
  }
  const result = receipt.settlement;
  return { state: !result ? 'pending' as const : result.state === 'accepted' ? 'delivered' as const
    : result.state === 'not-sent' ? 'rejected' as const : result.state,
  detail: !result ? msg('brief.runRequesting') : result.state === 'accepted'
    ? msg('interaction.runDelivered') : result.detail };
}

/** One FIFO per composer owner. Items can settle later in their feature owners. */
export class SubmissionQueue {
  private tail?: Promise<void>;
  get pending() { return !!this.tail; }

  enqueue(deliver: () => Promise<void>) {
    const previous = this.tail ?? Promise.resolve();
    const next = previous.then(deliver, deliver).finally(() => {
      if (this.tail === next) this.tail = undefined;
    });
    this.tail = next;
    return next;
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
