import type { QuickConfigFeedback, QuickConfigSession, QuickConfigSelections } from './RunnerQuickConfig';
import type { RunnerConfigProvider } from './RunnerConfigProvider';
import type { RunnerConfigConfirmation } from './RunnerConfigConfirmation';
import { msg, type HubText } from './i18n';
import { isSessionProvider } from './runnerConfigContract';
import { startupSettings, savedProvider, settingChanges } from './runnerConfigDefaults';

export class RunnerConfigRestoration {
  private restoring = false;
  private finished = false;

  constructor(private readonly control: Pick<QuickConfigSession, 'config' | 'snapshot' | 'assignmentLocked'
    | 'busyExceptAssignment' | 'workWriting' | 'commands' | 'observationFresh'>,
    private readonly selections: QuickConfigSelections,
    private readonly confirmation: Pick<RunnerConfigConfirmation, 'interactionBusy' | 'hasContinuation' | 'clearRequirements'>,
    private readonly provider: Pick<RunnerConfigProvider, 'change'>, private readonly feedback: QuickConfigFeedback,
    private readonly editable: () => boolean, private readonly canRestore: () => boolean) {}

  get pending() { return this.selections()?.restoreAtStartup && !this.finished; }
  get active() { return this.restoring; }

  finish() {
    if (this.pending) this.suppress();
  }

  suppress() { this.finished = true; }

  private startupBlocked(): HubText {
    const { config, snapshot } = this.control;
    if (snapshot.state === 'connecting') return msg('quick.connecting');
    if (snapshot.state !== 'ready') return msg('runtime.control.unavailable');
    if (config.uncertain) return msg('config.receiptUnknown');
    const editable = this.editable() && !this.control.assignmentLocked;
    if (!editable || this.confirmation.interactionBusy || this.control.busyExceptAssignment
      || this.control.workWriting || this.control.commands.unresolved || snapshot.observation?.attention.foreground_interaction_active)
      return msg('runtime.control.finishPending');
    if (!this.control.observationFresh)
      return msg('runtime.control.freshUnavailable');
    if (!config.requestAvailable) return msg('runtime.control.finishPending');
    return '';
  }

  restore() {
    if (!this.restoring && this.pending)
      return this.control.config.serializeSelection(() => this.restoreStartupSelection(), () => undefined);
  }

  private async restoreStartupSelection() {
    const owner = this.selections();
    if (!owner?.restoreAtStartup || !this.pending || this.restoring || this.control.config.reservedProvider != null
      || this.startupBlocked() || !this.canRestore() || this.confirmation.hasContinuation) return;
    const snapshot = owner.defaults, { config } = this.control;
    const applicable = () => this.pending === true && owner === this.selections() && snapshot === owner.defaults
      && this.canRestore() && !config.uncertain;
    let drafted = false;
    const provider = savedProvider(snapshot);
    this.restoring = true;
    try {
      if (provider && provider !== config.observedAgentId
        && (this.startupBlocked() || config.capability?.independent_quick_settings
          && config.settingApplication('provider') !== 'immediate' || !await this.provider.change(provider))) return;
      if (!applicable() || !config.inspectionApplicable) return;
      const settings = config.settings;
      if (!settings || !isSessionProvider(config.observedAgentId)) return;
      const picks = provider === config.observedAgentId && provider ? snapshot.providerPreferences?.[provider] : undefined;
      const defaults = { ...snapshot,
        accountIdentity: picks?.accountIdentity === null ? undefined : snapshot.accountIdentity ?? picks?.accountIdentity,
        model: picks?.model === null || picks?.accountIdentity === null ? undefined : snapshot.model ?? picks?.model };
      const desired = startupSettings(defaults, config.observedAgentId, settings.run_mode);
      const changes = settingChanges(desired, settings);
      const keys = config.settingKeys(changes);
      const ready = () => applicable() && (!config.capability?.independent_quick_settings
        || keys.every(key => {
          const mode = config.settingApplication(key);
          return mode === 'immediate' || mode === 'next_execution';
        }));
      if (!keys.length || !ready()) return;
      this.control.assignmentLocked = drafted = true;
      config.resetDraft();
      config.setDraft(changes);
      await config.createPlan();
      if (ready() && config.canApply && config.plan?.plan_status === 'ready'
        && !Object.keys(config.plan.reservations ?? {}).length && config.plan.impact.account_selection !== 'reservation'
        && config.plan.steps.length) await config.apply(undefined, ready);
    } catch {
      // Saved settings are best-effort. Explicit operations report their own failures.
    } finally {
      if (drafted) config.resetDraft();
      if (drafted) this.control.assignmentLocked = false;
      this.restoring = false;
      this.finished = true;
      this.feedback.detail = ''; this.confirmation.clearRequirements(); this.feedback.changed();
    }
  }
}
