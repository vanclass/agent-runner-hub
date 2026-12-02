import { controlTiming, type CommandAttempt, type RunnerControl } from './runnerControl';
import { errorText, HubError, msg, type HubText } from './i18n';
import { isSessionProvider, record, same, type ConfigAccount, type ConfigDesired,
  type InteractionAction } from './runnerConfigContract';
import type { HubSelections } from './HubSelections';
import type { EntryDefaults } from './singleEntry';
import { confirmedSettings, type ConfigApplication } from './RunnerConfigService';
import { entryDefaultsToDesired, observedSettings, savedProvider, settingChanges } from './runnerConfigDefaults';

type Choice = { choice_id: string; label: string; description: string; enabled: boolean; disabled_reason: string };
type Interaction = { interaction_id: string; state: 'active'; prompt: string; context: string;
  actions: InteractionAction['action'][]; choices: Choice[]; consequences?: { text: string; role: string; details: string[] }[] };
type Control = Pick<RunnerControl, 'snapshot' | 'config' | 'work' | 'assignmentLocked' | 'busy'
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

function appliedMode(application: ConfigApplication) {
  if (application.verification !== 'verified') return;
  const result = application.result;
  const step = result?.results.find(step => step.setting === 'run_mode' && step.outcome === 'success');
  if (result?.apply_status === 'applied' || result?.apply_status === 'partial' && step)
    return result.current?.run_mode ?? step?.committed?.run_mode;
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
  constructor(private readonly control: Control, private readonly selections: () => HubSelections | undefined,
    private readonly editable: () => boolean, private readonly changed: () => void,
    private readonly canRestore: () => boolean = () => false) {}

  get available() {
    return !this.interactionBusy && this.editable() && this.control.observationFresh && !this.control.busy && !this.control.config.uncertain
      && !this.control.work.writing && !this.control.commandUnresolved
      && !this.control.snapshot.observation?.attention.foreground_interaction_active;
  }

  get restorationPending() {
    return this.selections()?.restoreOnConnect && !this.restorationFinished;
  }
  get restorationActive() { return this.restoring; }
  get changeActive() { return this.changing; }

  finishRestoration() {
    if (!this.restorationPending) return;
    this.restorationFinished = true;
    this.control.config.beginPresentation();
  }

  async restoreSaved() {
    const owner = this.selections();
    if (!owner?.restoreOnConnect || !this.restorationPending || this.restoring
      || !this.available || !this.canRestore() || this.continuation) return;
    const snapshot = owner.defaults, { config } = this.control;
    const applicable = () => this.restorationPending === true && owner === this.selections() && snapshot === owner.defaults
      && this.canRestore() && !config.uncertain;
    let drafted = false;
    const provider = savedProvider(snapshot);
    this.restoring = true;
    try {
      if (provider && provider !== config.observedAgentId && !await this.selectProvider(provider, snapshot)) return;
      if (!applicable() || !config.inspectionApplicable) return;
      const settings = config.settings;
      if (!settings || !isSessionProvider(config.observedAgentId)) return;
      const picks = provider === config.observedAgentId && provider ? snapshot.providerPreferences?.[provider] : undefined;
      const defaults = { ...snapshot,
        accountIdentity: picks?.accountIdentity === null ? undefined : snapshot.accountIdentity ?? picks?.accountIdentity,
        model: picks?.model === null || picks?.accountIdentity === null ? undefined : snapshot.model ?? picks?.model };
      const { desired } = entryDefaultsToDesired(defaults, config.observedAgentId, settings.run_mode);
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
      if (this.restorationPending && snapshot === owner.defaults) {
        this.restorationFinished = true;
        if (provider && provider === config.observedAgentId) owner.confirmRestoredProvider(snapshot, provider);
      }
      this.detail = ''; this.confirmations = []; config.beginPresentation(); this.changed();
    }
  }

  async change(desired: ConfigDesired, reasoningAccount?: ConfigAccount, onModeConfirmed?: () => void) {
    if (!this.available) return;
    this.restorationFinished = true;
    const { config } = this.control;
    const owner = this.selections();
    this.control.assignmentLocked = true;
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
        this.detail = config.error;
        return { planFailure: planOutcome === 'outcome-unknown' ? 'uncertain' : 'failed' } as const;
      }
      const plan = config.plan;
      this.confirmations = plan?.plan_status === 'confirmation_required' ? plan.required_confirmations : [];
      this.accountReservationConfirmation = plan?.impact.account_selection === 'reservation';
      if (!plan || !config.canApply) {
        if (!this.accountReservationConfirmation && desired.account && !desired.model && plan?.errors.length
          && plan.errors.every(code => code === 'CONFIG_MODEL_INVALID' || code === 'CONFIG_SERVICE_TIER_INVALID')) {
          const inspection = await config.inspect(desired.account, true);
          if (inspection?.catalog?.inspection.model_catalog_status === 'available') {
            config.beginPresentation();
            return { account: desired.account };
          }
          if (inspection?.error) { this.detail = inspection.error; return; }
        }
        if (plan?.errors.length) this.detail = msg('config.requestFailed', { code: plan.errors.join(', ') });
        else if (!this.confirmations.length) this.detail = config.error;
        // A completed plan can carry validation or confirmation details in a rejected receipt.
        const planFailure = plan?.plan_status === 'confirmation_required' ? 'confirmation_required'
          : plan?.plan_status === 'invalid' ? 'failed'
          : planOutcome === 'rejected' ? 'rejected' : 'failed';
        return { planFailure } as const;
      }
      const change = plan.changes.model;
      if (reasoningAccount && (!same(reasoningAccount, config.settings?.account)
        || change && desired.model?.id !== (change.from as ConfigDesired['model'])?.id))
        throw new HubError(msg('config.stalePlan'));
      const previous = config.latestApplication;
      await config.apply(application => {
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
          if (appliedMode(application) === desired.run_mode) {
            committed.run_mode = desired.run_mode;
            if (application.result.current?.root !== undefined) committed.root = application.result.current.root;
            onModeConfirmed?.();
          } else {
            delete committed.run_mode;
            delete committed.root;
          }
        }
        if (Object.keys(committed).length) owner?.synchronizeConfirmed(config, committed,
          confirmedSettings(application));
      });
      const result = config.latestApplication !== previous ? config.latestApplication?.result : undefined;
      if (result) {
        if (result.apply_status === 'applied') config.resetDraft();
        this.confirmations = result.plan?.required_confirmations ?? [];
        this.accountReservationConfirmation = (result.plan ?? plan).impact.account_selection === 'reservation';
        if (result.apply_status !== 'applied') this.detail = msg('quick.outcome', {
          status: msg(applyOutcomes[result.apply_status]), code: result.code ?? result.results.find(r => r.code)?.code ?? '',
        });
      }
      if (!this.confirmations.length) {
        if (owner === this.selections()) owner?.refreshConfirmedCatalog();
        if (config.error && !this.detail) this.detail = config.error;
      }
    } catch (reason) { this.detail = errorText(reason); }
    finally {
      this.changing = false;
      this.control.assignmentLocked = false;
      this.changed();
    }
  }

  async assignMode(mode: NonNullable<ConfigDesired['run_mode']>, root?: string): Promise<ModeAssignmentFailure | undefined> {
    const { config } = this.control;
    const previous = config.latestApplication;
    const attempt = await this.change({ run_mode: mode, ...(root !== undefined && { root }) });
    const application = config.latestApplication;
    if (!application || application === previous) {
      return { status: attempt?.planFailure ?? 'failed' };
    }
    const result = application.result;
    if (application.receipt.state === 'rejected' || result?.apply_status === 'rejected')
      return { status: 'rejected', hasApplyReceipt: true };
    if (result?.apply_status === 'cancelled') return { status: 'cancelled', hasApplyReceipt: true };
    if (application.receipt.state === 'failure' || application.receipt.state === 'not-sent'
      || result?.apply_status === 'failed' || result?.apply_status === 'partial')
      return { status: 'failed', hasApplyReceipt: true };
    const confirmed = appliedMode(application);
    if (confirmed === undefined) return { status: 'uncertain', hasApplyReceipt: result?.apply_status !== 'applied' };
    if (confirmed !== mode) return { status: 'mismatch' };
  }

  async selectProvider(agentId: string, restoration?: EntryDefaults) {
    if (!this.available) return;
    if (!restoration) this.restorationFinished = true;
    const { config } = this.control;
    if (config.observedAgentId === agentId) {
      this.detail = ''; this.confirmations = []; this.changed();
      return true;
    }
    const owner = this.selections();
    this.control.assignmentLocked = true;
    if (!restoration) {
      this.changing = true;
      config.beginPresentation();
    }
    this.detail = ''; this.confirmations = []; this.changed();
    try {
      const result = await config.selectProvider(agentId);
      if (!result) { this.detail = config.error; return; }
      if (!result.confirmed) {
        this.confirmations = result.confirmations ?? [];
        this.detail = result.reason || msg('config.requestFailed', { code: result.code ?? 'CONFIG_PROVIDER_REJECTED' });
        return;
      }
      const observed = await this.control.fresh(config.observedAgentId === agentId);
      if (observed.observation?.selection.agent_id !== agentId) throw new HubError(msg('config.identityChanged'));
      if (!restoration) this.adoptProvider(owner);
      return true;
    } catch (reason) { this.detail = errorText(reason); }
    finally {
      this.changing = false;
      this.control.assignmentLocked = false;
      this.changed();
    }
  }

  private adoptProvider(owner: HubSelections | undefined) {
    const { config } = this.control;
    if (owner === this.selections()) {
      owner?.synchronizeConfirmed(config, {}, config.settings, true);
      owner?.refreshConfirmedCatalog();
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

  async openContinuation() {
    if (!this.continuationEnabled || !this.continuationCommand) return;
    const command = this.continuationCommand;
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
    if (this.interactionBusy || this.interactionUnknown || !this.interaction?.actions.includes(action.action)
      || !this.continuation || this.continuation.attempt.state !== 'pending') return;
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
      this.detail = msg('config.requestFailed', { code: result?.code ?? result?.ownerStatus ?? 'INTERACTION_CANCELLED' });
      return;
    }
    if (!this.control.snapshot.observation) await this.control.fresh(true);
    if (continuation.provider !== this.control.config.observedAgentId) this.adoptProvider(this.selections());
    else if (this.control.config.observedAgentId !== 'none') {
      const { config } = this.control;
      if (continuation.command === '/clear' && config.settings?.target === '')
        this.selections()?.synchronizeConfirmed(config, { target: '' });
    }
    this.confirmations = [];
    this.detail = continuation.command === '/queue' ? '' : msg('quick.reviewAgain');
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
