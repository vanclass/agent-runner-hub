import { record, type FeatureResult } from './runnerConfigContract';
import type { PageSelector } from './runnerPageStream';
import type { RunnerControl } from './runnerControl';

export type HistoryPage = { text: string; incomplete: boolean };

export function settledForHistory(control: RunnerControl) {
  const { recovery, work, snapshot: { observation, deliveryIncomplete, state } } = control;
  if (state !== 'ready' || !control.observationFresh || deliveryIncomplete || !observation
    || recovery.busy || recovery.failure || recovery.adoptionUnresolved || recovery.lastDetached
    || work.latestLiveAllocation || work.restartEvidence !== 'settled' || work.writing || work.activity === 'interrupted'
    || observation.execution.owned_execution_alive || observation.attention.suspension_status !== 'inactive'
    || observation.attention.foreground_interaction_active) return false;
  const lifecycle = recovery.connectedLifecycle;
  if (lifecycle) return lifecycle.terminal || !!lifecycle.idleConversation;
  return !recovery.saved?.reference && (recovery.contextReconciled || observation.run_mode === 'subagent-run');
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
  do {
    const { state, phase, reply } = await request(cursor);
    if (state !== 'accepted' || phase !== 'completed' || !record(reply) || !Array.isArray(reply.items)
      || typeof reply.next_cursor !== 'string' || cursors.has(reply.next_cursor)
      || reply.coverage !== 'observed' && reply.coverage !== 'incomplete') throw Error('Invalid work history');
    incomplete ||= reply.coverage === 'incomplete';
    for (const item of reply.items) {
      if (completed || !allowed.has(item.kind) || !Number.isSafeInteger(item.sequence) || item.sequence < sequence
        || fragment && (item.kind !== fragment || sequence !== item.sequence)
        || typeof item.text !== 'string' || typeof item.style !== 'string' || typeof item.final_fragment !== 'boolean'
        || typeof item.terminate_line !== 'boolean' || item.terminate_line && !item.final_fragment)
        throw Error('Invalid history fragment');
      sequence = item.sequence;
      fragment = item.final_fragment ? '' : item.kind;
      completed = item.kind === 'completion' && item.final_fragment;
      const style = item.style.replace(/^class:/, '');
      const sgr = Object.hasOwn(styles, style) ? styles[style] : '';
      // Only the renderer can emit terminal controls. Authored text is never a PTY stream.
      const body = item.text.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '').replaceAll('\n', '\r\n');
      text += (sgr ? '\x1b[' + sgr + 'm' + body + '\x1b[0m' : body) + (item.terminate_line ? '\r\n' : '');
    }
    cursor = reply.next_cursor;
    cursors.add(cursor);
  } while (cursor);
  if (!completed) throw Error('Missing history completion');
  return { text, incomplete };
}
