import { controlTiming, type CommandAttempt, type ControlResult, type RunnerControl } from './runnerControl';
import { errorText, HubError, msg, type HubText } from './i18n';
import { isSessionProvider, record, same, type ConfigAccount, type ConfigDesired,
  type InteractionAction } from './runnerConfigContract';
import type { HubSelections } from './HubSelections';
import { appliedRunMode, confirmedSettings, type ConfigApplication } from './RunnerConfigService';
import { startupSettings, isUnboundTarget, observedSettings, savedProvider, settingChanges } from './runnerConfigDefaults';

type Choice = { choice_id: string; label: string; description: string; enabled: boolean; disabled_reason: string };
type Interaction = { interaction_id: string; state: 'active'; prompt: string; context: string;
  actions: InteractionAction['action'][]; choices: Choice[]; consequences?: { text: string; role: string; details: string[] }[] };
type Control = Pick<RunnerControl, 'snapshot' | 'config' | 'work' | 'assignmentLocked' | 'busyExceptAssignment'
  | 'observationFresh' | 'commandUnresolved' | 'fresh' | 'command' | 'interaction' | 'when'>;
const applyOutcomes = { partial: 'quick.partial', rejected: 'quick.rejected', cancelled: 'quick.cancelled',
  failed: 'quick.failed', unknown: 'quick.unknown' } as const;

export function publishedAutoResumeResult(result: ControlResult | undefined) {
  return result?.ownerStatus === 'CANCELLED'
    || result?.code === 'AUTO_RESUME_INTERVAL_INVALID'
    || result?.code === 'AUTO_RESUME_MODE_UNSUPPORTED'
    || result?.code === 'AUTO_RESUME_WORKER_CLEANUP_INCOMPLETE';
}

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
  constructor(private readonly control: Control, private readonly selections: () => HubSelections | undefined,
    private readonly editable: () => boolean, private readonly changed: () => void,
    private readonly canRestore: () => boolean = () => false,
    private readonly ownsAssignment: (token: symbol) => boolean = () => false) {}

  get available() { return !this.unavailableReason; }
  get unavailableReason() { return this.blocked(); }

  private blocked(assignment?: symbol): HubText {
    const { config, snapshot } = this.control;
    if (snapshot.state === 'connecting') return msg('quick.connecting');
    if (snapshot.state !== 'ready') return msg('runtime.control.unavailable');
    if (config.uncertain) return msg('config.receiptUnknown');
    const editable = assignment === undefined ? this.editable() && !this.control.assignmentLocked
      : this.control.assignmentLocked && this.ownsAssignment(assignment);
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
    this.control.config.beginPresentation();
  }

  observeProviderReservation() {
    const { config, observationFresh } = this.control;
    if (!observationFresh || !config.observedAgentId) return;
    const previous = this.observedProviderReservation;
    this.observedProviderReservation = config.reservedProvider === null ? undefined
      : { current: config.observedAgentId, destination: config.reservedProvider };
    if (previous && previous.current !== config.observedAgentId && previous.destination === config.observedAgentId)
      this.adoptProvider(this.selections());
  }

  async restoreSaved() {
    const owner = this.selections();
    if (!owner?.restoreAtStartup || !this.restorationPending || this.restoring || this.control.config.reservedProvider != null
      || !this.available || !this.canRestore() || this.continuation) return;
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
      if (applicable() && config.canApply && config.plan?.steps.length) await config.apply(undefined, applicable);
    } catch {
      // Saved settings are best-effort. Explicit operations report their own failures.
    } finally {
      if (drafted) config.resetDraft();
      if (drafted) this.control.assignmentLocked = false;
      this.restoring = false;
      this.restorationFinished = true;
      this.detail = ''; this.confirmations = []; config.beginPresentation(); this.changed();
    }
  }

  rejectBeforeDispatch(detail: HubText) {
    this.control.config.beginPresentation();
    this.detail = detail;
    this.confirmations = [];
    this.changed();
  }

  async change(desired: ConfigDesired, reasoningAccount?: ConfigAccount, assignment?: symbol) {
    this.finishRestoration();
    const { config } = this.control;
    const blocked = this.blocked(assignment);
    if (blocked) {
      this.rejectBeforeDispatch(blocked);
      return { failure: { status: 'unavailable' } } as const;
    }
    if (desired.run_mode && Object.keys(desired).length === 1
      && this.control.snapshot.observation?.run_mode === desired.run_mode) {
      this.restorationFinished = true;
      this.detail = ''; this.confirmations = [];
      config.beginPresentation();
      if (assignment === undefined) this.selections()?.synchronizeConfirmed(config, desired);
      this.changed();
      return;
    }
    if (!config.supports('plan') || !config.supports('apply')) {
      this.rejectBeforeDispatch(msg('config.unsupported'));
      return { failure: { status: 'unsupported' } } as const;
    }
    this.restorationFinished = true;
    const owner = assignment === undefined ? this.selections() : undefined;
    if (assignment === undefined) this.control.assignmentLocked = true;
    this.changing = true;
    config.beginPresentation();
    this.detail = ''; this.confirmations = []; this.accountReservationConfirmation = false; this.changed();
    try {
      const observation = this.control.snapshot.observation;
      const settings = observation && observedSettings(observation);
      if (reasoningAccount && (!same(reasoningAccount, settings?.account) || settings?.model?.id !== desired.model?.id))
        throw new HubError(msg('config.stalePlan'));
      config.resetDraft();
      config.setDraft(desired);
      const planOutcome = await config.createPlan();
      if (planOutcome !== 'accepted' && planOutcome !== 'rejected') {
        this.detail = config.error || msg('config.notSent');
        return { failure: { status: planOutcome === 'outcome-unknown' ? 'uncertain' : 'failed' } } as const;
      }
      const plan = config.plan;
      this.confirmations = plan?.plan_status === 'confirmation_required' ? plan.required_confirmations : [];
      this.accountReservationConfirmation = plan?.impact.account_selection === 'reservation';
      if (!plan || !config.canApply) {
        if (assignment === undefined && config.reservedProvider === null && !this.accountReservationConfirmation && desired.account && !desired.model && plan?.errors.length
          && plan.errors.every(code => code === 'CONFIG_MODEL_INVALID' || code === 'CONFIG_SERVICE_TIER_INVALID')) {
          const inspection = await config.inspect(desired.account, true);
          if (inspection?.catalog?.inspection.model_catalog_status === 'available') {
            config.beginPresentation();
            return { account: desired.account };
          }
          if (inspection?.error) {
            this.detail = inspection.error;
            return { failure: { status: 'failed' } } as const;
          }
        }
        if (plan?.errors.length) this.detail = msg('config.requestFailed', { code: plan.errors.join(', ') });
        else if (!this.confirmations.length) this.detail = config.error || msg('config.stalePlan');
        // A completed plan can carry validation or confirmation details in a rejected receipt.
        const planFailure = plan?.plan_status === 'confirmation_required' ? 'confirmation_required'
          : plan?.plan_status === 'invalid' ? 'failed'
          : planOutcome === 'rejected' ? 'rejected' : 'failed';
        return { failure: { status: planFailure } } as const;
      }
      const change = plan.changes.model;
      if (reasoningAccount && (!same(reasoningAccount, config.settings?.account)
        || change && desired.model?.id !== (change.from as ConfigDesired['model'])?.id))
        throw new HubError(msg('config.stalePlan'));
      if (assignment !== undefined && this.accountReservationConfirmation) {
        this.detail = msg('runtime.entry.selectionMismatch');
        return { failure: { status: 'mismatch' } } as const;
      }
      const application = await config.apply(application => {
        if (owner !== this.selections() || !application.result) return;
        const committed: ConfigDesired = {};
        for (const step of application.result.results) {
          if (step.outcome !== 'success' || !step.committed) continue;
          const verified = step.setting === 'run_mode' ? ['run_mode', 'root'] as const : [step.setting];
          for (const key of verified) Object.assign(committed, { [key]: step.committed[key] });
        }
        if (application.result.apply_status === 'applied') {
          const { account, run_mode, root, ...other } = application.plan.desired;
          Object.assign(committed, other,
            !run_mode && root !== undefined ? { root } : {},
            application.plan.impact.account_selection !== 'reservation' && account ? { account } : {});
        }
        if (desired.run_mode) {
          if (appliedRunMode(application) === desired.run_mode) {
            committed.run_mode = desired.run_mode;
            if (application.result.current?.root !== undefined) committed.root = application.result.current.root;
          } else {
            delete committed.run_mode;
            delete committed.root;
          }
        }
        if (Object.keys(committed).some(key => key !== 'target'))
          owner?.synchronizeConfirmed(config, committed, confirmedSettings(application));
      }, assignment === undefined ? undefined : () => this.ownsAssignment(assignment));
      const result = application?.result;
      const stopped = result?.results.find(step => step.outcome !== 'success');
      // Owner failures and cancellations are presented by Runner. Revalidation
      // has no owner result, and a partial apply still needs its aggregate outcome.
      const published = application?.verification === 'verified' && (
        result?.apply_status === 'cancelled' && stopped?.owner_status === 'CANCELLED'
        || result?.apply_status === 'failed' && ['FAILED', 'FAILURE'].includes(stopped?.owner_status ?? '')
      );
      if (result) {
        if (result.apply_status === 'applied') config.resetDraft();
        this.confirmations = result.plan?.required_confirmations ?? [];
        this.accountReservationConfirmation = (result.plan ?? plan).impact.account_selection === 'reservation';
        if (!published && result.apply_status !== 'applied') this.detail = msg('quick.outcome', {
          status: msg(applyOutcomes[result.apply_status]), code: result.code ?? stopped?.code ?? stopped?.codes?.join(', ') ?? '',
        });
        else if (application?.verification === 'unknown') this.detail = msg('config.receiptUnknown');
      } else if (!application) this.detail = config.error || msg('config.stalePlan');
      if (!this.confirmations.length) {
        if (config.error && !this.detail) this.detail = config.error;
      }
      if (desired.run_mode) {
        const failure = modeFailure(application, desired.run_mode);
        if (failure) {
          if (!this.detail && !published) this.detail = msg(modeAssignmentMessages[failure.status]);
          return { failure };
        }
      }
      if (assignment !== undefined) return { application };
    } catch (reason) {
      this.detail = errorText(reason);
      return { failure: { status: 'failed' } } as const;
    }
    finally {
      this.changing = false;
      if (assignment === undefined) this.control.assignmentLocked = false;
      this.changed();
    }
  }

  async selectProvider(agentId: string) {
    this.finishRestoration();
    await this.changeProvider(agentId, true);
  }

  selectAssignedProvider(agentId: string, token: symbol) {
    this.finishRestoration();
    return this.changeProvider(agentId, true, token);
  }

  private async changeProvider(agentId: string, explicit = false, assignment?: symbol) {
    const blocked = this.blocked(assignment);
    if (blocked) {
      if (explicit) this.rejectBeforeDispatch(blocked);
      return;
    }
    const { config } = this.control;
    const action = explicit && assignment === undefined ? config.providerAction : 'select_provider';
    if (!action) {
      this.rejectBeforeDispatch(msg('quick.settingBlocked'));
      return;
    }
    if (action === 'select_provider' && config.observedAgentId === agentId) {
      if (explicit) config.beginPresentation();
      this.detail = ''; this.confirmations = []; this.changed();
      return true;
    }
    const owner = this.selections();
    if (assignment === undefined) this.control.assignmentLocked = true;
    if (explicit) {
      this.changing = true;
      config.beginPresentation();
    }
    this.detail = ''; this.confirmations = []; this.changed();
    try {
      const result = await config.selectProvider(agentId, action);
      if (!result) { this.detail = config.presentedError || msg('config.notSent'); return; }
      if (!result.confirmed) {
        this.confirmations = result.confirmations ?? [];
        this.detail = result.reason || msg('config.requestFailed', { code: result.code ?? 'CONFIG_PROVIDER_REJECTED' });
        return;
      }
      if (result.reservation) return true;
      const observed = await this.control.fresh(config.observedAgentId === agentId);
      if (observed.observation?.selection.agent_id !== agentId) throw new HubError(msg('config.identityChanged'));
      if (explicit && assignment === undefined) this.adoptProvider(owner);
      return true;
    } catch (reason) { this.detail = errorText(reason); }
    finally {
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
    const requirement = this.confirmations[0];
    if (requirement === 'release_provider_context_in_runner_terminal' || requirement === 'install_provider_in_runner_terminal') return '/provider';
    if (requirement === 'release_context_in_runner_terminal' && this.accountReservationConfirmation) return '/queue';
    if (requirement === 'release_context_in_runner_terminal' || requirement === 'release_direct_context_in_runner_terminal') return '/clear';
    if (requirement === 'discard_staged_briefs_in_runner_terminal') return '/run-mode';
  }

  get continuationEnabled() {
    return this.available && !!this.continuationCommand && !!this.control.snapshot.features?.interaction;
  }

  get targetUnset() {
    return this.control.observationFresh && isUnboundTarget(this.control.snapshot.observation?.target);
  }

  get releaseTargetBlocked(): HubText {
    const { snapshot, config } = this.control;
    if (this.targetUnset) return '';
    if (this.unavailableReason) return this.unavailableReason;
    if (this.changing || config.busy || this.continuation) return msg('runtime.control.finishPending');
    if (!snapshot.features?.interaction) return msg('quick.unsupportedInteraction');
    return '';
  }

  async releaseTarget() {
    if (this.targetUnset || this.releaseTargetBlocked) return;
    this.finishRestoration();
    this.confirmations = [];
    await this.openCommand('/clear');
  }

  async openContinuation() {
    const command = this.continuationCommand;
    if (!this.continuationEnabled || !command) {
      this.detail = this.unavailableReason || msg('quick.unsupportedInteraction');
      this.changed();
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
  showCommandDetail(detail: HubText) {
    this.detail = detail;
    this.changed();
  }

  private async openCommand(command: string) {
    const provider = this.control.config.observedAgentId;
    this.interactionBusy = true; this.interactionUnknown = false; this.detail = ''; this.changed();
    try {
      const attempt = await this.control.command(command);
      if (attempt.admission.state !== 'submitted') throw new HubError(msg('config.requestFailed', { code: attempt.admission.detail }));
      this.continuation = { command, attempt, provider };
      await this.readInteraction();
    } catch (reason) { this.detail = errorText(reason); }
    finally { this.interactionBusy = false; this.changed(); }
  }

  async respond(action: InteractionAction) {
    if (this.interactionBusy || this.interactionUnknown) return;
    if (!this.interaction?.actions.includes(action.action) || this.continuation?.attempt.state !== 'pending') {
      if (this.continuation) await this.refreshInteraction();
      else { this.detail = msg('quick.reviewAgain'); this.changed(); }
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
      if (receipt.state !== 'accepted') this.detail = msg('config.requestFailed', { code: receipt.code ?? 'INTERACTION_REJECTED' });
      await this.readInteraction();
    } catch (reason) { this.detail = errorText(reason); }
    finally { this.interactionBusy = false; this.changed(); }
  }

  private async readInteraction() {
    const continuation = this.continuation;
    if (!continuation) return;
    const ready = await this.control.when(() => continuation.attempt.state !== 'pending'
      || this.control.snapshot.observation?.attention.foreground_interaction_active
      || continuation.attempt.result?.state === 'pending-interaction' ? true : undefined, controlTiming.refreshMs);
    if (ready && continuation.attempt.state === 'pending') {
        const receipt = await this.control.interaction({ operation: 'interaction.observe' });
        const view = record(receipt.reply) ? receipt.reply.interaction : undefined;
        if (record(view) && view.state === 'active') { this.interaction = view as Interaction; return; }
        if (receipt.state !== 'accepted' || (record(view) && view.state === 'unsupported')) {
          this.detail = msg('quick.unsupportedInteraction');
          return;
        }
    }
    if (continuation.attempt.state === 'pending') {
      this.detail = msg('quick.interactionPending');
      return;
    }
    this.continuation = undefined;
    this.interaction = undefined;
    if (continuation.attempt.state === 'unknown') throw new HubError(msg('config.receiptUnknown'));
    const result = continuation.attempt.result;
    if (result?.state !== 'accepted' || result.ownerStatus === 'CANCELLED') {
      const command = continuation.command;
      const published = command === '/auto-resume' && publishedAutoResumeResult(result)
        || result?.ownerStatus === 'FAILED' && (command === '/queue' || command === '/provider' || command === '/run-mode');
      this.detail = published ? '' : msg('config.requestFailed', { code: result?.code ?? result?.ownerStatus ?? 'INTERACTION_CANCELLED' });
      return;
    }
    if (!this.control.snapshot.observation || continuation.command === '/clear' && !this.control.observationFresh)
      await this.control.fresh(true);
    if (continuation.provider !== this.control.config.observedAgentId) this.adoptProvider(this.selections());
    else if (continuation.command === '/clear' && this.targetUnset)
      this.selections()?.synchronizeConfirmed(this.control.config, { target: '' });
    this.confirmations = [];
    this.detail = continuation.command === '/queue' || continuation.command === '/auto-resume' ? '' : msg('quick.reviewAgain');
  }

  async refreshInteraction() {
    if (this.interactionBusy || this.interactionUnknown || !this.continuation) return;
    this.interactionBusy = true; this.changed();
    try { await this.readInteraction(); }
    catch (reason) { this.detail = errorText(reason); }
    finally { this.interactionBusy = false; this.changed(); }
  }

  get canRefreshInteraction() { return !!this.continuation && !this.interaction && !this.interactionUnknown; }
}
