import { referenceContexts, sameContext, type ReferenceContext } from './referenceContext';
import { record, type FeatureResult } from './runnerConfigContract';
import type { PageSelector } from './runnerPageStream';
import type { RunnerControl } from './runnerControl';
import { failedBeforeExecution, workStartOrder, type WorkAttempt, type WorkObservation } from './runnerWork';
import { workReference, type RecoveryReference } from './RunnerRecovery';

export class HistoryReadError extends Error {
  constructor(readonly status: 'unavailable' | 'unverified' | 'failed' | 'incomplete') {
    super(status);
  }
}

type Range = { start: number; end: number };
export type HistoryMessage = Range & { code?: Range[]; framed?: boolean;
  markdown?: { origin?: ReferenceContext; source: string; contentId: string; executionId: string } };
export type HistoryAttachment = { at: number; referenceId?: string; imageId?: string; executionId?: string;
  startOffset?: number; endOffset?: number; messageStart?: number };
export type HistoryPage = { text: string; incomplete: boolean; messages?: HistoryMessage[];
  referenceOption?: boolean;
  retrievalFailure?: HistoryReadError['status'];
  attachments?: HistoryAttachment[]; publishedRevision?: string };

const historySgr = /\x1b\[[\d;]*m/g;

// Only offsets recorded for the presenter's inline style can supply
// missing delimiters. Coalesced slices may contain several Hub SGR runs.
export function historySource({ text }: HistoryPage, message: HistoryMessage) {
  if (message.markdown) return message.markdown.source;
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

// Older retained messages can carry inline-code styles without source Markdown.
class AgentRanges {
  private current?: HistoryMessage;
  private invalid = false;
  private timing = false;
  private leading = true;

  append(start: number, end: number, style: string, body: string, boundary: boolean) {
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
  }

  range(explicit: boolean) {
    const range = this.current;
    if (range && range.end > range.start && (explicit || !this.invalid)) return range;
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
    // Specialist recovery supplies no replay. Its saved pages still need their retained history.
    default: return false;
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
    if (!attempt.notSent && work && matches(page, work) && (!latest?.work
      || workStartOrder(latest.work) < workStartOrder(work)
      || workStartOrder(latest.work) === workStartOrder(work) && latest.work.event_id < work.event_id))
      latest = attempt;
  }
  return latest;
}

export function settledPage(page: PageSelector, attempt: WorkAttempt | undefined, control?: RunnerControl, retained = false) {
  const work = attempt?.work;
  const recovery = control?.recovery;
  const lifecycle = recovery?.connectedLifecycle;
  const owns = (ref?: RecoveryReference) => work ? refersTo(page, ref, work) : coversPage(page, ref);
  if (owns(recovery?.lastDetached?.reference)) return false;
  const connected = lifecycle && owns(lifecycle.reference);
  if (connected && !lifecycle.terminal && !lifecycle.idleConversation) return false;
  if (!connected && owns(recovery?.saved?.reference) && (recovery?.busy || recovery?.adoptionUnresolved)) return false;
  if (!attempt) return retained || !!connected && page.run_mode !== 'direct-run' && page.run_mode !== 'pure-direct-run';
  if (attempt.uncertain || !work || !work.terminal || work.state !== work.outcome
    || work.state === 'unknown' || work.state === 'rejected') return false;
  if (connected) return true;
  if (work.state === 'succeeded') return true;
  switch (work.run_mode) {
    case 'issue-run': return (work.owner === 'issue_lifecycle' || work.owner === 'workload_detach')
      && (work.state === 'incomplete' || work.state === 'interrupted');
    case 'task-run': return work.owner === 'task_termination' && work.state === 'interrupted'
      || work.owner === 'input_admission' && failedBeforeExecution(work)
      || work.owner === 'task_preparation' && (work.state === 'failed' || work.state === 'interrupted');
    case 'direct-run':
    case 'pure-direct-run':
      // A settled native turn may still own a recoverable Direct generation.
      return work.owner === 'direct_settlement' && (retained || !!recovery?.contextReconciled && !owns(recovery.saved?.reference))
        && (work.state === 'failed' || work.state === 'interrupted');
    case 'language-run':
    case 'design-run':
    case 'art-run':
    case 'subagent-run': {
      const signal = control?.snapshot.observation?.subagent_run;
      const current = control?.observationFresh && !control.snapshot.deliveryIncomplete && signal
        && control.snapshot.observation?.run_mode === work.run_mode
        && signal.runner_session_id && signal.runner_session_id === control.snapshot.runnerSessionId
        && signal.subagent_run_id === page.subagent_run_id && signal.invocation_id === page.invocation_id
        && signal.role_id === page.role_id && signal.workload_name === page.workload_name;
      return current ? work.owner === 'subagent_settlement'
        && ['execution_failed', 'admission_failed', 'closed'].includes(signal.session_state) : retained;
    }
    default: return false;
  }
}

export function settledForHistory(control: RunnerControl, page: PageSelector, historical = false) {
  const { recovery, work, snapshot: { observation, deliveryIncomplete, state } } = control;
  if (state !== 'ready' || !control.observationFresh || deliveryIncomplete || !observation
    || !recovery || recovery.busy || work.writing
    || coversPage(page, recovery.lastDetached?.reference)) return false;
  const latest = latestPageAttempt(page, work.presentedAttempts);
  const allocation = work.latestLiveAllocation;
  if (latest && !settledPage(page, latest, control)) {
    const returnedAdvisor = (page.run_mode === 'subagent-run' || page.run_mode === 'art-run')
      && !latest.uncertain && allocation?.terminal && matches(page, allocation) && work.restartEvidence === 'settled';
    if (!returnedAdvisor) return false;
  }
  const target = recovery.saved?.reference;
  if (historical && !latest) {
    // A different recovered or detached workload cannot own this selector.
    // History v2 itself requires a committed result before serving the page.
    const lifecycle = recovery.connectedLifecycle;
    if (lifecycle && coversPage(page, lifecycle.reference)) return lifecycle.terminal || !!lifecycle.idleConversation;
    if (coversPage(page, target)) return false;
    if (target || recovery.lastDetached || allocation) return true;
  }
  if (recovery.adoptionUnresolved) return false;
  if (target && recovery.outcome === 'recovered') return !coversPage(page, target);
  if (recovery.failure && recovery.outcome !== 'absent' || recovery.lastDetached
    || allocation && !allocation.terminal || observation.execution.owned_execution_alive
    || observation.attention.suspension_status !== 'inactive'
    || observation.attention.foreground_interaction_active) return false;
  const evidence = work.restartEvidence;
  if (evidence !== 'settled' || work.activity === 'interrupted') {
    if (evidence !== 'attention' && evidence !== 'settled' || !latest || latest !== work.current
      || work.presentedAttempts.some(a => !a.notSent && !a.work?.terminal)) return false;
  }
  const lifecycle = recovery.connectedLifecycle;
  if (lifecycle) return lifecycle.terminal || !!lifecycle.idleConversation;
  return !workReference(recovery.saved?.reference) && (recovery.contextReconciled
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
  'activity-added-count': '38;2;19;161;14',
  'activity-removed-count': '38;2;197;15;31',
  'presentation-error': '1;38;2;243;139;168',
  'presentation-diff-added': '38;2;205;214;244;48;2;33;58;43',
  'presentation-diff-removed': '38;2;147;153;178;48;2;74;34;29',
  'presentation-diff-context': '38;2;147;153;178',
  'runner-executed-command': '38;2;205;214;244',
  'runner-completion': '38;2;255;255;255',
  'runner-completion-meta': '38;2;147;153;178',
  'runner-success': '38;2;166;227;161',
  'runner-failed': '38;2;243;139;168',
  'runner-error': '38;2;243;139;168',
  'runner-warning': '38;2;249;226;175',
  'runner-info': '38;2;137;180;250',
  'runner-muted': '38;2;147;153;178',
  'usage-title': '1;38;2;205;214;244',
  'usage-muted': '38;2;147;153;178',
  'usage-value': '38;2;255;255;255',
};

const visibleKinds = ['instruction', 'agent_message', 'output', 'reporter', 'completion'];
type TranscriptRecord = { origin?: ReferenceContext; kind: string; sequence: number; spans: { style: string; text: string }[];
  data: Record<string, unknown>; terminate: boolean; markdown?: HistoryMessage['markdown'] };
const identifier = (value: unknown) => typeof value === 'string' && value.length > 0 ? value : undefined;
const plain = (value: string) => value.replace(/\r\n/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '');
const bodyOf = (item: TranscriptRecord) => item.spans.map(span => span.text).join('');

class Transcript {
  private records: TranscriptRecord[] = [];
  private fragment?: TranscriptRecord;
  private agent?: TranscriptRecord;
  private incomplete = false;

  append(item: unknown, contexts?: Map<number, ReferenceContext | undefined>) {
    if (!record(item) || typeof item.kind !== 'string' || !Number.isInteger(item.sequence)
      || typeof item.text !== 'string' || typeof item.style !== 'string'
      || typeof item.final_fragment !== 'boolean' || typeof item.terminate_line !== 'boolean'
      || item.terminate_line && !item.final_fragment) {
      this.flushPartial();
      this.incomplete = true;
      return;
    }
    if (this.fragment && (this.fragment.kind !== item.kind || this.fragment.sequence !== item.sequence)) this.flushPartial();
    const origin = item.kind === 'markdown' ? contexts?.get(item.sequence as number) : undefined;
    const current = this.fragment ??= { kind: item.kind, sequence: item.sequence as number, spans: [], data: item, terminate: false, origin };
    if (current.origin && (!sameContext(current.origin, origin) || item.execution_id !== current.data.execution_id
      || item.content_id !== current.data.content_id)) current.origin = undefined;
    current.spans.push({ style: item.style.replace(/^class:/, ''), text: item.text });
    if (item.final_fragment) this.commit(current, item.terminate_line);
  }

  private flushPartial() {
    if (!this.fragment) return;
    if (visibleKinds.includes(this.fragment.kind)) this.records.push(this.fragment);
    this.fragment = this.agent = undefined;
    this.incomplete = true;
  }

  private commit(item: TranscriptRecord, terminate: boolean) {
    this.fragment = undefined;
    item.terminate = terminate;
    if (item.kind === 'markdown') {
      const contentId = identifier(item.data.content_id), executionId = identifier(item.data.execution_id);
      const source = bodyOf(item);
      if (this.agent && !this.agent.markdown && contentId && executionId && source) {
        if (this.agent.sequence !== item.sequence) item.origin = undefined;
        // Runner can publish one accepted message in several committed chunks.
        // A terminated or already attributed message is its own occurrence.
        const end = this.records.length - 1;
        let start = end;
        while (start > 0) {
          const previous = this.records[start - 1];
          if (previous.kind !== 'agent_message' || previous.sequence !== this.agent.sequence
            || previous.terminate || previous.markdown) break;
          start--;
        }
        if (this.records[end] === this.agent && start < end) {
          const chunks = this.records.splice(start, end - start);
          this.agent.spans = [...chunks.flatMap(chunk => chunk.spans), ...this.agent.spans];
        }
        this.agent.markdown = { origin: item.origin, source, contentId, executionId };
      }
      return;
    }
    if (item.kind !== 'attachment') this.agent = item.kind === 'agent_message' ? item : undefined;
    if (visibleKinds.includes(item.kind) || item.kind === 'attachment' || item.kind === 'published_revision')
      this.records.push(item);
  }

  finish(incomplete: boolean, status: HistoryReadError['status'] = 'unverified'): HistoryPage {
    this.flushPartial();
    const page: HistoryPage = { text: '', incomplete: incomplete || this.incomplete };
    const messages: HistoryMessage[] = [], attachments: HistoryAttachment[] = [];
    const publicationRows = this.records.filter(item => item.kind === 'output' || item.kind === 'completion')
      .flatMap(item => [...bodyOf(item).matchAll(/(?:Revision|리비전) · ([0-9a-f]{7,64})\b/g)].map(match => match[1]));
    const shown = new Set(publicationRows);
    let agent: HistoryMessage | undefined;
    for (const item of this.records) {
      if (item.kind === 'attachment') {
        const attachment = historyAttachment(item.data, page.text.length, agent);
        if (attachment) attachments.push(attachment);
        continue;
      }
      if (item.kind === 'published_revision') {
        const revision = plain(bodyOf(item)).trim();
        if (!revision) continue;
        page.publishedRevision = revision;
        if (shown.has(revision)) continue;
        shown.add(revision);
      }
      agent = appendRecord(page, item);
      if (agent) messages.push(agent);
    }
    if (!page.text.replace(historySgr, '').trim() && !attachments.length) throw new HistoryReadError(status);
    if (messages.length) page.messages = messages;
    if (attachments.length) page.attachments = attachments;
    return page;
  }
}

function appendRecord(page: HistoryPage, item: TranscriptRecord) {
  const ranges = item.kind === 'agent_message' ? new AgentRanges() : undefined;
  const start = page.text.length;
  const boundary = !start || page.text.endsWith('\r\n') || page.text.endsWith('\r\n\x1b[0m');
  for (const { style, text } of item.spans) {
    const at = page.text.length;
    const body = plain(text).replaceAll('\n', '\r\n');
    const sgr = Object.hasOwn(styles, style) ? styles[style] : '';
    page.text += body && sgr ? '\x1b[' + sgr + 'm' + body + '\x1b[0m' : body;
    ranges?.append(at, page.text.length, style, body, boundary);
  }
  const ended = item.terminate || /\n(?:\x1b\[0m)?$/.test(page.text.slice(-6));
  const range = item.markdown ? ranges?.range(true) ?? { start, end: page.text.length }
    : ended ? ranges?.range(false) : undefined;
  if (item.terminate) page.text += '\r\n';
  return range && item.markdown ? { ...range, markdown: item.markdown } : range;
}

function historyAttachment(data: Record<string, unknown>, at: number, message?: HistoryMessage): HistoryAttachment | undefined {
  const referenceId = identifier(data.reference_id), executionId = identifier(data.execution_id);
  if (referenceId) return { at, referenceId };
  const imageId = identifier(data.image_id);
  if (!imageId || !/^[a-f0-9]{32}$/.test(imageId) || !executionId) return;
  const attachment = { at, imageId, executionId };
  const { start_offset: start, end_offset: end } = data;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || (start as number) < 0 || (start as number) >= (end as number))
    return attachment;
  return { ...attachment, startOffset: start as number, endOffset: end as number,
    messageStart: message?.markdown?.executionId === executionId ? message.start : undefined };
}

export async function readHistory(_page: PageSelector, request: (cursor: string) => Promise<FeatureResult>, references = false): Promise<HistoryPage> {
  const cursors = new Set<string>();
  const transcript = new Transcript();
  let cursor = '', incomplete = false;
  const partial = (status: HistoryReadError['status'] = 'unverified') => ({
    ...transcript.finish(true, incomplete ? 'incomplete' : status), retrievalFailure: status,
  });
  do {
    let result: FeatureResult | undefined;
    try { result = await request(cursor); }
    catch { return partial(); }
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
    const contexts = references ? referenceContexts(reply.reference_contexts) : undefined;
    for (const item of reply.items) transcript.append(item, contexts);
    cursor = reply.next_cursor;
    cursors.add(cursor);
  } while (cursor);
  const history = transcript.finish(incomplete, incomplete ? 'incomplete' : undefined);
  if (references) history.referenceOption = true;
  return history;
}
