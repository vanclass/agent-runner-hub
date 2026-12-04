
import { errorText, HubError, msg, type HubText } from './i18n';
import type { RunnerSession } from './RunnerSessions';
import { controlTiming } from './runnerControl';
import { idleReason } from './singleEntry';
import type { RunnerInstallation } from './runnerInstallation';
import type { RestartTarget } from './RunnerRestarts';
import type { ConfigAccount } from './runnerConfigContract';

type Installation = Readonly<RunnerInstallation>;
type PoolState = 'opening' | 'preparing' | 'pooled' | 'checking-return' | 'acquiring'
  | 'restarting' | 'cleaning' | 'cleanup-failed' | 'restart-failed';
type PreparationResult = 'ready' | 'removed' | { failure: HubText };
type Member = {
  id: string;
  session: RunnerSession;
  returned: boolean;
  state: PoolState;
  deadline?: ReturnType<typeof setTimeout>;
  restartPending?: boolean;
  prepared?: boolean;
  catalogInspecting?: boolean;
  catalogProviderChanged?: boolean;
  cleanupDetail?: HubText;
  dismissed?: boolean;
  finish?: (result: PreparationResult) => void;
};

export type PoolEvent = {
  operation: 'spare-prepared' | 'spare-failed' | 'runner-restarted' | 'runner-restart-failed' | 'runner-shutdown';
  runner?: string;
  detail?: HubText;
};

const startupMs = 40_000;
const retryMs = 5_000;
const sameInstallation = (a?: Installation | null, b?: Installation | null) =>
  a?.root === b?.root && a?.python === b?.python;

function canonicalReason(session: RunnerSession) {
  const observation = session.control.snapshot.observation;
  const reason = idleReason(session);
  if (reason || !observation) return reason;
  const { execution, attention, selection } = observation;
  if (attention.foreground_interaction_active || attention.restart_confirmation_required
    || attention.termination_confirmation_active || attention.suspension_status !== 'inactive')
    return msg('runtime.entry.attentionUnsettled');
  if (execution.lifecycle_state !== 'INTERACTIVE_READY' || execution.owned_execution_alive || execution.workflow_kind)
    return msg('runtime.entry.releaseUnconfirmed');
  return !selection.account || !selection.model || !selection.source || !observation.run_mode
    ? msg('runtime.entry.settingsIncomplete') : '';
}

function failureReason({ session, returned }: Member) {
  if (session.view.status === 'failed' || session.view.status === 'exited' || !returned && session.view.detail)
    return session.view.detail || msg('spare.exited');
  if (session.control.connectionFailed)
    return session.control.communicationDiagnostic || msg('spare.controlUnavailable');
  return '';
}

function readinessReason({ session, returned }: Member) {
  return canonicalReason(session) || (!session.input.canSubmit || !session.assignmentAvailable
    || session.control.busy || returned && !session.reusableIdle ? msg('spare.inputUnavailable') : '');
}

function installationFailure(reason: HubText) {
  return typeof reason === 'object' && reason.key === 'lifecycle.launch'
    && ['missing-installation', 'invalid-installation', 'installation-unavailable', 'managed-python', 'permission']
      .includes(String(reason.values?.code));
}

// Membership and transfers belong here. RunnerSession retains the native launch, control and disposal contracts.
export class RunnerPool {
  private readonly members = new Map<string, Member>();
  private verified: Installation | null = null;
  private installationBlock?: HubText;
  private lastFailure?: HubText;
  private retry?: ReturnType<typeof setTimeout>;
  private scheduled = false;
  private preparingSuspended = false;
  private disposed = false;
  private disposal?: Promise<void>;

  constructor(private readonly create: (root: string, changed: () => void, installation?: Installation) => RunnerSession,
    private readonly changed: () => void, private readonly event: (event: PoolEvent) => void) {}

  get installation() { return this.verified; }
  installationFor(root: string) { return this.verified?.root === root ? this.verified : undefined; }
  forEachSession(visit: (session: RunnerSession) => void) {
    for (const { session } of this.members.values()) visit(session);
  }

  get snapshot() {
    const installation = this.verified;
    if (this.disposed) return { state: 'disposed', installation, detail: msg('spare.closed') } as const;
    const members = [...this.members.values()];
    if (members.some(member => this.assignable(member)))
      return { state: 'ready', installation, detail: msg('spare.ready') } as const;
    const cleanup = members.find(member => member.state === 'cleanup-failed');
    const setup = members.find(member => member.state === 'pooled' && this.awaitingSetup(member));
    const reason = this.installationBlock || this.lastFailure || (setup && canonicalReason(setup.session));
    if (cleanup || reason || !installation)
      return { state: 'unavailable', installation, detail: cleanup?.cleanupDetail
        ? msg('spare.cleanupFailed', { reason: cleanup.cleanupDetail })
        : reason ? msg('spare.unavailable', { reason }) : msg('spare.verify') } as const;
    const preparing = members.some(member => member.state === 'opening' || member.state === 'preparing'
      || member.state === 'restarting' || member.state === 'checking-return');
    return preparing ? { state: 'preparing', installation, detail: msg('spare.preparing') } as const
      : { state: 'unavailable', installation, detail: msg('spare.inputUnavailable') } as const;
  }

  setInstallation(installation: Installation | null) {
    if (this.disposed) return;
    const different = !sameInstallation(installation, this.verified);
    this.verified = installation;
    this.installationBlock = this.lastFailure = undefined;
    this.clearRetry();
    for (const member of this.members.values()) {
      if (!this.canClean(member)) continue;
      if (different || !member.catalogInspecting && this.awaitingSetup(member)) void this.clean(member);
    }
    this.schedule();
  }

  acquire(root: string, token?: symbol, provider?: string, eligible?: (session: RunnerSession) => boolean) {
    if (this.disposed) return;
    // Order within each origin is insertion order. A refused reservation leaves the member owned.
    for (const returned of [true, false]) {
      for (const member of this.members.values()) {
        const { session } = member;
        if (member.returned !== returned || session.installationRoot !== root || !this.assignable(member)
          || provider && session.control.config.observedAgentId !== provider || eligible && !eligible(session)) continue;
        member.state = 'acquiring';
        const reserved = !token || session.reserve(token);
        if (!this.owns(member, 'acquiring')) {
          if (reserved && token) session.release(token);
          continue;
        }
        if (!reserved) {
          member.state = 'pooled';
          continue;
        }
        this.remove(member);
        this.schedule();
        return { session, returned };
      }
    }
    this.schedule();
  }

  returnSession(id: string, session: RunnerSession, terminate: boolean) {
    const member: Member = { id, session, returned: true, state: 'checking-return' };
    this.members.set(id, member);
    session.retireTab(this.schedule);
    if (terminate || !this.matchesInstallation(session)) void this.clean(member);
    else void this.verifyReturn(member);
  }

  private async verifyReturn(member: Member) {
    const { session } = member;
    let reusable = false;
    try { reusable = await session.verifyReusable(); } catch { /* Uncertain release needs owned cleanup. */ }
    if (!this.owns(member, 'checking-return')) return;
    if (!reusable || canonicalReason(session)) { await this.clean(member); return; }
    member.state = 'pooled';
    session.hide();
    this.schedule();
  }

  private matchesInstallation(session: RunnerSession) {
    return sameInstallation(session.verifiedInstallation, this.verified);
  }

  private assignable(member: Member, includeRestart = false) {
    const { session } = member;
    return member.state === 'pooled' && (includeRestart || !member.restartPending)
      && this.matchesInstallation(session) && !failureReason(member) && !readinessReason(member);
  }

  private owns(member: Member, state?: PoolState) {
    return !this.disposed && this.members.get(member.id) === member && (!state || member.state === state);
  }

  private readonly schedule = () => {
    if (this.scheduled || this.disposed) return;
    this.scheduled = true;
    queueMicrotask(() => {
      this.scheduled = false;
      if (this.disposed) return;
      this.reconcile();
      this.changed();
    });
  };

  suspendPreparation() {
    this.preparingSuspended = true;
    return () => {
      this.preparingSuspended = false;
      this.schedule();
    };
  }

  private reconcile() {
    for (const member of this.members.values()) this.observe(member);
    if (!this.verified || this.installationBlock || this.preparingSuspended) return;
    const members = [...this.members.values()];
    if (members.some(member => this.assignable(member, true))) {
      this.lastFailure = undefined;
      this.clearRetry();
      return;
    }
    if (!this.retry && !members.some(member => this.coversPreparation(member)))
      this.launch(this.verified.root, this.verified);
  }

  private coversPreparation(member: Member) {
    if (member.state === 'restart-failed' || member.state === 'acquiring') return false;
    if (member.state !== 'pooled') return true;
    // A catalog operation borrows its current process. Keep that source stable while it holds the reservation.
    // After a provider switch, an incomplete catalog-only session can coexist with new assignable capacity.
    return member.catalogInspecting || !member.catalogProviderChanged || !canonicalReason(member.session);
  }

  private launch(root: string, installation: Installation | undefined, returned = false, finish?: Member['finish']) {
    const session = this.create(root, this.schedule, installation);
    const member: Member = { id: crypto.randomUUID(), session, returned, state: 'opening', finish, restartPending: !!finish };
    this.members.set(member.id, member);
    this.armDeadline(member, startupMs);
    void session.open(root).then(() => {
      if (!this.owns(member, 'opening')) return;
      member.state = 'preparing';
      this.schedule();
    }, reason => { if (this.owns(member, 'opening')) this.fail(member, errorText(reason)); });
    return member;
  }

  private observe(member: Member) {
    const { state, session } = member;
    if (state === 'cleanup-failed' && session.terminationSettled) {
      this.remove(member);
      void session.dispose();
      return;
    }
    if (state !== 'preparing' && state !== 'pooled' && state !== 'opening') return;
    const failure = failureReason(member);
    if (failure) { this.fail(member, failure); return; }
    if (state === 'opening') return;
    if (state === 'pooled') {
      const assignable = this.assignable(member, true);
      if (assignable) this.prepared(member);
      if (assignable || member.catalogInspecting || member.restartPending && session.restartReady
        || this.awaitingSetup(member)) this.clearDeadline(member);
      else this.armDeadline(member, controlTiming.refreshMs);
      return;
    }
    const ready = !readinessReason(member) && (!member.finish || session.restartReady);
    if (!ready && (!this.awaitingSetup(member) || member.finish)) return;
    member.state = 'pooled';
    this.clearDeadline(member);
    if (ready) this.prepared(member);
    else if (!this.catalogOnly(member)) this.event({ operation: 'spare-failed', detail: canonicalReason(session) });
    member.finish?.('ready');
    member.finish = undefined;
  }

  private prepared(member: Member) {
    if (member.prepared || member.returned) return;
    member.prepared = true;
    this.event({ operation: 'spare-prepared' });
  }

  private catalogOnly(member: Member) {
    const { config } = member.session.control;
    return member.catalogProviderChanged || config.observedAgentId === 'none' && config.supports('select_provider');
  }

  private awaitingSetup(member: Member) {
    const control = member.session.control;
    return control.observationFresh && !!canonicalReason(member.session)
      && (!member.returned && control.snapshot.observation?.attention.account_setup_required || this.catalogOnly(member));
  }

  private armDeadline(member: Member, ms: number) {
    member.deadline ??= setTimeout(() => {
      member.deadline = undefined;
      if (!this.owns(member)) return;
      this.fail(member, failureReason(member) || readinessReason(member) || msg('spare.inputUnavailable'));
    }, ms);
  }

  private clearDeadline(member: Member) {
    clearTimeout(member.deadline);
    member.deadline = undefined;
  }

  private clearRetry() {
    clearTimeout(this.retry);
    this.retry = undefined;
  }

  private fail(member: Member, reason: HubText) {
    this.lastFailure = reason;
    if (installationFailure(reason)) this.installationBlock = reason;
    else this.retry ??= setTimeout(() => { this.retry = undefined; this.schedule(); }, retryMs);
    this.event({ operation: 'spare-failed', detail: reason });
    void this.clean(member, member.finish ? { failure: reason } : undefined);
  }

  private canClean(member: Member) {
    return member.state !== 'cleaning' && member.state !== 'cleanup-failed' && member.state !== 'restart-failed';
  }

  private async clean(member: Member, preparationFailure?: { failure: HubText }) {
    member.state = 'cleaning';
    this.clearDeadline(member);
    const { session, finish } = member;
    member.finish = undefined;
    this.schedule();
    const settled = await session.closeTab();
    if (!this.owns(member, 'cleaning')) { finish?.('removed'); return; }
    if (!settled) {
      member.state = 'cleanup-failed';
      member.cleanupDetail = session.diagnostics.at(-1) || msg('restart.cleanupFailed');
    } else if (preparationFailure) member.state = 'restart-failed';
    else {
      this.remove(member);
      if (member.returned) this.event({ operation: 'runner-shutdown', runner: session.view.name });
      await session.dispose();
    }
    finish?.(preparationFailure ?? 'removed');
    this.schedule();
  }

  private remove(member: Member) {
    this.clearDeadline(member);
    this.members.delete(member.id);
  }

  get optionsSource() { return this.catalogMember?.session; }
  private get catalogMember() {
    return [...this.members.values()].find(member => member.state === 'pooled' && (!member.restartPending || member.catalogInspecting)
      && this.matchesInstallation(member.session) && member.session.control.snapshot.state === 'ready'
      && (member.prepared || member.returned || this.catalogOnly(member)));
  }

  loadCatalog(provider: string, account?: ConfigAccount) {
    const member = this.catalogMember;
    if (!member) return;
    const { control } = member.session;
    if (!control.observationFresh || !control.config.providers || control.busy
      || !this.assignable(member) && !this.catalogOnly(member)) return;
    return this.inspectCatalog(member, provider, account);
  }

  private async inspectCatalog(member: Member, provider: string, account?: ConfigAccount) {
    const { session } = member, { control } = session, { config } = control;
    const token = Symbol('Single Entry catalog');
    if (!session.reserve(token)) throw new HubError(msg('config.notReady'));
    member.catalogInspecting = true;
    this.clearDeadline(member);
    try {
      if (config.observedAgentId !== provider) {
        member.catalogProviderChanged = true;
        const result = await config.selectProvider(provider);
        if (!result?.confirmed) throw new HubError(result?.reason || config.error
          || msg('config.requestFailed', { code: result?.code ?? 'CONFIG_PROVIDER_REJECTED' }));
        const snapshot = await control.fresh(config.observedAgentId === provider);
        if (snapshot.observation?.selection.agent_id !== provider)
          throw new HubError(msg('config.identityChanged'));
      }
      if (!this.owns(member, 'pooled')) throw new HubError(msg('config.identityChanged'));
      const current = await config.inspect(undefined, true);
      if (!current?.catalog) throw new HubError(current?.error || msg('config.incomplete'));
      if (account && !config.optionsFor(account) && current.catalog.options.accounts.some(choice =>
        choice.agent_id === account.agent_id && choice.profile_name === account.profile_name)) {
        const destination = await config.inspect(account, true);
        if (!destination?.catalog) throw new HubError(destination?.error || msg('config.incomplete'));
      }
    } finally {
      member.catalogInspecting = false;
      session.release(token);
      this.schedule();
    }
  }

  restartTargets(): RestartTarget[] {
    const targets: RestartTarget[] = [];
    for (const member of this.members.values()) {
      if (member.restartPending || !['opening', 'preparing', 'pooled'].includes(member.state)) continue;
      const { session } = member;
      member.restartPending = true;
      const owns = () => this.owns(member) && ['opening', 'preparing', 'pooled'].includes(member.state);
      targets.push({ id: 'pool:' + member.id, name: session.view.name || 'Runner',
        ready: () => !owns() || member.state === 'pooled' && session.restartReady,
        revalidation: () => JSON.stringify([owns(), member.state, session.restartObservation]),
        restart: async () => {
          if (!owns()) return 'removed';
          try {
            if (!await (member.returned ? session.verifyRestart() : session.verifyReusable())
              || !session.restartReady || !member.returned && !session.reusableIdle) return 'pending';
          } catch { return 'pending'; }
          if (!owns()) return 'removed';
          return this.restart(member);
        },
      });
    }
    return targets;
  }

  private async restart(member: Member) {
    const { session } = member;
    member.state = 'restarting';
    this.clearDeadline(member);
    this.schedule();
    const settled = await session.closeTab();
    if (!this.owns(member, 'restarting')) return 'removed' as const;
    if (!settled) {
      const detail = session.diagnostics.at(-1) || msg('restart.cleanupFailed');
      member.state = 'cleanup-failed';
      member.cleanupDetail = detail;
      this.restartFailure(member, detail);
      this.schedule();
      throw new HubError(msg('restart.cleanupFailed'));
    }
    let finish!: NonNullable<Member['finish']>;
    const prepared = new Promise<PreparationResult>(resolve => { finish = resolve; });
    const replacement = this.launch(session.installationRoot, session.verifiedInstallation, member.returned, finish);
    const result = await prepared;
    if (!this.owns(member, 'restarting') || result === 'removed') return 'removed' as const;
    if (typeof result === 'object') {
      member.state = 'restart-failed';
      this.schedule();
      throw new HubError(result.failure);
    }
    this.remove(member);
    await session.dispose();
    if (!this.owns(replacement)) return 'removed' as const;
    replacement.restartPending = false;
    if (member.returned) this.event({ operation: 'runner-restarted', runner: session.view.name });
    this.schedule();
    return 'restarted' as const;
  }

  private restartFailure(member: Member, detail: HubText) {
    this.event(member.returned ? { operation: 'runner-restart-failed', detail, runner: member.session.view.name }
      : { operation: 'spare-failed', detail });
  }

  retainRestartFailure(id: string, session: RunnerSession) {
    this.members.set(id, { id, session, returned: false, state: 'restart-failed' });
    this.schedule();
  }

  getFailure(id: string) {
    const member = this.members.get(id);
    if (member && !member.dismissed && (member.state === 'cleanup-failed' || member.state === 'restart-failed'
      || member.state === 'cleaning' && !!member.cleanupDetail)) return member.session;
  }

  get failures() {
    return [...this.members.values()].filter(member => this.getFailure(member.id))
      .map(({ id, session }) => ({ ...session.view, id, name: session.view.name || 'Runner' }));
  }

  retryFailure(id: string) {
    const member = this.members.get(id);
    if (member?.state !== 'cleanup-failed' || !this.getFailure(id)?.canRetryTermination) return;
    void this.clean(member);
  }

  dismissFailure(id: string) {
    const member = this.members.get(id);
    if (!member || !this.getFailure(id)) return;
    if (member.session.terminationSettled && member.state !== 'cleaning') {
      this.remove(member);
      void member.session.dispose();
    } else member.dismissed = true;
    this.schedule();
  }

  dispose() {
    if (this.disposal) return this.disposal;
    this.disposed = true;
    this.verified = null;
    this.clearRetry();
    const members = [...this.members.values()];
    this.members.clear();
    this.disposal = Promise.all(members.map(member => {
      this.clearDeadline(member);
      member.finish?.('removed');
      return member.session.dispose();
    })).then(() => {});
    return this.disposal;
  }
}
