import { controlTiming, type CommandAttempt, type RunnerControl } from './runnerControl';
import { errorText, HubError, msg, type HubText } from './i18n';
import { isSessionProvider, record, same, type ConfigAccount, type ConfigDesired, type ConfigSettings,
  type InteractionAction } from './runnerConfigContract';
import type { HubSelections } from './HubSelections';
import type { EntryDefaults } from './singleEntry';
import { entryDefaultsToDesired, observedSettings, savedProvider, settingChanges } from './runnerConfigDefaults';

type Choice = { choice_id: string; label: string; description: string; enabled: boolean; disabled_reason: string };
type Interaction = { interaction_id: string; state: 'active'; prompt: string; context: string;
  actions: InteractionAction['action'][]; choices: Choice[]; consequences?: { text: string; role: string; details: string[] }[] };
type Control = Pick<RunnerControl, 'snapshot' | 'config' | 'work' | 'assignmentLocked' | 'busy'
  | 'observationFresh' | 'commandUnresolved' | 'fresh' | 'command' | 'interaction' | 'when'>;
const applyOutcomes = { partial: 'quick.partial', rejected: 'quick.rejected', cancelled: 'quick.cancelled',
  failed: 'quick.failed', unknown: 'quick.unknown' } as const;

export class RunnerQuickConfig {
  detail: HubText = '';
  confirmations: string[] = [];
  interaction?: Interaction;
  interactionBusy = false;
  private interactionUnknown = false;
  private continuation?: { command: string; attempt: CommandAttempt; provider: string | undefined;
    restoration?: EntryDefaults; accepted?: boolean };
  private restoring = false;
  private restorationFinished = false;
  private restoredProvider?: EntryDefaults['provider'];
  private restorationConfirmation?: EntryDefaults;
  private supersededConfirmation?: EntryDefaults;
  private failedRestoration?: { provider?: string; desired: ConfigDesired };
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

  observeSettings(observation: NonNullable<Control['snapshot']['observation']>) {
    const failed = this.failedRestoration;
    if (failed && (!failed.provider || failed.provider === observation.selection.agent_id)
      && !Object.keys(settingChanges(failed.desired, observedSettings(observation))).length) {
      this.failedRestoration = undefined;
      this.detail = '';
      this.control.config.beginPresentation();
    }
  }

  async restoreSaved() {
    const owner = this.selections();
    if (!owner?.restoreOnConnect || this.restorationFinished || this.restoring) return;
    const snapshot = owner.defaults, { config } = this.control;
    if (this.continuation?.restoration && this.continuation.accepted && this.continuation.attempt.state !== 'pending') {
      await this.refreshInteraction();
      return;
    }
    if (this.supersededConfirmation === snapshot || this.interactionBusy || this.continuation) return;
    if (this.restorationConfirmation) {
      if (this.continuationCommand !== '/provider'
        || savedProvider(this.restorationConfirmation) === savedProvider(snapshot)) {
        this.restorationConfirmation = snapshot;
        return;
      }
      this.restorationConfirmation = undefined;
      this.confirmations = [];
      this.detail = '';
    }
    if (!this.available || !this.canRestore() || Boolean(config.plan) || Object.entries(config.draft).some(([key, value]) =>
      !same(config.actual?.current[key as keyof ConfigSettings], value))) return;
    const provider = savedProvider(snapshot);
    const switchProvider = provider && provider !== config.observedAgentId;
    const current = () => owner === this.selections() && snapshot === owner.defaults;
    const applicable = () => current() && this.canRestore() && !config.uncertain;
    const unresolved = (fields: string[]) => msg('config.defaultsUnresolved', { fields: fields.join(', ') });
    const finish = (detail: HubText = '', confirmedProvider = false) => {
      if (!current()) return;
      this.restorationFinished = true;
      this.detail = detail;
      const observation = this.control.snapshot.observation;
      if (this.failedRestoration && this.control.observationFresh && observation) this.observeSettings(observation);
      if (confirmedProvider) owner.confirmRestoredProvider(snapshot, provider);
    };
    let locked = false, drafted = false;
    this.restoring = true;
    try {
      if (switchProvider) {
        if (this.restoredProvider === provider) {
          finish(unresolved(['provider']));
          return;
        }
        const confirmed = await this.selectProvider(provider, snapshot);
        if (!confirmed) {
          if (current() && this.continuationCommand && this.confirmations.length)
            this.restorationConfirmation = snapshot;
          else {
            if (current() && !config.uncertain) this.failedRestoration = { provider, desired: {} };
            finish(this.detail || unresolved(['provider']));
          }
          if (config.uncertain) this.restorationFinished = true;
          return;
        }
        this.restoredProvider = provider;
      }
      if (!applicable()) return;
      const observed = config.observedAgentId;
      const providerConfirmed = !!provider && observed === provider;
      const picks = providerConfirmed ? snapshot.providerPreferences?.[provider] : undefined;
      const defaults = { ...snapshot,
        accountIdentity: picks?.accountIdentity === null ? undefined : snapshot.accountIdentity ?? picks?.accountIdentity,
        model: picks?.model === null ? undefined : snapshot.model ?? picks?.model };
      if (!defaults.accountIdentity && !defaults.model && !defaults.target && !defaults.runMode && !defaults.root) {
        finish('', providerConfirmed);
        return;
      }
      const observation = this.control.snapshot.observation;
      if (!observation) { finish(msg('config.incomplete'), providerConfirmed); return; }
      const settings = observedSettings(observation);
      const clearedAccountWithModel = picks?.accountIdentity === null && !!defaults.model;
      const { desired, unresolved: fields } = entryDefaultsToDesired(
        clearedAccountWithModel ? { ...defaults, model: undefined } : defaults, observed, settings.run_mode);
      if (clearedAccountWithModel) fields.push('model');
      const changes = settingChanges(desired, settings);
      const detail = fields.length ? unresolved(fields) : '';
      if (!Object.keys(changes).length) { finish(detail, providerConfirmed); return; }
      if (!config.inspectionApplicable || !config.supports('plan') || !config.supports('apply') || !isSessionProvider(observed)) {
        finish(msg('config.unsupported'), providerConfirmed);
        return;
      }
      this.control.assignmentLocked = locked = true;
      this.detail = ''; this.confirmations = []; this.changed();
      if (Object.keys(config.draft).length) config.resetDraft();
      drafted = true;
      config.setDraft(changes);
      await config.createPlan();
      if (!applicable()) return;
      this.confirmations = config.plan?.required_confirmations ?? [];
      if (!config.canApply) {
        if (this.continuationCommand && this.confirmations.length) this.restorationConfirmation = snapshot;
        else {
          if (!detail && current()) this.failedRestoration = { provider, desired };
          finish(config.error || msg('config.requestFailed', {
            code: config.plan?.errors.join(', ') || 'CONFIG_PLAN_UNAVAILABLE',
          }), providerConfirmed);
        }
        return;
      }
      if (config.plan && !config.plan.steps.length && !Object.keys(config.plan.changes).length) {
        const settings = await config.verifyPlanSettings();
        if (applicable()) finish(!Object.keys(settingChanges(desired, settings.current)).length
          ? detail : msg('config.incomplete'), providerConfirmed);
        return;
      }
      const previous = config.latestApplication;
      let skipped = false;
      await config.apply(undefined, () => {
        skipped = !applicable();
        return !skipped;
      });
      if (skipped) return;
      const application = config.latestApplication;
      const result = application !== previous ? application?.result : undefined;
      if (config.uncertain) this.restorationFinished = true;
      this.confirmations = result?.plan?.required_confirmations ?? [];
      if (current() && !config.uncertain && result?.apply_status === 'rejected' && !result.results.length
        && this.continuationCommand) {
        this.restorationConfirmation = snapshot;
        return;
      }
      if (result?.apply_status !== 'applied' || application?.verification !== 'verified'
        || !application.inspection || Object.keys(settingChanges(desired, application.inspection.current)).length) {
        if (!detail && current() && !config.uncertain) this.failedRestoration = { provider, desired };
        finish(result && result.apply_status !== 'applied' ? msg('quick.outcome', {
          status: msg(applyOutcomes[result.apply_status]), code: result.code ?? result.results.find(r => r.code)?.code ?? '',
        }) : config.error || msg('config.incomplete'), providerConfirmed);
        return;
      }
      finish(detail, providerConfirmed);
    } catch (reason) { finish(errorText(reason)); }
    finally {
      if (drafted) config.resetDraft();
      if (locked) this.control.assignmentLocked = false;
      this.restoring = false;
      this.changed();
    }
  }

  async change(desired: ConfigDesired, reasoningAccount?: ConfigAccount, onModeConfirmed?: () => void) {
    if (!this.available) return;
    this.supersedeRestorationConfirmation();
    const { config } = this.control;
    const owner = this.selections();
    this.control.assignmentLocked = true;
    this.detail = ''; this.confirmations = []; this.changed();
    try {
      const observation = this.control.snapshot.observation;
      const settings = observation && observedSettings(observation);
      const reasoningMatches = ({ current, effective }: NonNullable<typeof config.actual>) => same(reasoningAccount, current.account)
        && current.model.id === desired.model?.id && (effective.next_model ?? effective.model) === desired.model?.id;
      if (reasoningAccount && (!same(reasoningAccount, settings?.account) || settings?.model?.id !== desired.model?.id))
        throw new HubError(msg('config.stalePlan'));
      config.resetDraft();
      if (settings && !Object.keys(settingChanges(desired, settings)).length) {
        if (owner && owner === this.selections()) {
          if (desired.run_mode) onModeConfirmed?.();
          owner.synchronizeConfirmed(config, desired, settings);
        }
        return;
      }
      config.setDraft(desired);
      await config.createPlan();
      const plan = config.plan;
      this.confirmations = plan?.required_confirmations ?? [];
      if (!plan || !config.canApply) {
        if (desired.account && !desired.model && plan?.errors.length
          && plan.errors.every(code => code === 'CONFIG_MODEL_INVALID' || code === 'CONFIG_SERVICE_TIER_INVALID')) {
          const inspection = await config.inspect(desired.account, true);
          if (inspection?.catalog?.inspection.model_catalog_status === 'available') return { account: desired.account };
        }
        if (plan?.errors.length) this.detail = msg('config.requestFailed', { code: plan.errors.join(', ') });
        else if (!this.confirmations.length) this.detail = config.error;
        return;
      }
      const noOp = !plan.steps.length && !Object.keys(plan.changes).length;
      const verified = reasoningAccount || noOp ? await config.verifyPlanSettings() : undefined;
      if (reasoningAccount && verified && !reasoningMatches(verified)) throw new HubError(msg('config.stalePlan'));
      if (noOp && verified) {
        if (owner && owner === this.selections()) {
          if (desired.run_mode && desired.run_mode === verified.current.run_mode) onModeConfirmed?.();
          owner.synchronizeConfirmed(config, desired, verified.current);
        }
        config.resetDraft();
        return;
      }
      const previous = config.latestApplication;
      await config.apply(application => {
        if (owner !== this.selections() || !application.result) return;
        const committed: ConfigDesired = {};
        for (const step of application.result.results) {
          if (step.outcome !== 'success' || !step.committed) continue;
          const verified = step.setting === 'run_mode' ? ['run_mode', 'root'] as const : [step.setting];
          for (const key of verified) Object.assign(committed, { [key]: step.committed[key] });
        }
        if (application.result.apply_status === 'applied') Object.assign(committed, application.plan.desired);
        if (!application.result.outcome_unknown && desired.run_mode && committed.run_mode === desired.run_mode)
          onModeConfirmed?.();
        if (Object.keys(committed).length) owner?.synchronizeConfirmed(config, committed,
          { ...application.before, ...committed });
      });
      const result = config.latestApplication !== previous ? config.latestApplication?.result : undefined;
      if (result) {
        this.confirmations = result.plan?.required_confirmations ?? [];
        if (result.apply_status !== 'applied') this.detail = msg('quick.outcome', {
          status: msg(applyOutcomes[result.apply_status]), code: result.code ?? result.results.find(r => r.code)?.code ?? '',
        });
      }
      if (!this.confirmations.length) {
        if (owner === this.selections()) owner?.refreshConfirmedCatalog();
        if (config.error && !this.detail) this.detail = config.error;
      }
    } catch (reason) { this.detail = errorText(reason); }
    finally { this.control.assignmentLocked = false; this.changed(); }
  }

  async selectProvider(agentId: string, restoration?: EntryDefaults) {
    if (!this.available) return;
    if (!restoration) this.supersedeRestorationConfirmation();
    const { config } = this.control;
    if (config.observedAgentId === agentId) {
      this.detail = ''; this.confirmations = []; this.changed();
      return true;
    }
    const owner = this.selections();
    this.control.assignmentLocked = true;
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
      if (!restoration) await this.adoptProvider(owner);
      return true;
    } catch (reason) { this.detail = errorText(reason); }
    finally { this.control.assignmentLocked = false; this.changed(); }
  }

  private async adoptProvider(owner: HubSelections | undefined) {
    const { config } = this.control;
    const provider = config.observedAgentId;
    const actual = config.inspectionApplicable ? await config.readSettings().catch(() => undefined) : undefined;
    if (provider !== config.observedAgentId) throw new HubError(msg('config.identityChanged'));
    const observation = this.control.snapshot.observation;
    if (owner === this.selections()) {
      owner?.synchronizeConfirmed(config, {}, actual?.current ?? (observation && observedSettings(observation)), true);
      owner?.refreshConfirmedCatalog();
    }
  }

  private supersedeRestorationConfirmation() {
    this.restorationFinished = true;
    if (this.failedRestoration) this.control.config.beginPresentation();
    this.failedRestoration = undefined;
    if (!this.restorationConfirmation) return;
    this.supersededConfirmation = this.restorationConfirmation;
    this.restorationConfirmation = undefined;
  }

  get continuationCommand() {
    const requirement = this.confirmations[0];
    if (requirement === 'release_provider_context_in_runner_terminal' || requirement === 'install_provider_in_runner_terminal') return '/provider';
    if (requirement === 'release_context_in_runner_terminal' || requirement === 'release_direct_context_in_runner_terminal') return '/clear';
    if (requirement === 'discard_staged_briefs_in_runner_terminal') return '/run-mode';
  }

  get continuationEnabled() {
    return this.available && (!this.restorationConfirmation || this.canRestore())
      && !!this.continuationCommand && !!this.control.snapshot.features?.interaction;
  }

  async openContinuation() {
    if (!this.continuationEnabled || !this.continuationCommand) return;
    const command = this.continuationCommand;
    const provider = this.control.config.observedAgentId;
    this.interactionBusy = true; this.interactionUnknown = false; this.detail = ''; this.changed();
    try {
      const attempt = await this.control.command(command);
      this.continuation = { command, attempt, provider, restoration: this.restorationConfirmation };
      if (attempt.admission.state !== 'submitted') throw new HubError(msg('config.requestFailed', { code: attempt.admission.detail }));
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
      if (receipt.state === 'accepted' && this.continuation) {
        this.continuation.accepted = action.action !== 'cancel' && action.action !== 'back';
      }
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
    if (continuation.restoration) {
      this.restorationConfirmation = undefined;
      this.confirmations = [];
      this.restorationFinished = !continuation.accepted || continuation.attempt.result?.state !== 'accepted'
        || continuation.attempt.result.ownerStatus === 'CANCELLED';
    }
    if (continuation.attempt.state === 'unknown') throw new HubError(msg('config.receiptUnknown'));
    const result = continuation.attempt.result;
    if (result?.state !== 'accepted' || result.ownerStatus === 'CANCELLED') {
      this.detail = msg('config.requestFailed', { code: result?.code ?? result?.ownerStatus ?? 'INTERACTION_CANCELLED' });
      return;
    }
    try { if (!this.control.snapshot.observation) await this.control.fresh(true); }
    catch (reason) {
      if (continuation.restoration) this.restorationFinished = true;
      throw reason;
    }
    if (continuation.restoration) { this.detail = ''; return; }
    if (continuation.provider !== this.control.config.observedAgentId) await this.adoptProvider(this.selections());
    else if (this.control.config.observedAgentId !== 'none') {
      const { config } = this.control;
      await config.inspect(undefined, true, true);
      if (continuation.command === '/clear' && config.actual?.current.target === '')
        this.selections()?.synchronizeConfirmed(config, { target: '' });
    }
    this.confirmations = [];
    this.detail = msg('quick.reviewAgain');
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
