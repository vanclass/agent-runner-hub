import type { QuickConfigFeedback, QuickConfigSession, QuickConfigSelections } from './RunnerQuickConfig';
import type { RunnerConfigProvider } from './RunnerConfigProvider';
import type { RunnerConfigConfirmation } from './RunnerConfigConfirmation';
import { errorText, msg, type HubText } from './i18n';
import { planDiagnostic, type ConfigApplication } from './RunnerConfigService';
import { runnerOwnsPresentation } from './runnerSubmission';
import { isSessionProvider } from './runnerConfigContract';
import { startupSettings, savedProvider, settingChanges } from './runnerConfigDefaults';

export class RunnerConfigRestoration {
  private restoring = false;
  private finished = false;

  constructor(private readonly control: Pick<QuickConfigSession, 'config' | 'snapshot' | 'assignmentLocked'
    | 'busyExceptAssignment' | 'workWriting' | 'commands' | 'observationFresh'>,
    private readonly selections: QuickConfigSelections,
    private readonly confirmation: Pick<RunnerConfigConfirmation, 'interactionBusy' | 'hasContinuation'>,
    private readonly provider: Pick<RunnerConfigProvider, 'change'>, private readonly feedback: QuickConfigFeedback,
    private readonly editable: () => boolean, private readonly canRestore: () => boolean,
    private readonly presentApplication: (application: ConfigApplication) => void) {}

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
    let failure: HubText = '';
    const provider = savedProvider(snapshot);
    const saved = snapshot.model ?? (provider ? snapshot.providerPreferences?.[provider]?.model : undefined);
    const latest = saved?.model === 'Latest' && saved.agent_id === provider;
    this.restoring = true;
    try {
      if (provider && provider !== config.observedAgentId
        && (this.startupBlocked() || config.capability?.independent_quick_settings
          && config.settingApplication('provider') !== 'immediate' || !await this.provider.change(provider))) {
        const receipt = config.progress;
        if (receipt?.operation !== 'session_config.select_provider' || receipt.state !== 'rejected'
          || receipt.decodeError || !runnerOwnsPresentation(receipt.presentation_disposition))
          failure = this.feedback.detail || msg('config.notSent');
        return;
      }
      if (!applicable()) return;
      if (!config.inspectionApplicable) {
        failure = msg('config.restoreUnavailable');
        return;
      }
      const settings = config.settings;
      if (!settings || !isSessionProvider(config.observedAgentId)) return;
      const picks = provider === config.observedAgentId && provider ? snapshot.providerPreferences?.[provider] : undefined;
      const defaults = { ...snapshot,
        accountIdentity: picks?.accountIdentity === null ? undefined : snapshot.accountIdentity ?? picks?.accountIdentity,
        model: picks?.model === null || picks?.accountIdentity === null ? undefined : snapshot.model ?? picks?.model };
      const desired = startupSettings(defaults, config.observedAgentId, settings.run_mode);
      if (owner.resume?.target) desired.target = owner.resume.target;
      const changes = settingChanges(desired, settings);
      if (changes.account && desired.model?.restore) changes.model = desired.model;
      const keys = config.settingKeys(changes);
      const ready = () => applicable() && (!config.capability?.independent_quick_settings
        || keys.every(key => {
          const mode = config.settingApplication(key);
          return mode === 'immediate' || mode === 'next_execution';
        }));
      if (!keys.length) return;
      if (!ready()) {
        failure = msg('assignment.unavailable');
        return;
      }
      this.control.assignmentLocked = drafted = true;
      config.resetDraft();
      config.setDraft(changes);
      await config.createPlan();
      if (!applicable()) return;
      const plan = config.plan;
      if (!ready() || !config.canApply || plan?.plan_status !== 'ready'
        || Object.keys(plan.reservations ?? {}).length || plan.impact.account_selection === 'reservation') {
        if (config.progress?.decodeError || !runnerOwnsPresentation(plan?.presentation_disposition
          ?? config.progress?.presentation_disposition))
          failure = planDiagnostic(plan, config.progress) || config.error || msg('config.notSent');
        return;
      }
      if (!plan.steps.length) return;
      const application = await config.apply(undefined, ready);
      const result = application?.result;
      if (!application) failure = config.error || msg('config.notSent');
      else if (application.verification !== 'verified' || result?.apply_status !== 'applied') {
        if (latest || application.receipt.decodeError || application.receipt.phase !== 'completed')
          this.presentApplication(application);
      } else if (changes.model?.restore && settingChanges({ model: changes.model }, result.current ?? {}).model) {
        failure = msg('runtime.entry.selectionMismatch');
      }
    } catch (reason) {
      failure = errorText(reason);
    } finally {
      if (drafted) config.resetDraft();
      if (drafted) this.control.assignmentLocked = false;
      this.restoring = false;
      this.finished = true;
      this.feedback.detail = latest || owner.resume ? failure : '';
      if (this.feedback.detail) this.feedback.report(this.feedback.detail);
      this.feedback.changed();
    }
  }
}
