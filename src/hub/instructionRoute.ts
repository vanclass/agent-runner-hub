import type { RunnerControl, RunnerObservation } from './runnerControl';
import { explicitReferences, browserAuthentication, issueUserAction, matchesWorkReference } from './runnerWork';
import { HubError, msg } from './i18n';
import { conceptIdentity } from './runnerRunContract';
import { copy, same } from './runnerConfigContract';

export function submissionDestination({ language_run, art_run, design_run, run_mode, target, context_location, subagent_run, scoped_direct }: RunnerObservation) {
  return { run_mode, target, root: context_location?.kind === 'direct_root' ? context_location.path : undefined,
    ...(scoped_direct && { scoped_destination: scoped_direct.scoped_destination ?? null }),
    ...(run_mode === 'design-run' && { domain: design_run?.domain, concept_id: design_run?.concept_id,
      inheritance_source: design_run?.inheritance_source, binding: design_run?.target, operation: design_run?.operation }),
    ...(run_mode === 'language-run' && { checkpoint: language_run?.checkpoint, binding: language_run?.target,
      operation: language_run?.operation, discussion: language_run?.discussion_run_id }),
    ...(run_mode === 'art-run' && { domain: art_run?.domain, concepts: conceptIdentity(art_run), binding: art_run?.target, operation: art_run?.operation }),
    ...(run_mode === 'subagent-run' && { role: subagent_run?.role_id, session: subagent_run?.subagent_run_id }) };
}

type Evidence = Pick<RunnerControl, 'snapshot' | 'observationFresh' | 'freshWork' | 'work' | 'recovery'>;

export function instructionRoute(control: Evidence) {
  const { observation, deliveryIncomplete, activity } = control.snapshot;
  if (!control.observationFresh || deliveryIncomplete || !observation) return;
  const { execution, run_mode: mode, attention } = observation;
  const scope = observation.scoped_direct;
  if (scope) {
    const id = scope.scoped_destination;
    return { phase: 'execution', followup: true, owner: id?.exec_run_id, response: undefined,
      conflict: id?.session_id && id.generation_id && id.exec_run_id ? undefined : msg('work.scopeUnavailable'),
      destination: copy(submissionDestination(observation)), blocker: undefined };
  }
  const fresh = control.freshWork;
  const blocker = fresh.state === 'blocked' ? execution.work_blocker : undefined;
  // Work admission can precede the next activity snapshot. A still-idle
  // snapshot cannot authorize a second fresh draft during that interval.
  const awaitingBinding = mode === 'task-run' && (fresh.state === 'available' || blocker === 'input')
    && control.work.awaitingTaskBinding;
  const owner = control.work.instructionOwner(mode);
  const reference = control.recovery.connectedRunMode === mode && !control.recovery.connectedLifecycle?.terminal
    ? control.recovery.connectedReference : undefined;
  const task = mode === 'task-run';
  const direct = mode === 'direct-run' || mode === 'pure-direct-run';
  const issue = mode === 'issue-run';
  const auth = browserAuthentication(observation);
  const action = issue && issueUserAction(undefined, observation) === 'required' ? observation.issue_run_user_action : undefined;
  const live = execution.owned_execution_alive;
  const paused = activity === 'suspended' || attention.suspension_status === 'active';
  const bound = task && (execution.task_phase_active || execution.task_authority_retained
    || execution.lifecycle_state === 'TASK_STARTING' || !!owner || !!reference && fresh.state === 'blocked');
  const followup = execution.active_text_input || execution.active_reference_input
    || ['task_input', 'direct_input', 'dialogue_input'].includes(execution.work_disposition ?? '')
    || (task || direct) && (bound || live || !!auth || !!owner?.started
    || direct && !!reference && paused);
  const observedId = action?.issue_run_id || (issue && observation.issue_run_execution?.status === 'running'
    ? observation.issue_run_execution.issue_run_id : undefined);
  const referenceId = reference?.family === 'task-run' ? reference.task_workload_id
    : reference?.family === 'issue-run' ? reference.issue_run_id : reference?.source_exec_run_id;
  const workId = direct && owner?.work.execution_id || owner?.work.work_id?.id;
  const mismatch = reference && owner && !matchesWorkReference(owner.work, reference)
    && !(direct && live && owner.started && control.work.completedBefore(reference, owner.work));
  const conflictingId = mismatch || observedId && referenceId && observedId !== referenceId ? referenceId
    : observedId && workId && observedId !== workId ? workId : undefined;
  const conflict = owner?.uncertain ? msg('runtime.session.ownerUnknown', { id: workId || owner.work.observation_id })
    : mismatch || conflictingId ? msg('runtime.session.ownerConflict', {
      expected: observedId || workId, actual: conflictingId || reference?.family,
    }) : undefined;
  const admission = blocker === 'admission' || awaitingBinding && !followup && !attention.foreground_interaction_active;
  const phase = conflict ? 'uncertain' : admission ? 'admission'
    : auth || action || attention.foreground_interaction_active ? 'response'
    : paused ? 'suspended' : live ? 'execution' : bound ? 'preparation'
    : fresh.state === 'available' && !owner && activity === 'idle' ? 'idle' : 'unverified';
  return { phase, conflict, followup: !!followup, owner: observedId || workId || (followup || issue ? referenceId : undefined),
    response: auth?.request_id ?? action?.state_revision, destination: copy(submissionDestination(observation)),
    blocker: blocker && ['admission', 'control', 'post_run_action', 'release', 'confirmation', 'foreground'].includes(blocker)
      ? fresh.reason || blocker : admission ? '/status' : undefined };
}

export type InstructionRoute = NonNullable<ReturnType<typeof instructionRoute>>;

export function usesDraftReferences(run: boolean, route?: InstructionRoute) {
  return run || !!route?.destination.scoped_destination || (!route?.followup && route?.phase !== 'admission')
    || explicitReferences(route?.destination.run_mode) && route?.response == null;
}

export class RouteError extends HubError {}

type Destination = InstructionRoute['destination'];

export function verifyTarget(expected: Destination, actual?: Destination) {
  if (!actual) throw new RouteError(msg('runtime.control.freshUnavailable'));
  const field = (Object.keys({ ...expected, ...actual }) as (keyof Destination)[])
    .find(key => !same(expected[key], actual[key]));
  if (field) throw new RouteError(msg('runtime.session.destinationChanged', { field }));
}

export function verifyFreshInput(route: InstructionRoute) {
  if (route.response != null) throw new RouteError(msg('runtime.session.foregroundConflict'));
  if (route.followup || route.owner)
    throw new RouteError(msg('runtime.session.executionChanged', { expected: '—', actual: route.owner || route.phase }));
}

export function verifyRoute(current: InstructionRoute | undefined, captured?: InstructionRoute) {
  if (current?.phase === 'admission')
    throw new RouteError(msg('runtime.session.admissionPending', { reason: current.blocker }));
  if (current?.blocker) throw new RouteError(current.blocker);
  return verifyDestination(current, captured);
}

export function verifyDestination(current: InstructionRoute | undefined, captured?: InstructionRoute) {
  if (!current) throw new RouteError(msg('runtime.control.freshUnavailable'));
  if (captured) verifyTarget(captured.destination, current.destination);
  if (current.conflict) throw new RouteError(current.conflict);
  if (captured && captured.response !== current.response)
    throw new RouteError(msg('runtime.session.responseChanged', {
      expected: captured.response ?? '—', actual: current.response ?? '—',
    }));
  if (captured && (captured.followup !== current.followup || captured.owner !== current.owner))
    throw new RouteError(msg('runtime.session.executionChanged', {
      expected: captured.owner || captured.phase, actual: current.owner || current.phase,
    }));
  return current;
}
