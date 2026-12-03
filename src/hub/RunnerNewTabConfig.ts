import { isDirectRunMode } from './runnerConfigContract';
import type { RunnerSession, PickRunRoot } from './RunnerSessions';
import type { RunMode } from './RunnerNavigation';
import type { ModeAssignmentFailure } from './RunnerQuickConfig';

export function supportsMode({ control: { config } }: RunnerSession, mode: RunMode) {
  const modes = config.currentCatalog?.options.run_modes;
  return config.inspectionApplicable && config.supports('plan') && config.supports('apply')
    && config.availability?.run_mode === true && (!modes || modes.includes(mode));
}

export function canChangeMode(session: RunnerSession, mode: RunMode) {
  return !session.quick.restorationActive && session.quick.available && supportsMode(session, mode);
}

export function prepareNewTabMode(session: RunnerSession, mode: RunMode) {
  session.modeAssignment = { mode, state: 'pending' };
  session.control.assignmentLocked = true;
}

export async function configureNewTabMode(session: RunnerSession, launched: Promise<void>, mode: RunMode,
  owns: () => boolean, complete: (applied: boolean) => void, pickRoot?: PickRunRoot) {
  const { control } = session;
  const tabId = session.view.id;
  const current = () => owns() && !session.view.closing && !control.tabClosing;
  let failure: ModeAssignmentFailure | undefined;
  try {
    await launched;
    failure = await applyMode(session, mode, current, pickRoot);
  } catch {
    failure = { status: 'failed' };
  } finally {
    if (current()) session.modeAssignment = failure ? { mode, state: 'unresolved', failure } : undefined;
    if (session.view.id === tabId) control.assignmentLocked = false;
    if (current()) complete(!failure);
  }
}

async function applyMode(session: RunnerSession, mode: RunMode, current: () => boolean,
  pickRoot?: PickRunRoot): Promise<ModeAssignmentFailure | undefined> {
  const { control } = session;
  if (!current() || session.view.status !== 'running') return { status: 'unavailable' };
  const observation = await control.when(() => !current() || control.connectionFailed ? false
    : control.observationFresh ? control.snapshot.observation : undefined);
  if (!current() || !observation) return { status: 'unavailable' };
  if (observation.run_mode === mode) return;
  if (!supportsMode(session, mode)) return { status: 'unsupported' };
  control.assignmentLocked = false;
  if (!canChangeMode(session, mode)) return { status: 'unavailable' };
  let root: string | undefined;
  if (isDirectRunMode(mode)) {
    if (!pickRoot) return { status: 'unavailable' };
    const nativeId = control.sessionId;
    const location = observation.context_location;
    control.assignmentLocked = true;
    root = await pickRoot(session.view, mode, location?.kind === 'direct_root' ? location.path : '');
    if (!current() || nativeId !== control.sessionId) return { status: 'unavailable' };
    if (!root?.trim()) return { status: 'cancelled' };
    control.assignmentLocked = false;
    if (!canChangeMode(session, mode)) return { status: 'unavailable' };
  }
  return session.quick.assignMode(mode, root);
}
