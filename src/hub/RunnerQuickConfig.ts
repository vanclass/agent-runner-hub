import { controlTiming, type CommandAttempt, type RunnerControl } from './runnerControl';
import type { RunnerStatusNotifications } from './RunnerStatusNotifications';
import { runnerOwnsPresentation } from './runnerSubmission';
import { errorText, HubError, msg, type HubText } from './i18n';
import { copy, isSessionProvider, record, same, type ConfigDesired, type PostRunAction,
  type InteractionAction } from './runnerConfigContract';
import type { HubSelections } from './HubSelections';
import { appliedRunMode, confirmedSettings, type ConfigApplication } from './RunnerConfigService';
import { startupSettings, isUnboundTarget, savedProvider, settingChanges } from './runnerConfigDefaults';

type Choice = { choice_id: string; label: string; description: string; enabled: boolean; disabled_reason: string };
type Interaction = { interaction_id: string; state: 'active'; prompt: string; context: string;
  actions: InteractionAction['action'][]; choices: Choice[]; consequences?: { text: string; role: string; details: string[] }[] };
type Control = Pick<RunnerControl, 'snapshot' | 'config' | 'work' | 'assignmentLocked' | 'busyExceptAssignment'
  | 'observationFresh' | 'commandUnresolved' | 'fresh' | 'command' | 'interaction' | 'when'>;
const applyOutcomes = { partial: 'quick.partial', rejected: 'quick.rejected', cancelled: 'quick.cancelled',
  failed: 'quick.failed', unknown: 'quick.unknown' } as const;

export const modeAssignmentMessages = {
  unavailable: 'assignment.unavailable',
  unsupported: 'assignment.unsupported',
  rejected: 'assignment.rejected',
  confirmation_required: 'assignment.confirmationRequired',
  failed: 'assignment.failed',
  uncertain: 'assignment.uncertain',
  cancelled: 'assignment.cancelled',
  mismatch: 'assignment.mismatch',
} as const;
export type ModeAssignmentFailure = {
  status: keyof typeof modeAssignmentMessages;
  hasApplyReceipt?: boolean;
};
export const modeAssignmentCode = (status: ModeAssignmentFailure['status']) => `RUNNER_ASSIGNMENT_${status.toUpperCase()}`;

function modeFailure(application: ConfigApplication | undefined, mode: string): ModeAssignmentFailure | undefined {
  if (!application) return { status: 'failed' };
  const { result, receipt } = application;
  if (receipt.state === 'rejected' || result?.apply_status === 'rejected')
    return { status: 'rejected', hasApplyReceipt: true };
  if (result?.apply_status === 'cancelled') return { status: 'cancelled', hasApplyReceipt: true };
  if (receipt.state === 'not-sent' || result?.apply_status === 'failed')
    return { status: 'failed', hasApplyReceipt: true };
  const confirmed = appliedRunMode(application);
  if (confirmed === undefined)
    return { status: 'uncertain', hasApplyReceipt: result?.apply_status !== 'applied' };
  if (confirmed !== mode) return { status: 'mismatch' };
}

export class RunnerQuickConfig {
  detail: HubText = '';
  confirmations: string[] = [];
  interaction?: Interaction;
  interactionBusy = false;
  private interactionUnknown = false;
  private accountReservationConfirmation = false;
  private continuation?: { command: string; attempt: CommandAttempt; provider: string | undefined };
  private restoring = false;
  private restorationFinished = false;
  private changing = false;
  private observedProviderReservation?: { current: string; destination: string };
  private settledActions = new Map<string, { outcome: string }>();
  private configInteractionRequest?: number;
  private deferredConfirmation = false;
  constructor(private readonly control: Control, private readonly selections: () => HubSelections | undefined,
    private readonly editable: () => boolean, private readonly changed: () => void,
    private readonly canRestore: () => boolean = () => false,
    private readonly ownsAssignment: (token: symbol) => boolean = () => false,
    private readonly notifications?: RunnerStatusNotifications) {}

  private report(text: HubText, source: object = {}, redundant?: () => boolean, tone?: 'warning') {
    if (text && !redundant?.()) this.notifications?.publish(source, { text, tone }, undefined, redundant);
  }

  get available() { return !this.unavailableReason; }
  get unavailableReason(): HubText {
    const { state } = this.control.snapshot;
    return state === 'ready' ? '' : msg(state === 'connecting' ? 'quick.connecting' : 'runtime.control.unavailable');
  }

  private selectionBlocked(assignment?: symbol): HubText {
    const { config } = this.control;
    if (this.unavailableReason) return this.unavailableReason;
    if (config.uncertain) return msg('config.receiptUnknown');
    const ownsConnection = assignment === undefined ? this.editable() && !this.control.assignmentLocked
      : this.ownsAssignment(assignment);
    if (!ownsConnection || this.restoring || this.continuation?.attempt.state === 'pending' && this.interaction)
      return msg('runtime.control.finishPending');
    return '';
  }

  private startupBlocked(): HubText {
    const { config, snapshot } = this.control;
    if (snapshot.state === 'connecting') return msg('quick.connecting');
    if (snapshot.state !== 'ready') return msg('runtime.control.unavailable');
    if (config.uncertain) return msg('config.receiptUnknown');
    const editable = this.editable() && !this.control.assignmentLocked;
    if (!editable || this.interactionBusy || this.control.busyExceptAssignment
      || this.control.work.writing || this.control.commandUnresolved || snapshot.observation?.attention.foreground_interaction_active)
      return msg('runtime.control.finishPending');
    if (!this.control.observationFresh)
      return msg('runtime.control.freshUnavailable');
    if (!config.requestAvailable) return msg('runtime.control.finishPending');
    return '';
  }

  get restorationPending() {
    return this.selections()?.restoreAtStartup && !this.restorationFinished;
  }
  get restorationActive() { return this.restoring; }
  get changeActive() { return this.changing; }

  finishRestoration() {
    if (!this.restorationPending) return;
    this.restorationFinished = true;
  }

  observeSettlements() {
    const { config, observationFresh } = this.control;
    if (!observationFresh || !config.observedAgentId) return;
    const previous = this.observedProviderReservation;
    this.observedProviderReservation = config.reservedProvider === null ? undefined
      : { current: config.observedAgentId, destination: config.reservedProvider };
    if (!config.capability?.independent_quick_settings && previous
      && previous.current !== config.observedAgentId && previous.destination === config.observedAgentId)
      this.adoptProvider(this.selections());
    const actions = config.postRunActions;
    const keys = new Set(actions.map(action => this.actionKey(action)));
    for (const key of this.settledActions.keys()) if (!keys.has(key)) this.settledActions.delete(key);
    for (const action of actions) this.observeSettlement(action);
  }

  private actionKey(action: PostRunAction) {
    return JSON.stringify([action.run_id, action.action_id]);
  }

  private observeSettlement(action: PostRunAction) {
    const { settlement } = action;
    const labels = { account_change: 'fields.account', provider_change: 'quick.provider',
      destination_settings_change: 'fields.model', target_change: 'fields.target',
      run_context_change: action.settings?.run_mode ? 'fields.runMode' : 'config.root' } as const;
    const label = labels[action.kind as keyof typeof labels];
    if (!label || !settlement) return;
    const key = this.actionKey(action), previous = this.settledActions.get(key);
    if (previous?.outcome === settlement.outcome) return;
    const source = { outcome: settlement.outcome };
    this.settledActions.set(key, source);
    if (action.phase !== 'cancelled' && settlement.outcome !== 'completed') {
      const redundant = settlement.outcome === 'failed' ? () => {
        const latest = this.control.config.postRunActions.find(candidate => this.actionKey(candidate) === key);
        return same(latest?.settlement, settlement) && runnerOwnsPresentation(latest?.presentation_disposition);
      } : undefined;
      this.report(msg(settlement.outcome === 'failed' ? 'quick.reservationFailed' : 'quick.reservationUncertain',
        { setting: msg(label), code: settlement.evidence }), source, redundant,
        settlement.outcome === 'uncertain' ? 'warning' : undefined);
    }
    if (settlement.outcome !== 'completed') return;
    const { config } = this.control, current = config.settings;
    if (!current) return;
    const committed: ConfigDesired = {};
    if (action.kind === 'account_change') committed.account = current.account;
    if (action.settings?.model) committed.model = current.model;
    if (action.settings?.service_tier) committed.service_tier = current.service_tier;
    if (action.settings?.run_mode) committed.run_mode = current.run_mode;
    if (action.settings?.root) committed.root = current.root ?? action.settings.root;
    if (Object.keys(committed).length || action.kind === 'provider_change')
      this.selections()?.synchronizeConfirmed(config, committed, current, action.kind === 'provider_change');
  }

  restoreSaved() {
    if (!this.restoring && this.restorationPending)
      return this.control.config.serializeSelection(() => this.restoreStartupSelection(), () => undefined);
  }

  private async restoreStartupSelection() {
    const owner = this.selections();
    if (!owner?.restoreAtStartup || !this.restorationPending || this.restoring || this.control.config.reservedProvider != null
      || this.startupBlocked() || !this.canRestore() || this.continuation) return;
    const snapshot = owner.defaults, { config } = this.control;
    const applicable = () => this.restorationPending === true && owner === this.selections() && snapshot === owner.defaults
      && this.canRestore() && !config.uncertain;
    let drafted = false;
    const provider = savedProvider(snapshot);
    this.restoring = true;
    try {
      if (provider && provider !== config.observedAgentId && !await this.changeProvider(provider)) return;
      if (!applicable() || !config.inspectionApplicable) return;
      const settings = config.settings;
      if (!settings || !isSessionProvider(config.observedAgentId)) return;
      const picks = provider === config.observedAgentId && provider ? snapshot.providerPreferences?.[provider] : undefined;
      const defaults = { ...snapshot,
        accountIdentity: picks?.accountIdentity === null ? undefined : snapshot.accountIdentity ?? picks?.accountIdentity,
        model: picks?.model === null || picks?.accountIdentity === null ? undefined : snapshot.model ?? picks?.model };
      const desired = startupSettings(defaults, config.observedAgentId, settings.run_mode);
      const changes = settingChanges(desired, settings);
      if (!Object.keys(changes).length) return;
      this.control.assignmentLocked = drafted = true;
      config.resetDraft();
      config.setDraft(changes);
      await config.createPlan();
      if (applicable() && config.canApply && config.plan?.plan_status === 'ready'
        && !Object.keys(config.plan.reservations ?? {}).length && config.plan.impact.account_selection !== 'reservation'
        && config.plan.steps.length) await config.apply(undefined, applicable);
    } catch {
      // Saved settings are best-effort. Explicit operations report their own failures.
    } finally {
      if (drafted) config.resetDraft();
      if (drafted) this.control.assignmentLocked = false;
      this.restoring = false;
      this.restorationFinished = true;
      this.detail = ''; this.confirmations = []; this.changed();
    }
  }

  rejectBeforeDispatch(detail: HubText, assigned = false) {
    this.detail = detail;
    if (!assigned) this.report(detail);
    this.confirmations = [];
    this.changed();
  }

  change(desired: ConfigDesired, modelProvider?: string, assignment?: symbol): Promise<{
    application?: ConfigApplication; failure?: ModeAssignmentFailure;
  } | undefined> {
    if (assignment !== undefined) return this.applySelection(desired, modelProvider, assignment);
    this.finishRestoration();
    if (this.pendingConfigInteraction !== undefined) {
      this.showCommandDetail(msg('quick.interactionPending'));
      return Promise.resolve({ failure: { status: 'unavailable' } } as const);
    }
    const selection = copy(desired);
    return this.control.config.serializeSelection(() => this.applySelection(selection, modelProvider), () => {
      this.rejectBeforeDispatch(this.unavailableReason || msg('config.identityChanged'));
      return { failure: { status: 'unavailable' } } as const;
    });
  }

  private async applySelection(desired: ConfigDesired, modelProvider?: string, assignment?: symbol) {
    this.finishRestoration();
    const { config } = this.control;
    const blocked = this.selectionBlocked(assignment);
    if (blocked) {
      this.rejectBeforeDispatch(blocked, assignment !== undefined);
      return { failure: { status: 'unavailable' } } as const;
    }
    if (!config.supports('plan') || !config.supports('apply')) {
      this.rejectBeforeDispatch(msg('config.unsupported'), assignment !== undefined);
      return { failure: { status: 'unsupported' } } as const;
    }
    this.restorationFinished = true;
    const owner = assignment === undefined ? this.selections() : undefined;
    if (assignment === undefined) this.control.assignmentLocked = true;
    this.changing = true;
    this.detail = ''; this.confirmations = []; this.accountReservationConfirmation = false; this.changed();
    let applied = false;
    let planRedundant: (() => boolean) | undefined;
    try {
      this.deferredConfirmation = false;
      if (modelProvider && modelProvider !== (config.reservedProvider ?? config.observedAgentId))
        throw new HubError(msg('config.identityChanged'));
      config.resetDraft();
      config.setDraft(desired);
      const planOutcome = await config.createPlan();
      if (planOutcome !== 'accepted' && planOutcome !== 'rejected') {
        this.detail = config.error || msg('config.notSent');
        return { failure: { status: planOutcome === 'outcome-unknown' ? 'uncertain' : 'failed' } } as const;
      }
      const plan = config.plan;
      const planReceipt = config.progress;
      planRedundant = () => runnerOwnsPresentation(plan?.presentation_disposition ?? planReceipt?.presentation_disposition);
      this.confirmations = plan?.plan_status === 'confirmation_required' ? plan.required_confirmations : [];
      this.accountReservationConfirmation = plan?.impact.account_selection === 'reservation';
      this.deferredConfirmation = !!plan?.continuation;
      if (!plan || !config.canApply || plan.continuation && !this.control.snapshot.features?.interaction
        || assignment !== undefined && plan.plan_status !== 'ready') {
        if (plan?.errors.length) this.detail = msg('config.requestFailed', { code: plan.errors.join(', ') });
        else if (plan?.continuation && !this.control.snapshot.features?.interaction
          || this.confirmations.length && !plan?.continuation && !this.continuationCommand)
          this.detail = msg('quick.unsupportedInteraction');
        else if (!this.confirmations.length) this.detail = config.error || msg('config.stalePlan');
        // A completed plan can carry validation or confirmation details in a rejected receipt.
        const planFailure = plan?.plan_status === 'confirmation_required' ? 'confirmation_required'
          : plan?.plan_status === 'invalid' ? 'failed'
          : planOutcome === 'rejected' ? 'rejected' : 'failed';
        return { failure: { status: planFailure } } as const;
      }
      if (assignment !== undefined && (this.accountReservationConfirmation || Object.keys(plan.reservations ?? {}).length)) {
        this.detail = msg('runtime.entry.selectionMismatch');
        return { failure: { status: 'mismatch' } } as const;
      }
      planRedundant = undefined;
      const application = await config.apply(application => {
        if (assignment === undefined) this.presentApplication(application);
        if (owner !== this.selections() || !application.result) return;
        const committed: ConfigDesired = {};
        for (const step of application.result.results) {
          if (step.outcome !== 'success' || !step.committed) continue;
          if (step.setting === 'run_mode' && application.result.current
            && application.result.current.run_mode !== step.committed.run_mode) continue;
          const verified = step.setting === 'run_mode' ? ['run_mode', 'root'] as const : [step.setting];
          for (const key of verified) Object.assign(committed, { [key]: step.committed[key] });
        }
        if (Object.keys(committed).some(key => key !== 'target'))
          owner?.synchronizeConfirmed(config, committed, confirmedSettings(application));
        if (config.latestApplication === application && application.verification === 'verified'
          && typeof this.detail !== 'string' && this.detail.key === 'config.receiptUnknown') this.detail = '';
      }, assignment === undefined ? undefined : () => this.ownsAssignment(assignment));
      applied = !!application;
      if (application && !application.result && assignment === undefined) this.presentApplication(application);
      const result = application?.result;
      if (result) {
        if (result.apply_status === 'applied') config.resetDraft();
        const reservations = result.results.filter(step => step.reservation_outcome || step.reservation_changed != null);
        if (result.apply_status === 'applied' && reservations.length) await this.control.fresh();
        const accountCommit = result.results.find(step => step.setting === 'account')?.committed?.account;
        if (accountCommit) await this.control.fresh(same(config.settings?.account, accountCommit));
        this.confirmations = result.plan?.required_confirmations ?? [];
        this.accountReservationConfirmation = (result.plan ?? plan).impact.account_selection === 'reservation';
        if (application) this.detail = this.applicationDiagnostic(application);
      } else if (!application) this.detail = config.error || msg('config.stalePlan');
      if (!this.confirmations.length) {
        if (config.error && !this.detail) this.detail = config.error;
      }
      if (assignment !== undefined && desired.run_mode) {
        const failure = modeFailure(application, desired.run_mode);
        if (failure) {
          if (!this.detail) this.detail = msg(modeAssignmentMessages[failure.status]);
          return { failure };
        }
      }
      if (assignment !== undefined) return { application };
    } catch (reason) {
      this.detail = errorText(reason);
      applied = false;
      planRedundant = undefined;
      return { failure: { status: 'failed' } } as const;
    }
    finally {
      if (assignment === undefined && !applied) this.report(this.detail, undefined, planRedundant);
      this.changing = false;
      if (assignment === undefined) this.control.assignmentLocked = false;
      this.changed();
    }
  }

  private applicationDiagnostic(application: ConfigApplication): HubText {
    const { receipt, result, verification } = application;
    if (receipt.state === 'not-sent') return msg('config.notSent');
    if (verification === 'unknown' || result?.apply_status === 'unknown') {
      const status = msg('config.receiptUnknown');
      const step = result?.results.find(item => item.outcome === 'unknown');
      const code = receipt.code ?? result?.code ?? step?.code;
      return code && !runnerOwnsPresentation(receipt.presentation_disposition ?? result?.presentation_disposition
        ?? step?.presentation_disposition) ? msg('quick.outcome', { status, code }) : status;
    }
    if (!result) return msg('config.requestFailed', { code: receipt.code ?? 'CONFIG_REQUEST_REJECTED' });
    if (result.apply_status === 'applied') {
      const requested = application.plan.desired.run_mode;
      if (!requested || result.results.some(step => step.setting === 'run_mode' && step.reservation_outcome)) return '';
      const confirmed = appliedRunMode(application);
      return confirmed === undefined ? msg('config.receiptUnknown')
        : confirmed !== requested ? msg('assignment.mismatch') : '';
    }
    const step = result.results.find(item => item.outcome !== 'success' && item.outcome !== 'not_attempted');
    const status = msg(applyOutcomes[result.apply_status]);
    const code = result.code ?? (result.apply_status === 'partial' ? undefined : step?.code ?? step?.codes?.join(', '));
    return code ? msg('quick.outcome', { status, code }) : status;
  }

  private presentApplication(application: ConfigApplication) {
    const { receipt, result, verification } = application;
    const independent = receipt.state === 'not-sent' || verification === 'unknown'
      || result?.apply_status === 'partial' || result?.apply_status === 'unknown' || result?.apply_status === 'applied';
    const redundant = independent ? undefined : () => {
      const { result, receipt } = application;
      const step = result?.results.find(item => item.outcome !== 'success' && item.outcome !== 'not_attempted');
      const aggregate = receipt.presentation_disposition ?? result?.presentation_disposition;
      return runnerOwnsPresentation(aggregate === undefined && !result?.code ? step?.presentation_disposition : aggregate);
    };
    if (verification === 'unknown' && !result) {
      this.report(this.applicationDiagnostic(application), {}, () => application.verification !== 'unknown', 'warning');
      return;
    }
    this.report(this.applicationDiagnostic(application), application, redundant, independent ? 'warning' : undefined);
    if (result?.apply_status === 'partial') {
      const step = result.results.find(item => item.outcome !== 'success' && item.outcome !== 'not_attempted');
      const code = step?.code ?? step?.codes?.join(', ');
      if (step && code) this.report(msg('config.requestFailed', { code }), step,
        () => runnerOwnsPresentation(step.presentation_disposition));
    }
  }

  async selectProvider(agentId: string) {
    this.finishRestoration();
    if (this.pendingConfigInteraction !== undefined) {
      this.showCommandDetail(msg('quick.interactionPending'));
      return;
    }
    await this.control.config.serializeSelection(() => this.changeProvider(agentId, true),
      () => { this.rejectBeforeDispatch(this.unavailableReason || msg('config.identityChanged')); return undefined; });
  }

  selectAssignedProvider(agentId: string, token: symbol) {
    this.finishRestoration();
    return this.changeProvider(agentId, true, token);
  }

  private async changeProvider(agentId: string, explicit = false, assignment?: symbol) {
    const blocked = explicit ? this.selectionBlocked(assignment) : this.startupBlocked();
    if (blocked) {
      if (explicit) this.rejectBeforeDispatch(blocked, assignment !== undefined);
      return;
    }
    const { config } = this.control;
    const action = assignment === undefined && explicit ? config.providerAction ?? 'select_provider' : 'select_provider';
    if (!config.supports(action)) {
      this.rejectBeforeDispatch(msg('config.unsupported'), assignment !== undefined);
      return;
    }
    if (action === 'select_provider' && config.observedAgentId === agentId) {
      this.detail = ''; this.confirmations = []; this.changed();
      return true;
    }
    const owner = this.selections();
    if (assignment === undefined) this.control.assignmentLocked = true;
    if (explicit) {
      this.changing = true;
      this.deferredConfirmation = false;
    }
    this.detail = ''; this.confirmations = []; this.changed();
    let redundant: (() => boolean) | undefined;
    try {
      const result = await config.selectProvider(agentId, action);
      if (!result) { this.detail = config.error || msg('config.notSent'); return; }
      if (!result.confirmed) {
        this.confirmations = result.confirmations ?? [];
        this.detail = result.reason || msg('config.requestFailed', { code: result.code ?? 'CONFIG_PROVIDER_REJECTED' });
        redundant = () => runnerOwnsPresentation(result.receipt?.presentation_disposition);
        return;
      }
      if (result.reservation) {
        await this.control.fresh();
        return true;
      }
      const observed = await this.control.fresh(config.observedAgentId === agentId);
      if (observed.observation?.selection.agent_id !== agentId) throw new HubError(msg('config.identityChanged'));
      if (explicit && assignment === undefined) this.adoptProvider(owner);
      return true;
    } catch (reason) { this.detail = errorText(reason); }
    finally {
      if (explicit && assignment === undefined) this.report(this.detail, undefined, redundant);
      this.changing = false;
      if (assignment === undefined) this.control.assignmentLocked = false;
      this.changed();
    }
  }

  private adoptProvider(owner: HubSelections | undefined) {
    const { config } = this.control;
    if (owner === this.selections()) {
      owner?.synchronizeConfirmed(config, {}, config.settings, true);
    }
  }

  get continuationCommand() {
    if (this.deferredConfirmation) return;
    const requirement = this.confirmations[0];
    if (requirement === 'release_provider_context_in_runner_terminal' || requirement === 'install_provider_in_runner_terminal') return '/provider';
    if (requirement === 'release_context_in_runner_terminal' && this.accountReservationConfirmation) return '/queue';
    if (requirement === 'release_context_in_runner_terminal' || requirement === 'release_direct_context_in_runner_terminal') return '/clear';
    if (requirement === 'discard_staged_briefs_in_runner_terminal') return '/run-mode';
  }

  get continuationEnabled() {
    return !!this.continuationCommand && !this.control.config.busy && !this.interactionBlocked();
  }

  private interactionBlocked(): HubText {
    const blocked = this.selectionBlocked();
    if (blocked) return blocked;
    if (this.interactionBusy || this.pendingConfigInteraction !== undefined) return msg('quick.interactionPending');
    if (!this.control.snapshot.features?.interaction) return msg('quick.unsupportedInteraction');
    return '';
  }

  get targetUnset() {
    return this.control.observationFresh && isUnboundTarget(this.control.snapshot.observation?.target);
  }

  get releaseTargetBlocked(): HubText {
    return this.targetUnset ? '' : this.interactionBlocked();
  }

  async releaseTarget() {
    if (this.targetUnset || this.releaseTargetBlocked) return;
    this.finishRestoration();
    await this.control.config.serializeSelection(async () => {
      if (this.targetUnset) return;
      const blocked = this.releaseTargetBlocked;
      if (blocked) {
        this.showCommandDetail(blocked);
        return;
      }
      this.confirmations = [];
      await this.openCommand('/clear');
    }, () => this.rejectBeforeDispatch(this.unavailableReason || msg('config.identityChanged')));
  }

  async openContinuation() {
    const command = this.continuationCommand;
    if (!this.continuationEnabled || !command) {
      this.showCommandDetail(this.unavailableReason || msg('quick.unsupportedInteraction'));
      return;
    }
    await this.openCommand(command);
  }

  get autoResumeInteractionAvailable() {
    return !this.interactionBusy && !this.continuation && !!this.control.snapshot.features?.interaction;
  }
  async configureAutoResume() {
    if (this.autoResumeInteractionAvailable) await this.openCommand('/auto-resume');
  }
  showCommandDetail(detail: HubText, source?: object) {
    this.report(detail, source);
    this.changed();
  }

  private async openCommand(command: string) {
    const provider = this.control.config.observedAgentId;
    this.interactionBusy = true; this.interactionUnknown = false; this.changed();
    try {
      const attempt = await this.control.command(command);
      if (attempt.admission.state !== 'submitted') throw new HubError(attempt.admission.state === 'not-sent'
        ? msg('runtime.entry.unsent', { reason: attempt.admission.detail }) : msg('config.receiptUnknown'));
      this.continuation = { command, attempt, provider };
      await this.readInteraction();
    } catch (reason) { this.report(errorText(reason)); }
    finally { this.interactionBusy = false; this.changed(); }
  }

  async respond(action: InteractionAction) {
    if (this.interactionBusy || this.interactionUnknown) return;
    if (!this.interaction?.actions.includes(action.action) || this.continuation?.attempt.state !== 'pending'
      && !this.pendingConfigInteraction) {
      if (this.continuation) await this.refreshInteraction();
      else this.showCommandDetail(msg('quick.reviewAgain'));
      return;
    }
    const interaction_id = this.interaction.interaction_id;
    this.interaction = undefined;
    this.interactionBusy = true; this.changed();
    try {
      const receipt = await this.control.interaction({ operation: 'interaction.respond', interaction_id, ...action });
      if (receipt.state === 'outcome-unknown' || (record(receipt.reply) && receipt.reply.outcome_unknown)) {
        this.interactionUnknown = true;
        throw new HubError(msg('config.receiptUnknown'));
      }
      if (receipt.state === 'not-sent') this.report(msg('config.notSent'), receipt);
      else if (receipt.state !== 'accepted') this.report(msg('config.requestFailed', { code: receipt.code ?? 'INTERACTION_REJECTED' }),
        receipt, () => 'presentation_disposition' in receipt && runnerOwnsPresentation(receipt.presentation_disposition));
      await this.readInteraction();
    } catch (reason) { this.report(errorText(reason)); }
    finally { this.interactionBusy = false; this.changed(); }
  }

  private async readInteraction() {
    const continuation = this.continuation;
    if (!continuation) {
      const id = this.pendingConfigInteraction;
      if (id === undefined) return;
      const receipt = await this.control.interaction({ operation: 'interaction.observe' });
      if (id !== this.pendingConfigInteraction) return;
      const view = record(receipt.reply) ? receipt.reply.interaction : undefined;
      if (record(view) && view.state === 'active') this.interaction = view as Interaction;
      else if (receipt.state !== 'accepted') this.report(msg('quick.unsupportedInteraction'), receipt);
      return;
    }
    const ready = await this.control.when(() => continuation.attempt.state !== 'pending'
      || this.control.snapshot.observation?.attention.foreground_interaction_active
      || continuation.attempt.result?.state === 'pending-interaction' ? true : undefined, controlTiming.refreshMs);
    if (ready && continuation.attempt.state === 'pending') {
        const receipt = await this.control.interaction({ operation: 'interaction.observe' });
        const view = record(receipt.reply) ? receipt.reply.interaction : undefined;
        if (record(view) && view.state === 'active') { this.interaction = view as Interaction; return; }
        if (receipt.state !== 'accepted' || (record(view) && view.state === 'unsupported')) {
          this.report(msg('quick.unsupportedInteraction'), receipt);
          return;
        }
    }
    if (continuation.attempt.state === 'pending') return;
    this.continuation = undefined;
    this.interaction = undefined;
    if (continuation.attempt.state === 'unknown') throw new HubError(msg('config.receiptUnknown'));
    const result = continuation.attempt.result;
    if (result?.state !== 'accepted' || result.ownerStatus === 'CANCELLED') {
      this.report(continuation.attempt.state === 'not-sent' ? msg('config.notSent')
        : msg('config.requestFailed', { code: result?.code ?? result?.ownerStatus ?? 'INTERACTION_CANCELLED' }),
      continuation.attempt, () => continuation.attempt.state !== 'not-sent'
        && runnerOwnsPresentation(continuation.attempt.result?.presentation_disposition));
      return;
    }
    if (!this.control.snapshot.observation || continuation.command === '/clear' && !this.control.observationFresh)
      await this.control.fresh(true);
    if (continuation.provider !== this.control.config.observedAgentId) this.adoptProvider(this.selections());
    else if (continuation.command === '/clear' && this.targetUnset)
      this.selections()?.synchronizeConfirmed(this.control.config, { target: '' });
    this.confirmations = [];
  }

  async refreshInteraction() {
    if (this.interactionBusy || this.interactionUnknown || !this.continuation && !this.pendingConfigInteraction) return;
    this.interactionBusy = true; this.changed();
    try { await this.readInteraction(); }
    catch (reason) { this.report(errorText(reason)); }
    finally { this.interactionBusy = false; this.changed(); }
  }

  private get pendingConfigInteraction() {
    const { progress } = this.control.config;
    if (progress?.state === 'pending-interaction') return progress.id;
  }

  observeConfigInteraction() {
    const id = this.pendingConfigInteraction;
    if (id === this.configInteractionRequest) return;
    this.configInteractionRequest = id;
    if (id === undefined) {
      if (!this.continuation) this.interaction = undefined;
    } else {
      this.interactionUnknown = false;
      void this.refreshInteraction();
    }
  }

  get canRefreshInteraction() {
    return !!(this.continuation || this.pendingConfigInteraction) && !this.interaction && !this.interactionUnknown;
  }
}
