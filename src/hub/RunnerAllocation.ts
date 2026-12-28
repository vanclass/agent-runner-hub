import { HubError, msg } from './i18n';
import type { RunnerNavigation, RunnerPlacement, RunMode } from './RunnerNavigation';
import type { RunnerPool } from './RunnerPool';
import type { RunnerSession } from './RunnerSession';
import { isDirectRunMode, sameInstallation } from './runnerConfigContract';
import { entrySettings } from './runnerConfigDefaults';
import type { SingleEntryDefaults } from './singleEntry';
import { defaultsFor } from './startupDefaults';

export type AllocationRequest = {
  location: string;
  token?: symbol;
  provider?: string;
  eligible?: (session: RunnerSession) => boolean;
  placement?: RunnerPlacement;
  copy?: Pick<import('./RunnerWorkspace').RunnerTabRecord, 'name' | 'workCompletionUrl'>;
};

type Allocation = { session: RunnerSession; launched: Promise<void> };

type EntryCandidate = {
  defaults: SingleEntryDefaults;
  location?: string;
  token: symbol;
  provider?: string;
  mode?: string;
  command: boolean;
  brief: boolean;
  roleId?: string;
  compatible?: AllocationRequest['eligible'];
};

function matchesEntryMode(session: RunnerSession, mode?: string) {
  return !mode || session.control.snapshot.observation?.run_mode === mode;
}

function standbyMode(session: RunnerSession, mode?: string) {
  if (matchesEntryMode(session, mode)) return true;
  const { config, snapshot } = session.control;
  const observation = snapshot.observation;
  const role = session.roles.live;
  return config.supports('plan') && config.supports('apply')
    && config.settingApplication('run_mode') === 'immediate'
    && !observation?.brief_staging?.count && !role?.role_id && !role?.subagent_run_id
    && !role?.selection && !role?.invocation_id && !observation?.design_run?.domain
    && !observation?.art_run?.domain && observation?.run_mode !== 'language-run';
}

function matchesInstallation(session: RunnerSession, request: EntryCandidate) {
  const { command, location, defaults, brief, roleId } = request;
  if (command || !location) return true;
  // Profile names, role definitions and registered Targets are local to the catalog root.
  const { execution } = entrySettings(defaults, brief, session.control.snapshot.observation?.run_mode);
  return !(roleId || execution.account || execution.target) || sameInstallation(location, session.installationRoot);
}

export async function reserveVisibleEntry(sessions: readonly RunnerSession[], request: EntryCandidate,
  affiliation: (id: string) => string | undefined) {
  const { defaults, command, provider, mode, token, compatible } = request;
  const sameMode = defaults.allocationPolicy === 'reuse-same-mode';
  const matchesAffinity = (id: string) => !sameMode || !!defaults.runMode && affiliation(id) === defaults.runMode;
  let blocked: string | undefined;
  for (const session of sessions) {
    const { control, view } = session;
    if (!session.assignmentAvailable || !matchesAffinity(view.id)) continue;
    try { await control.fresh(true); } catch { continue; }
    const observed = control.snapshot.observation;
    if (!matchesAffinity(view.id) || !matchesInstallation(session, request)
      || provider && control.config.observedAgentId !== provider || !matchesEntryMode(session, mode)
      || compatible && !compatible(session) || observed?.run_mode === 'language-run') continue;
    if (!command && (observed?.run_mode === 'design-run' && observed.design_run?.domain
      || observed?.run_mode === 'art-run' && observed.art_run?.domain)) continue;
    if (!session.actions.reuse(command)) {
      if (!command) blocked ||= session.actions.freshWork.reason;
      continue;
    }
    if (session.reserve(token)) return { session };
  }
  return { blocked };
}

export class RunnerAllocation {
  constructor(
    private readonly pool: Pick<RunnerPool, 'acquire'>,
    private readonly disposed: () => boolean,
    private readonly create: (request: AllocationRequest) => Allocation,
    private readonly promote: (session: RunnerSession, request: AllocationRequest) => Allocation,
    private readonly sessions: Pick<ReadonlyMap<string, RunnerSession>, 'get'>,
    private readonly navigation: Pick<RunnerNavigation, 'settlePlacement'>,
  ) {}

  allocate(request: AllocationRequest | string, reservation?: symbol) {
    if (typeof request === 'string') request = { location: request, token: reservation };
    const { location, token, provider, placement, eligible } = request;
    if (this.disposed()) throw new HubError(msg('spare.closed'));
    const session = this.pool.acquire(location, token, provider, candidate => {
      if (eligible && !eligible(candidate)) return false;
      if (token || placement?.kind === 'provisional') return true;
      const current = candidate.control.snapshot.observation?.run_mode;
      // Runner prefers an existing Direct root on mode entry. Only a new launch
      // can re-sample a Direct standby's captured (possibly unset) directory.
      if (placement?.kind === 'manual')
        return !isDirectRunMode(placement.mode) || !!current && !isDirectRunMode(current);
      const startup = defaultsFor(location).read({ setting: 'run_mode' })?.saved;
      return !isDirectRunMode(current) && (typeof startup !== 'string' || startup === current);
    });
    if (!session) return this.create(request);
    return this.promote(session, request);
  }

  allocateEntry(location: string, token: symbol, provider?: string, mode?: RunMode, executionMode?: string, command = false,
    compatible?: AllocationRequest['eligible']) {
    const allocated = this.allocate({ location, token, provider, placement: mode ? { kind: 'provisional', mode } : undefined,
      eligible: session => session.actions.reuse(command) && (!compatible || compatible(session))
        && standbyMode(session, executionMode) });
    const { session } = allocated;
    const id = session.view.id;
    return { ...allocated, settlePlacement: (verifiedMode?: string) => {
      const current = this.sessions.get(id);
      if (mode && current)
        this.navigation.settlePlacement(id, current.control.work,
          (current === session ? verifiedMode : undefined) ?? current.requestedRunMode ?? current.tab.lastVerified?.runMode);
    } };
  }
}
