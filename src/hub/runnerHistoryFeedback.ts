import { msg } from './i18n';
import { record } from './runnerConfigContract';
import type { RecoveryReference } from './RunnerRecovery';
import type { RunnerStatusNotifications } from './RunnerStatusNotifications';

export type ReplayOptions = { replay_history?: boolean; direct_turn_id?: string };
export type HistoryStatus = 'displayed' | 'uncorrelated' | 'skipped' | 'empty' | 'unsupported'
  | 'binding' | 'incomplete' | 'unavailable' | 'failed' | 'unverified';

export function replayStatus(reference: RecoveryReference, options: ReplayOptions, value: unknown): HistoryStatus {
  if (!record(value)) return options.replay_history === false ? 'skipped' : 'unverified';
  const status = value.disposition ?? value.status;
  const { reason, diagnostics, source, provenance_coverage: coverage } = value;
  if (status === 'skipped') {
    if (reason === 'already_connected' || reason === 'already_displayed'
      || reason === 'suppressed' && options.replay_history === false) return 'skipped';
    return 'unverified';
  }
  const scope = reference.family === 'task-run' ? 'numbered_task' : reference.family === 'issue-run'
    ? 'issue_run' : options.direct_turn_id ? 'direct_turn' : 'direct_generation';
  if (value.scope != null && value.scope !== scope
    || value.direct_turn_id != null && value.direct_turn_id !== options.direct_turn_id) return 'unverified';
  if (status === 'failed' || status === 'incomplete') return status;
  if (status === 'unavailable') {
    if (reason === 'replay_binding_unavailable' || Array.isArray(diagnostics)
      && diagnostics.some(code => typeof code === 'string' && code.split(':')[0] === 'replay_binding_unavailable'))
      return 'binding';
    if (reason === 'no_committed_output' && options.replay_history !== false && coverage !== 'incomplete'
      && (!options.direct_turn_id || value.direct_turn_id === options.direct_turn_id)
      && (diagnostics == null || Array.isArray(diagnostics) && diagnostics.every(code => typeof code === 'string'
        && ['plain_history_missing', 'observed_only', 'interrupted_activation', 'recorded_styles_unavailable']
          .includes(code.split(' ')[0])))) return 'empty';
    return 'unavailable';
  }
  if (status === 'displayed') {
    if (coverage === 'incomplete') return 'incomplete';
    if (options.replay_history === undefined && value.disposition == null && coverage == null
      && (diagnostics == null || Array.isArray(diagnostics) && !diagnostics.length)) return 'displayed';
    if (options.replay_history !== false && value.scope === scope
      && (!options.direct_turn_id || value.direct_turn_id === options.direct_turn_id)
      && (source === 'journal' || source === 'terminal_history') && Array.isArray(diagnostics) && !diagnostics.length) {
      if (coverage === 'observed') return 'displayed';
      if (coverage === 'uncorrelated') return 'uncorrelated';
    }
  }
  return 'unverified';
}

export function presentHistory(notifications: RunnerStatusNotifications, source: object, status: HistoryStatus,
  target?: string) {
  if (status === 'skipped') return;
  if (status === 'displayed') {
    if (target) notifications.reconcilePresentation(entry => entry.historyTarget === target);
    return;
  }
  const text = status === 'empty' ? msg('lifecycle.historyEmpty')
    : status === 'unsupported' ? msg('lifecycle.historyUnsupported')
    : status === 'binding' ? msg('lifecycle.historyBinding')
    : status === 'uncorrelated' ? msg('lifecycle.historyUncorrelated')
    : status === 'incomplete' ? msg('lifecycle.historyIncomplete')
    : status === 'failed' ? msg('lifecycle.historyFailed')
    : status === 'unavailable' ? msg('lifecycle.historyUnavailable') : msg('lifecycle.historyUnverified');
  notifications.publish(source, {
    historyTarget: target, text, tone: status === 'empty' ? 'result' : 'warning',
    title: target ? msg('lifecycle.workRecovered') : undefined,
  }, target ? undefined : true);
}
