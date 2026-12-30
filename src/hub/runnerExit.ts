import { executionActive } from './RunnerRestarts';
import type { RunnerControl } from './runnerControl';
import { matchesWorkReference } from './runnerWork';
import { workReference } from './RunnerRecovery';

type ExitEvidence = Pick<RunnerControl, 'snapshot' | 'observationFresh' | 'work' | 'recovery'>;

export function runnerExitRisk({ snapshot, observationFresh, work, recovery }: ExitEvidence,
  durable: boolean, deliveryPending: boolean): 'active' | 'unknown' | undefined {
  const { observation, activity, deliveryIncomplete } = snapshot;
  if (!observationFresh || !observation || deliveryIncomplete || !activity || activity === 'unknown') return 'unknown';
  const { execution, attention, run_mode: mode } = observation;
  if (executionActive(observation, activity) || activity === 'mixed') return 'active';
  if (execution.owned_execution_alive !== false || !execution.lifecycle_state || execution.lifecycle_state === 'UNKNOWN'
    || deliveryPending || work.writing || work.activity === 'unknown') return 'unknown';

  const issue = mode === 'issue-run' ? observation.issue_run_execution : undefined;
  const action = mode === 'issue-run' ? observation.issue_run_user_action : undefined;
  if (issue && issue.status !== 'idle' || action?.status === 'unknown') return 'unknown';
  if (mode === 'issue-run' && observation.issue_run_activity_groups?.active) return 'active';

  const lifecycle = recovery.connectedLifecycle;
  const reference = workReference(recovery.saved?.reference);
  const retained = durable && recovery.saved?.runMode === mode && reference;
  let waiting = false;
  for (const attempt of work.attempts) {
    const state = work.attemptExecution(attempt);
    if (state === 'unverified') return 'unknown';
    if (state === 'running') return 'active';
    if (state !== 'attention') continue;
    if (!retained || attempt.work?.run_mode !== mode || !matchesWorkReference(attempt.work, retained)) return 'active';
    waiting = true;
  }

  const latest = work.current?.work;
  if (latest?.terminal && (latest.outcome === 'interrupted' || latest.outcome === 'incomplete')) {
    if (!retained || latest.run_mode !== mode || !matchesWorkReference(latest, retained)) return 'active';
    waiting = true;
  }
  const pending = activity !== 'idle' || attention.suspension_status !== 'inactive'
    || attention.awaiting_user_command_reason || attention.foreground_interaction_active
    || action?.status === 'required' || lifecycle && !lifecycle.terminal;
  if (attention.restart_confirmation_required || attention.termination_confirmation_active
    || attention.account_setup_required) return 'unknown';
  if (!pending && !waiting && recovery.connectedReference?.family !== 'direct-run') {
    return execution.lifecycle_state === 'INTERACTIVE_READY' && !execution.workflow_kind ? undefined : 'unknown';
  }
  if (!retained || !waiting && !recovery.connectedReference || lifecycle?.eligibility === 'ineligible'
    || lifecycle?.disposition === 'in_use' && !lifecycle.idleConversation) return 'active';
  if (retained.family === 'issue-run' && [issue?.issue_run_id, action?.issue_run_id]
    .some(id => id && id !== retained.issue_run_id)) return 'unknown';
  return undefined;
}
