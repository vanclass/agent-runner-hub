import { record, type FeatureResult } from './runnerConfigContract';
import type { PageSelector } from './runnerPageStream';
import type { RunnerControl } from './runnerControl';
import type { WorkAttempt, WorkObservation } from './runnerWork';
import type { RecoveryReference } from './RunnerRecovery';

export class HistoryReadError extends Error {
  constructor(readonly status: 'unavailable' | 'unverified' | 'failed' | 'incomplete') {
    super(status);
  }
}

type Range = { start: number; end: number };
export type HistoryMessage = Range & { code?: Range[]; framed?: boolean };
export type HistoryPage = { text: string; incomplete: boolean; messages?: HistoryMessage[] };

const historySgr = /\x1b\[[\d;]*m/g;

// Only offsets recorded for the presenter's inline style can supply
// missing delimiters. Coalesced slices may contain several Hub SGR runs.
export function historySource({ text }: HistoryPage, message: HistoryMessage) {
  let cursor = message.start, source = '';
  for (const span of message.code ?? []) {
    const value = text.slice(span.start, span.end).replace(historySgr, '');
    if (!value || /[\r\n]|``/.test(value)) return;
    const delimiter = value.includes('`') ? '``' : '`';
    const pad = value.trim() && (/^`|`$/.test(value) || value.startsWith(' ') && value.endsWith(' ')) ? ' ' : '';
    source += text.slice(cursor, span.start) + delimiter + pad + value + pad + delimiter;
    cursor = span.end;
  }
  source += text.slice(cursor, message.end);
  if (message.framed) {
    if (!source.startsWith('\r\n\r\n') || !source.endsWith('\r\n')) return;
    source = source.slice(4, -2);
  }
  return source.replaceAll('\r\n', '\n');
}

// Each journal chunk has a transport final. Only the completed
// presentation terminates the line, including across cursor responses.
class AgentRanges {
  readonly messages: HistoryMessage[] = [];
  private current?: HistoryMessage;
  private invalid = false;
  private timing = false;
  private leading = true;

  append(start: number, end: number, style: string, body: string, terminate: boolean, boundary: boolean) {
    if (!this.current) {
      this.current = { start, end: start };
      this.invalid = !boundary;
      this.timing = false;
      this.leading = true;
    }
    const message = this.current;
    if (style === 'activity-marker') {
      this.invalid ||= !this.leading || this.timing;
      message.framed = true;
      message.start = message.end = end;
    } else if (style === 'presentation-structure' || style === 'presentation-muted') {
      this.invalid ||= !message.framed;
      this.timing = true;
    } else {
      this.invalid ||= this.timing || !!style && style !== 'presentation-inline-code';
      this.leading &&= !body.trim();
      if (style === 'presentation-inline-code') {
        const code = message.code ??= [];
        const last = code.at(-1);
        if (last?.end === start) last.end = end;
        else code.push({ start, end });
      }
      message.end = end;
    }
    if (terminate) {
      if (!this.invalid && message.end > message.start) this.messages.push(message);
      this.reset();
    }
  }

  reset() {
    this.current = undefined;
  }
}

function matches(page: PageSelector, work: WorkObservation) {
  const id = work.work_id;
  // Design Advisor journals use Runner's subagent owner even for Design Work.
  const advisor = page.run_mode === 'subagent-run' && id?.kind === 'subagent_turn'
    && (work.run_mode === 'design-run' && id.role_id === 'design_advisor'
      || work.run_mode === 'language-run' && id.role_id === 'language_advisor');
  if (!id || work.run_mode !== page.run_mode && !advisor || work.admission !== 'admitted') return false;
  switch (id.kind) {
    case 'task': return id.id === page.task_workload_id;
    case 'issue': return id.id === page.issue_run_id;
    case 'direct_turn': return id.id === page.direct_turn_id;
    case 'subagent_turn': return id.id === page.subagent_run_id && work.execution_id === page.invocation_id
      && id.role_id === page.role_id && id.workload_name === page.workload_name && id.original_session_id === page.original_session_id;
    default: return false;
  }
}

export function coversPage(page: PageSelector, ref?: RecoveryReference) {
  if (!ref) return false;
  switch (ref.family) {
    case 'task-run': return page.run_mode === ref.family && ref.task_workload_id === page.task_workload_id
      && ref.repository_namespace === page.repository_namespace && ref.task_number === page.task_number;
    case 'issue-run': return page.run_mode === ref.family && ref.issue_run_id === page.issue_run_id;
    case 'direct-run': return (page.run_mode === 'direct-run' || page.run_mode === 'pure-direct-run')
      && ref.session_id === page.session_id && ref.generation_id === page.direct_generation_id;
  }
}

export function refersTo(page: PageSelector, ref: RecoveryReference | undefined, work: WorkObservation) {
  return coversPage(page, ref) && (ref?.family !== 'direct-run'
    || matches(page, work) && ref.source_exec_run_id === (work.execution_id || work.work_id?.id));
}

export function latestPageAttempt(page: PageSelector, attempts: readonly WorkAttempt[]) {
  let latest: WorkAttempt | undefined;
  for (const attempt of attempts) {
    const work = attempt.work;
    if (!attempt.notSent && work && matches(page, work) && (!latest?.work || latest.work.event_id < work.event_id))
      latest = attempt;
  }
  return latest;
}

export function settledPage(page: PageSelector, attempt: WorkAttempt, control?: RunnerControl) {
  const work = attempt.work;
  if (attempt.uncertain || !work) return false;
  if (!work.terminal || work.state !== work.outcome || work.state === 'unknown' || work.state === 'rejected') return false;
  const recovery = control?.recovery;
  const lifecycle = recovery?.connectedLifecycle;
  if (refersTo(page, recovery?.lastDetached?.reference, work)) return false;
  if (refersTo(page, lifecycle?.reference ?? recovery?.saved?.reference, work)) {
    return !!(lifecycle?.terminal || lifecycle?.idleConversation);
  }
  if (work.state === 'succeeded') return true;
  switch (work.run_mode) {
    case 'issue-run': return work.owner === 'issue_lifecycle'
      && (work.state === 'incomplete' || work.state === 'interrupted');
    case 'task-run': return work.owner === 'task_termination' && work.state === 'interrupted'
      || work.owner === 'task_preparation' && (work.state === 'failed' || work.state === 'interrupted');
    case 'direct-run':
    case 'pure-direct-run':
      // A settled native turn may still own a recoverable Direct generation.
      return work.owner === 'direct_settlement' && !!recovery?.contextReconciled
        && (work.state === 'failed' || work.state === 'interrupted');
    case 'language-run':
    case 'design-run':
    case 'art-run':
    case 'subagent-run': {
      const signal = control?.snapshot.observation?.subagent_run;
      return !!(control?.observationFresh && !control.snapshot.deliveryIncomplete && signal
        && control.snapshot.observation?.run_mode === work.run_mode
        && signal.runner_session_id && signal.runner_session_id === control.snapshot.runnerSessionId
        && signal.subagent_run_id === page.subagent_run_id && signal.invocation_id === page.invocation_id
        && signal.role_id === page.role_id && signal.workload_name === page.workload_name
        && work.owner === 'subagent_settlement'
        && ['execution_failed', 'admission_failed', 'closed'].includes(signal.session_state));
    }
    default: return false;
  }
}

export function settledForHistory(control: RunnerControl, page: PageSelector) {
  const { recovery, work, snapshot: { observation, deliveryIncomplete, state } } = control;
  if (state !== 'ready' || !control.observationFresh || deliveryIncomplete || !observation
    || recovery.busy || recovery.adoptionUnresolved || work.writing
    || coversPage(page, recovery.lastDetached?.reference)) return false;
  const latest = latestPageAttempt(page, work.presentedAttempts);
  if (latest && !settledPage(page, latest, control)) return false;
  const target = recovery.saved?.reference;
  if (target && recovery.outcome === 'recovered') return !coversPage(page, target);
  if (recovery.failure && recovery.outcome !== 'absent' || recovery.lastDetached
    || work.latestLiveAllocation || observation.execution.owned_execution_alive
    || observation.attention.suspension_status !== 'inactive'
    || observation.attention.foreground_interaction_active) return false;
  const evidence = work.restartEvidence;
  if (evidence !== 'settled' || work.activity === 'interrupted') {
    if (evidence !== 'attention' && evidence !== 'settled' || !latest || latest !== work.current
      || work.presentedAttempts.some(a => !a.notSent && !a.work?.terminal)) return false;
  }
  const lifecycle = recovery.connectedLifecycle;
  if (lifecycle) return lifecycle.terminal || !!lifecycle.idleConversation;
  return !recovery.saved?.reference && (recovery.contextReconciled
    || ['subagent-run', 'design-run', 'art-run', 'language-run'].includes(observation.run_mode));
}

const styles: Record<string, string> = {
  'runner-submitted-card': '38;2;255;255;255;48;2;48;48;48',
  'presentation-heading': '1;38;2;205;214;244',
  'presentation-code': '38;2;205;214;244',
  'presentation-inline-code': '38;2;137;220;235',
  'presentation-muted': '38;2;147;153;178',
  'presentation-structure': '38;2;147;153;178',
  'presentation-action': '38;2;137;180;250',
  'presentation-required-action': '38;2;86;212;221',
  'presentation-success': '1;38;2;166;227;161',
  'presentation-progress': '1;38;2;137;180;250',
  'presentation-failure': '1;38;2;243;139;168',
  'presentation-warning': '1;38;2;249;226;175',
  'activity-heading': '1;38;2;242;242;242',
  'activity-marker': '38;2;147;153;178',
  'activity-text': '38;2;204;204;204',
};

export async function readHistory(page: PageSelector, request: (cursor: string) => Promise<FeatureResult>): Promise<HistoryPage> {
  const allowed = new Set(['instruction', 'completion', page.run_mode === 'issue-run' ? 'reporter' : 'agent_message']);
  if (page.run_mode === 'task-run') allowed.add('published_revision');
  const cursors = new Set<string>();
  let cursor = '', text = '', incomplete = false, sequence = -1, fragment = '', completed = false;
  let visible = false, boundary = true;
  const ranges = new AgentRanges();
  const snapshot = (incomplete: boolean) => ranges.messages.length
    ? { text, incomplete, messages: ranges.messages } : { text, incomplete };
  const partial = (status: HistoryReadError['status'] = 'unverified') => {
    if (!visible) throw new HistoryReadError(incomplete ? 'incomplete' : status);
    return snapshot(true);
  };
  do {
    const result = await request(cursor).catch(() => undefined);
    if (!result) return partial();
    const { state, phase, reply } = result;
    if (state === 'failure' || state === 'not-sent') return partial('failed');
    if (phase === 'completed' && state === 'rejected')
      return partial(result.code === 'WORK_HISTORY_UNAVAILABLE' || record(reply) && reply.code === 'WORK_HISTORY_UNAVAILABLE'
        ? 'unavailable' : 'failed');
    if (state !== 'accepted' || phase !== 'completed' || !record(reply) || !Array.isArray(reply.items)
      || typeof reply.next_cursor !== 'string' || cursors.has(reply.next_cursor)
      || reply.coverage !== 'observed' && reply.coverage !== 'incomplete') return partial();
    incomplete ||= reply.coverage === 'incomplete';
    for (const item of reply.items) {
      if (completed || !item || !allowed.has(item.kind) || !Number.isSafeInteger(item.sequence) || item.sequence < sequence
        || fragment && (item.kind !== fragment || sequence !== item.sequence)
        || typeof item.text !== 'string' || typeof item.style !== 'string' || typeof item.final_fragment !== 'boolean'
        || typeof item.terminate_line !== 'boolean' || item.terminate_line && !item.final_fragment)
        return partial();
      if (item.kind !== 'agent_message' || sequence !== item.sequence) ranges.reset();
      sequence = item.sequence;
      fragment = item.final_fragment ? '' : item.kind;
      completed = item.kind === 'completion' && item.final_fragment;
      const style = item.style.replace(/^class:/, '');
      const sgr = Object.hasOwn(styles, style) ? styles[style] : '';
      // Only the renderer can emit terminal controls. Authored text is never a PTY stream.
      const body = item.text.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '').replaceAll('\n', '\r\n');
      visible ||= !!body.trim();
      const start = text.length;
      text += sgr ? '\x1b[' + sgr + 'm' + body + '\x1b[0m' : body;
      if (item.kind === 'agent_message')
        ranges.append(start, text.length, style, body, item.terminate_line, boundary);
      boundary = item.terminate_line;
      if (boundary) text += '\r\n';
    }
    cursor = reply.next_cursor;
    cursors.add(cursor);
  } while (cursor);
  return completed && visible ? snapshot(incomplete) : partial();
}
