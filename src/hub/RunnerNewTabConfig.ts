import { isDirectRunMode } from './runnerConfigContract';
import type { RunnerSession, PickRunRoot } from './RunnerSessions';
import type { RunMode } from './RunnerNavigation';
import type { ModeAssignmentFailure } from './RunnerQuickConfig';
import { msg } from './i18n';

function supportsMode({ control: { config } }: RunnerSession, mode: RunMode) {
  const modes = config.currentCatalog?.options.run_modes;
  return config.supports('plan') && config.supports('apply') && (!modes || modes.includes(mode));
}

export function canConfigureNewTabMode(session: RunnerSession, mode: RunMode) {
  return session.control.snapshot.observation?.run_mode === mode || supportsMode(session, mode);
}

export function modeChangeBlock(session: RunnerSession, mode: RunMode) {
  const { control, quick } = session;
  if (quick.restorationActive) return msg('runtime.control.finishPending');
  if (quick.unavailableReason) return quick.unavailableReason;
  if (control.snapshot.observation?.run_mode === mode) return;
  if (!supportsMode(session, mode)) return msg('assignment.unsupported');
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
    if (current()) session.modeAssignment = failure ? {
      mode, state: 'unresolved', failure, observationSerial: control.snapshot.observationSerial,
      observedMode: control.snapshot.observation?.run_mode, feedback: session.quick.confirmations,
    } : undefined;
    if (session.view.id === tabId) control.assignmentLocked = false;
    if (current()) complete(!failure);
  }
}

async function applyMode(session: RunnerSession, mode: RunMode, current: () => boolean,
  pickRoot?: PickRunRoot): Promise<ModeAssignmentFailure | undefined> {
  const { control } = session;
  if (!current() || session.view.status !== 'running') return { status: 'unavailable' };
  const observation = await control.when(() => !current() || control.connectionFailed || control.observationFailed ? false
    : control.snapshot.state === 'ready' && control.snapshot.observationCurrent ? control.snapshot.observation : undefined);
  if (!current() || !observation) return { status: 'unavailable' };
  if (observation.run_mode === mode) return;
  if (!supportsMode(session, mode)) return { status: 'unsupported' };
  let root: string | undefined;
  if (isDirectRunMode(mode)) {
    if (!pickRoot) return { status: 'unavailable' };
    const nativeId = control.sessionId;
    const location = observation.context_location;
    root = await pickRoot(session.view, mode, location?.kind === 'direct_root' ? location.path : '');
    if (!current() || nativeId !== control.sessionId || session.view.status !== 'running' || control.connectionFailed)
      return { status: 'unavailable' };
    if (!root?.trim()) return { status: 'cancelled' };
  }
  control.assignmentLocked = false;
  const result = await session.quick.change({ run_mode: mode, ...(root !== undefined && { root }) }, undefined, undefined, true);
  return result?.failure;
}
