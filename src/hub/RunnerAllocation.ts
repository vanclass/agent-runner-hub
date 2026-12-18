import { HubError, msg } from './i18n';
import type { RunnerNavigation, RunnerPlacement, RunMode } from './RunnerNavigation';
import type { RunnerPool } from './RunnerPool';
import type { RunnerSession } from './RunnerSession';
import { isDirectRunMode } from './runnerConfigContract';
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
        && (!executionMode || session.control.snapshot.observation?.run_mode === executionMode) });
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
