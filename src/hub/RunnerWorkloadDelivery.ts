import { errorText, HubError, msg } from './i18n';
import type { Appearance } from './projectManagement';
import { same, sameInstallation } from './runnerConfigContract';
import { presentTabSettlement } from './runnerTabWork';
import { actionError, RunnerWorkloadAction, waitForActionDestination, type WorkloadActionResult } from './RunnerWorkloadAction';
import { actionDelivery, forgetSettlement, settlementCandidate, matchesDetachedSettlement, showWorkloadManagement,
  type SettlementSource, type WorkloadActionStart, type WorkloadActionUpdate } from './workloadManagement';
import type { RunnerAllocation } from './RunnerAllocation';
import type { RunnerNavigation } from './RunnerNavigation';
import type { RunnerPool } from './RunnerPool';
import type { RunnerSession } from './RunnerSession';
import type { RunnerView } from './model';
import type { RecoveryTab, Candidate, RecoveryDestination } from './workloadManagement';

function unavailable(session: RunnerSession | undefined, flow: RunnerWorkloadAction): RecoveryTab['reason'] {
  if (!session || !session.control.authenticatedConnection) return 'workloads.tabDisconnected';
  if (!flow.supportedBy(session.control)) return 'workloads.tabUnsupported';
  const { assignment, recoveryIdle } = session.actions;
  if (assignment === 'blocked') return 'workloads.tabBlocked';
  if (assignment === 'unverified') return 'workloads.tabUnverified';
  if (assignment !== 'available' || !recoveryIdle) return 'workloads.tabBusy';
}

export class RunnerWorkloadDelivery {
  constructor(
    private readonly sessions: Pick<ReadonlyMap<string, RunnerSession>, 'get' | 'values'>,
    private readonly disposed: () => boolean,
    private readonly pool: Pick<RunnerPool, 'snapshot'>,
    private readonly allocation: Pick<RunnerAllocation, 'allocate'>,
    private readonly navigation: Pick<RunnerNavigation, 'settlePlacement' | 'confirmMode'>,
  ) {}

  private get(id: string) { return id ? this.sessions.get(id) : undefined; }

  recoveryTabs(runners: readonly RunnerView[], candidate: Candidate): RecoveryTab[] {
    const flow = new RunnerWorkloadAction({ action: 'recover', candidate, id: '' }, () => {});
    return runners.map(({ id, name, productLabel, provider, accountIdentity, activity, issueRunActivityGroups,
      requestKinds, synchronizing, unreadCompletion }) => {
      const session = this.get(id);
      return { tab: id, name, productLabel, provider, account: accountIdentity?.profile_name,
        mode: session?.requestedRunMode, activity, issueRunActivityGroups, requestKinds, synchronizing, unreadCompletion,
        connection: session?.control.authenticatedConnection, reason: unavailable(session, flow) };
    });
  }

  private settlementTab(source: SettlementSource) {
    const session = this.get(source.tab);
    if (session && same(source.connection, session.control.authenticatedConnection)
      && same(source.detached, session.actions.work?.settle)) return session;
  }
  async settleDetachedTask(source: SettlementSource, appearance: Appearance) {
    const session = this.settlementTab(source);
    if (!session) return;
    const { control, quick } = session, { detached } = source;
    const finish = control.beginTaskTabAction(source.connection);
    if (!finish) return;
    try {
      if (!control.snapshot.features?.workloadActions?.operations.includes('workload.settle'))
        throw new HubError(msg('workloads.actionUnavailable'));
      const candidate = await settlementCandidate(detached, source.connection, session.installationRoot);
      finish();
      if (this.settlementTab(source) !== session)
        throw new HubError(msg('runtime.session.destinationChanged', { field: 'Runner' }));
      if (!candidate)
        return await showWorkloadManagement({ root: session.installationRoot }, appearance, { page: 'settle', settlementSource: source });
      const start: WorkloadActionStart = { id: crypto.randomUUID(), action: 'settle', candidate, settlementSource: source };
      await this.deliverWorkloadAction(start, new RunnerWorkloadAction(start, () => {}), () => {});
    } catch (error) {
      if (this.get(source.tab) === session) quick.feedback.showCommandDetail(errorText(error));
    } finally { finish(); }
  }
  async deliverWorkloadAction(start: WorkloadActionStart, flow: RunnerWorkloadAction,
    publish: (update: Omit<WorkloadActionUpdate, 'id'>) => void): Promise<WorkloadActionResult & { tab?: string }> {
    const { settlementSource, destination } = start;
    if (destination && !start.background && start.action === 'recover')
      return this.deliverExisting(destination, flow, publish);
    const session = settlementSource && this.settlementTab(settlementSource);
    const root = settlementSource ? session?.installationRoot : this.pool.snapshot.installation?.root;
    const result = settlementSource
      ? await this.deliverTabSettlement(start, flow, publish, settlementSource, session)
      : await this.deliverAllocatedWorkloadAction(start, flow, publish);
    if (start.action === 'settle' && root) {
      const retire = (receipt?: WorkloadActionResult) => {
        if (settlementSource && (receipt?.outcome === 'failure'
          || receipt?.diagnostic?.failure_code === 'TASK_SETTLEMENT_SELECTION_UNAVAILABLE'))
          forgetSettlement(settlementSource.detached);
        if (receipt?.outcome !== 'settled') return;
        for (const tab of this.sessions.values())
          if (sameInstallation(tab.installationRoot, root)) tab.control.recovery.retireSettled(start.candidate);
      };
      retire(result);
      void flow.finalReceipt?.then(retire);
    }
    return result;
  }
  private async deliverExisting({ tab, connection }: RecoveryDestination, flow: RunnerWorkloadAction,
    publish: (update: Omit<WorkloadActionUpdate, 'id'>) => void) {
    const session = this.get(tab);
    const reason = same(connection, session?.control.authenticatedConnection)
      ? unavailable(session, flow) : 'workloads.tabDisconnected';
    const token = Symbol('recover');
    if (reason || !session || !session.reserve(token)) {
      return { ...actionError(new HubError(msg(reason ?? 'workloads.tabBusy'))),
        runner: session?.view.name, destinationUnavailable: true };
    }
    const owns = () => !this.disposed() && this.get(tab) === session && session.ownsAssignment(token);
    const release = (receipt?: WorkloadActionResult) => {
      const current = owns();
      session.release(token);
      if (!current) return;
      // Unlocking schedules control reconciliation, but a quiet tab may
      // receive no further event to publish its replay page.
      const { pages } = session.presentation;
      pages.observe(session.control);
      if (receipt?.outcome === 'recovered') pages.follow();
    };
    let result: WorkloadActionResult | undefined;
    try {
      publish({ stage: 'allocating', runner: session.view.name });
      result = await flow.execute(session.control, owns, () => {});
      return { ...result, tab: owns() ? tab : undefined };
    } finally {
      if (flow.finalReceipt) void flow.finalReceipt.then(release, () => release());
      else release(result);
    }
  }

  private async deliverTabSettlement(start: WorkloadActionStart, flow: RunnerWorkloadAction,
    publish: (update: Omit<WorkloadActionUpdate, 'id'>) => void, source: SettlementSource, session?: RunnerSession) {
    if (!session || start.action !== 'settle' || !matchesDetachedSettlement(start.candidate, source.detached))
      return actionError(new HubError(msg('workloads.actionUnavailable')));
    const { control } = session;
    const finish = control.beginTaskTabAction(source.connection);
    if (!finish) return actionError(new HubError(msg('workloads.actionUnavailable')));
    const ownsTab = () => this.get(source.tab) === session;
    const current = () => ownsTab() && same(source.connection, control.authenticatedConnection);
    try {
      publish({ stage: 'allocating', runner: session.view.name });
      const result = await flow.execute(control, current, () => {}, finish.submitted).catch(actionError);
      if (ownsTab()) presentTabSettlement(session, flow, result);
      void flow.finalReceipt?.then(late => {
        if (late && current() && same(control.recovery.lastDetached, source.detached)) presentTabSettlement(session, flow, late);
      }).finally(finish);
      return result;
    } finally {
      if (!flow.finalReceipt) finish();
    }
  }
  private async deliverAllocatedWorkloadAction(start: WorkloadActionStart, flow: RunnerWorkloadAction,
    publish: (update: Omit<WorkloadActionUpdate, 'id'>) => void) {
    const installation = this.pool.snapshot.installation;
    if (!installation || !actionDelivery(start.action, start.candidate))
      return actionError(new HubError(msg('workloads.actionUnavailable')));
    const token = Symbol(start.action);
    const mode = flow.placementMode;
    const { session, launched } = this.allocation.allocate({
      location: installation.root, token, eligible: session => flow.supportedBy(session.control),
      placement: mode ? { kind: 'provisional', mode } : undefined,
    });
    const id = session.view.id;
    const ownsTab = () => !this.disposed() && this.get(id) === session && session.ownsAssignment(token);
    try {
      publish({ stage: 'allocating', runner: session.view.name });
      await launched;
      await waitForActionDestination(session.control);
      const result = await flow.execute(session.control, ownsTab, verifiedMode => {
        if (mode) this.navigation.settlePlacement(id, session.control.work, verifiedMode);
        else this.navigation.confirmMode(id, session.control.work, verifiedMode);
      });
      return { ...result, tab: ownsTab() ? id : undefined };
    } finally {
      if (mode) this.navigation.settlePlacement(id, session.control.work);
      session.release(token);
    }
  }
}
