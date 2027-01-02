import type { RunnerStatusNotifications } from './RunnerStatusNotifications';
import { runnerOwnsPresentation } from './runnerSubmission';
import { errorText, HubError, msg, type HubText } from './i18n';
import { copy, featureDetail, isDirector, isDirectRunMode, locationFields, same, type ConfigDesired, type ConfigPlan, type SettingKey } from './runnerConfigContract';
import type { RunMode } from './RunnerNavigation';
import type { HubSelections } from './HubSelections';
import { settingChanges } from './runnerConfigDefaults';
import { appliedRunMode, confirmedSettings, planDiagnostic, type ConfigApplication, type RunnerConfigService } from './RunnerConfigService';
import type { ControlSnapshot, RunnerControl } from './runnerControl';
import { bindProduct, type ProductRun } from './productRun';
import type { RunnerControlConnection } from './runnerControlTransport';
import { flattenCommands, type RunnerCommands } from './RunnerCommands';
import { RunnerConfigConfirmation } from './RunnerConfigConfirmation';
import { RunnerConfigProvider } from './RunnerConfigProvider';
import { RunnerConfigReservations } from './RunnerConfigReservations';
import { RunnerConfigRestoration } from './RunnerConfigRestoration';

export interface QuickConfigSession extends Pick<RunnerControlConnection, 'snapshot' | 'authenticated'> {
  assignmentLocked: boolean;
  readonly config: RunnerConfigService;
  readonly commands: Pick<RunnerCommands, 'command' | 'unresolved'>;
  readonly busyExceptAssignment: boolean;
  readonly observationFresh: boolean;
  readonly workWriting: boolean;
  readonly recoveryInteraction?: number;
  fresh(reuseCurrent?: boolean): Promise<ControlSnapshot>;
}

export type QuickConfigSelections = () => HubSelections | undefined;

export class QuickConfigFeedback {
  detail: HubText = '';
  changing = false;

  constructor(private readonly connection: Pick<QuickConfigSession, 'snapshot'>, readonly changed: () => void,
    private readonly notifications?: RunnerStatusNotifications) {}

  report(text: HubText, tone: 'error' | 'warning' | 'result', source: object = {}, redundant?: () => boolean) {
    if (text && !redundant?.()) this.notifications?.publish(source, { text, tone }, undefined, redundant);
    else this.notifications?.remove(source);
  }

  get available() { return !this.unavailableReason; }
  get unavailableReason(): HubText {
    const { state } = this.connection.snapshot;
    return state === 'ready' ? '' : msg(state === 'connecting' ? 'quick.connecting' : 'runtime.control.unavailable');
  }

  showCommandDetail(detail: HubText, source?: object, tone: 'error' | 'warning' = 'error') {
    this.report(detail, tone, source);
    this.changed();
  }
}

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

function confirmationDiagnostic(plan: ConfigPlan): HubText {
  if (plan.required_confirmations.length > 1) return msg('quick.outcome', {
    status: msg('assignment.confirmationRequired'), code: plan.required_confirmations.join('\n'),
  });
  const requirement = plan.required_confirmations[0];
  let command;
  switch (requirement) {
    case 'discard_staged_briefs_in_runner_terminal': command = '/run-mode'; break;
    case 'release_provider_context_in_runner_terminal':
    case 'install_provider_in_runner_terminal': command = '/provider'; break;
    case 'release_context_in_runner_terminal':
    case 'release_direct_context_in_runner_terminal':
      command = plan.impact.account_selection === 'reservation' ? '/queue' : '/clear';
      break;
    default: return msg('assignment.confirmationRequired');
  }
  return msg('quick.openCommand', { command });
}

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
  readonly feedback: QuickConfigFeedback;
  readonly confirmation: RunnerConfigConfirmation;
  readonly restoration: RunnerConfigRestoration;
  readonly reservations: RunnerConfigReservations;
  private readonly provider: RunnerConfigProvider;
  private modeAttempt?: { connection: QuickConfigSession['authenticated']; failed: boolean };

  constructor(private readonly control: QuickConfigSession, private readonly selections: QuickConfigSelections,
    private readonly editable: () => boolean, changed: () => void,
    canRestore: () => boolean = () => false,
    private readonly ownsAssignment: (token: symbol) => boolean = () => false,
    notifications?: RunnerStatusNotifications) {
    this.feedback = new QuickConfigFeedback(control, changed, notifications);
    // Target release sends /clear. It needs the same ownership checks but no plan or Apply.
    const blocked = () => this.settingAccess('target').reason;
    const reject = (detail: HubText, assigned?: boolean) => this.rejectBeforeDispatch(detail, assigned);
    this.confirmation = new RunnerConfigConfirmation(control, selections, this.feedback,
      blocked, () => this.restoration.finish(), reject);
    this.provider = new RunnerConfigProvider(control, selections, this.feedback,
      assignment => this.setting('provider', assignment).reason, reject);
    this.restoration = new RunnerConfigRestoration(control, selections, this.confirmation, this.provider,
      this.feedback, editable, canRestore, application => this.presentApplication(application));
    this.reservations = new RunnerConfigReservations(control, selections, this.feedback);
  }

  get available() { return this.feedback.available; }
  get changeActive() { return this.feedback.changing; }
  get detail() { return this.feedback.detail; }

  retryMode() {
    if (this.modeAttempt?.failed) this.modeAttempt = undefined;
    this.feedback.changed();
  }

  get initializationFailed() { return !!this.modeAttempt?.failed; }

  initializeMode(mode: RunMode, ownsTab: () => boolean, product?: { request: ProductRun; control: RunnerControl }) {
    const { config, snapshot, authenticated: connection } = this.control;
    const owner = this.selections();
    if (!owner || !connection || same(this.modeAttempt?.connection, connection)
      || !this.editable() || !this.control.observationFresh || snapshot.deliveryIncomplete
      || !config.requestAvailable || config.busy || this.control.assignmentLocked
      || this.control.busyExceptAssignment || this.confirmation.interactionBusy) return;
    this.modeAttempt = { connection, failed: false };
    const attempt = this.modeAttempt;
    const current = () => this.modeAttempt === attempt && ownsTab() && this.editable()
      && this.selections() === owner && same(connection, this.control.authenticated);
    const matches = () => !config.uncertain && this.control.observationFresh && !this.control.snapshot.deliveryIncomplete
      && config.settings?.run_mode === mode && config.pendingSettings.run_mode == null
      && (!isDirectRunMode(mode) || typeof config.settings.root === 'string' && config.pendingSettings.root == null);
    const fail = () => {
      if (!current()) return;
      attempt.failed = true;
      this.feedback.changed();
    };
    void config.serializeSelection(async () => {
      if (!current()) return;
      if (product) {
        if (!await bindProduct(product.control, product.request, current) || !current()) return fail();
        if (mode === 'language-run') owner.confirmTabMode(mode);
        else owner.synchronizeConfirmed(config, { run_mode: mode });
        this.feedback.changed();
        return;
      }
      if (!matches()) {
        if (config.uncertain || config.reservationPending || !this.control.observationFresh) return fail();
        const { application } = await this.applySelection({ run_mode: mode }, undefined, undefined, current);
        if (!current()) return;
        if (!application || application.result?.apply_status !== 'applied'
          || appliedRunMode(application) !== mode) return fail();
        const root = confirmedSettings(application).root;
        const verified = () => matches() && (!isDirectRunMode(mode) || config.settings?.root === root);
        if (!verified()) await this.control.fresh();
        if (!current()) return;
        if (!verified()) return fail();
      }
      owner.synchronizeConfirmed(config, { run_mode: mode, root: config.settings?.root });
      this.feedback.changed();
    }, fail).catch(fail);
  }

  setting(key: SettingKey, assignment?: symbol) {
    const access = this.settingAccess(key, assignment);
    if (access.state !== 'available') return access;
    const { config } = this.control;
    const supported = key === 'provider' ? !!config.providerAction : config.supports('plan') && config.supports('apply');
    return supported ? access : { ...access, state: 'unavailable', reason: msg('config.unsupported') } as const;
  }

  private settingAccess(key: SettingKey, assignment?: symbol) {
    const { config } = this.control;
    const application = config.settingApplication(key);
    if (this.control.snapshot.observation?.run_mode === 'language-run'
      && (key === 'target' || key === 'run_mode' || key === 'root'))
      return { state: 'blocked', application, reason: msg('language.leave') } as const;
    const reason = this.selectionBlocked(assignment, key);
    if (reason) return { state: config.uncertain ? 'unverified' : 'blocked', application, reason } as const;
    if (this.confirmation.pendingConfigInteraction !== undefined || this.confirmation.interactionBusy)
      return { state: 'pending', application, reason: msg('quick.interactionPending') } as const;
    if (config.capability?.independent_quick_settings && (!this.control.observationFresh || this.control.snapshot.deliveryIncomplete))
      return { state: 'unverified', application, reason: msg('runtime.entry.freshUnavailable') } as const;
    if (assignment === undefined && (key === 'target' || key === 'root') && !locationFields(config.settings?.run_mode)[key])
      return { state: 'unavailable', application, reason: msg('quick.settingUnavailable') } as const;
    if ((config.capability?.independent_quick_settings || isDirector(key) || assignment !== undefined)
      && application === 'unavailable'
      || assignment !== undefined && key === 'provider'
        && config.capability?.independent_quick_settings && application !== 'immediate') {
      const commandId = isDirector(key) ? 'settings' : key === 'root' ? 'run_mode'
        : key === 'account' ? 'account.select'
        : key === 'reasoning_effort' || key === 'service_tier' ? 'model' : key;
      const command = flattenCommands(this.control.snapshot.observation?.commands ?? [])
        .find(item => item.id === commandId && !item.enabled);
      return { state: 'unavailable', application,
        reason: command?.disabled_reason || msg('quick.settingUnavailable') } as const;
    }
    return { state: 'available', application, reason: '' } as const;
  }

  private selectionBlocked(assignment?: symbol, key?: SettingKey): HubText {
    const { config } = this.control;
    if (this.feedback.unavailableReason) return this.feedback.unavailableReason;
    if (config.blocksSettings(key && assignment === undefined ? [key] : undefined)) return msg('config.receiptUnknown');
    const ownsConnection = assignment === undefined ? this.editable() && (!this.control.assignmentLocked || this.changeActive)
      : this.ownsAssignment(assignment);
    if (!ownsConnection || this.restoration.active || this.confirmation.blockingContinuation)
      return msg('runtime.control.finishPending');
    return '';
  }

  rejectBeforeDispatch(detail: HubText, assigned = false) {
    this.feedback.detail = detail;
    if (!assigned) this.feedback.report(detail, 'error');
    this.feedback.changed();
  }

  change(desired: ConfigDesired, modelProvider?: string, assignment?: symbol, bulkCurrent?: () => boolean): Promise<{
    application?: ConfigApplication; failure?: ModeAssignmentFailure;
  } | undefined> {
    if (assignment !== undefined) return this.applySelection(desired, modelProvider, assignment);
    this.restoration.finish();
    if (this.confirmation.pendingConfigInteraction !== undefined) {
      this.feedback.changed();
      return Promise.resolve({ failure: { status: 'unavailable' } } as const);
    }
    const selection = copy(desired);
    const accountMode = 'account' in selection ? this.control.config.settingApplication('account') : undefined;
    return this.control.config.serializeSelection(async () => {
      if (bulkCurrent && !bulkCurrent()) {
        this.rejectBeforeDispatch(msg('config.identityChanged'));
        return { failure: { status: 'unavailable' } } as const;
      }
      if (accountMode && accountMode !== this.control.config.settingApplication('account')) {
        this.rejectBeforeDispatch(msg('config.stalePlan'));
        return { failure: { status: 'unavailable' } } as const;
      }
      return this.applySelection(selection, modelProvider, undefined, undefined, accountMode === 'reservation', bulkCurrent);
    }, () => {
      this.rejectBeforeDispatch(this.feedback.unavailableReason || msg('config.identityChanged'));
      return { failure: { status: 'unavailable' } } as const;
    });
  }

  private async applySelection(desired: ConfigDesired, modelProvider?: string, assignment?: symbol,
    initializing?: () => boolean, explicitAccountReservation = false, bulkCurrent?: () => boolean) {
    this.restoration.finish();
    const { config } = this.control;
    const keys = config.settingKeys(desired);
    const blocked = keys.map(key => this.setting(key, assignment).reason).find(Boolean);
    if (blocked) {
      this.rejectBeforeDispatch(blocked, assignment !== undefined);
      return { failure: { status: 'unavailable' } } as const;
    }
    if (!config.supports('plan') || !config.supports('apply')) {
      this.rejectBeforeDispatch(msg('config.unsupported'), assignment !== undefined);
      return { failure: { status: 'unsupported' } } as const;
    }
    this.restoration.suppress();
    const owner = assignment === undefined ? this.selections() : undefined;
    if (assignment === undefined) this.control.assignmentLocked = true;
    this.feedback.changing = true;
    this.feedback.detail = ''; this.feedback.changed();
    let applied = false;
    let planTone: 'warning' | 'error' = 'error';
    let planRedundant: (() => boolean) | undefined;
    try {
      if (modelProvider && modelProvider !== (config.reservedProvider ?? config.observedAgentId))
        throw new HubError(msg('config.identityChanged'));
      config.resetDraft();
      config.setDraft(desired);
      const planOutcome = await config.createPlan();
      const plan = config.plan;
      const planReceipt = config.progress;
      if (planOutcome === 'outcome-unknown' || plan?.plan_status === 'confirmation_required') planTone = 'warning';
      planRedundant = () => !planReceipt?.decodeError && runnerOwnsPresentation(planReceipt?.presentation_disposition
        ?? plan?.presentation_disposition);
      if (planOutcome !== 'accepted' && planOutcome !== 'rejected') {
        this.feedback.detail = planDiagnostic(config.plan, planReceipt) || config.error || msg('config.notSent');
        return { failure: { status: planOutcome === 'outcome-unknown' ? 'uncertain' : 'failed' } } as const;
      }
      // A terminal confirmation needs the individual composer, which the bulk dialog cannot operate.
      if (bulkCurrent && plan?.plan_status === 'confirmation_required') {
        this.feedback.detail = planDiagnostic(plan, planReceipt) || msg('assignment.confirmationRequired');
        return { failure: { status: 'confirmation_required' } } as const;
      }
      if (!plan || !config.canApply || assignment !== undefined && plan.plan_status !== 'ready') {
        const legacy = plan?.plan_status === 'confirmation_required'
          && (!plan.continuation || !config.supports('confirm_reservation'));
        this.feedback.detail = planDiagnostic(plan, planReceipt) || config.error
          || (legacy ? confirmationDiagnostic(plan) : msg('config.stalePlan'));
        // A completed plan can carry validation or confirmation details in a rejected receipt.
        const planFailure = plan?.plan_status === 'confirmation_required' ? 'confirmation_required'
          : plan?.plan_status === 'invalid' ? 'failed'
          : planOutcome === 'rejected' ? 'rejected' : 'failed';
        return { failure: { status: planFailure } } as const;
      }
      if (assignment !== undefined && (plan.impact.account_selection === 'reservation' || Object.keys(plan.reservations ?? {}).length)) {
        this.feedback.detail = msg('runtime.entry.selectionMismatch');
        return { failure: { status: 'mismatch' } } as const;
      }
      if (assignment === undefined && 'account' in desired && config.capability?.reservation_consent
        && (explicitAccountReservation !== (config.settingApplication('account') === 'reservation')
          || !explicitAccountReservation && plan.impact.account_selection === 'reservation')) {
        this.feedback.detail = msg('config.stalePlan');
        planRedundant = undefined;
        return { failure: { status: 'unavailable' } } as const;
      }
      planRedundant = undefined;
      const committed: ConfigDesired = {};
      const application = await config.apply(application => {
        if (initializing && !initializing()) return;
        if (assignment === undefined) this.presentApplication(application);
        if (!application.result) return;
        for (const step of application.result.results) {
          if (step.outcome !== 'success' || !step.committed || isDirector(step.setting)) continue;
          if (step.setting === 'run_mode' && application.result.current
            && application.result.current.run_mode !== step.committed.run_mode) continue;
          const verified = step.setting === 'run_mode'
            ? !desired.run_mode ? ['root'] as const
              : locationFields(desired.run_mode).root ? ['run_mode', 'root'] as const : ['run_mode'] as const
            : [step.setting];
          for (const key of verified) Object.assign(committed, { [key]: step.committed[key] });
        }
        if (initializing || owner !== this.selections()) return;
        if (typeof committed.target === 'string' && committed.target === desired.target
          && application.verification === 'verified') owner?.rememberTarget(committed.target);
        if (Object.keys(committed).some(key => key !== 'target'))
          owner?.synchronizeConfirmed(config, committed, confirmedSettings(application));
        if (config.latestApplication === application && application.verification === 'verified'
          && typeof this.feedback.detail !== 'string' && this.feedback.detail.key === 'config.receiptUnknown') this.feedback.detail = '';
      }, () => (!initializing || initializing()) && (!bulkCurrent || bulkCurrent())
        && keys.every(key => this.setting(key, assignment).state === 'available'),
      explicitAccountReservation);
      applied = !!application;
      if (application && !application.result && assignment === undefined) this.presentApplication(application);
      if (application?.verification === 'observed' || application?.verification === 'different') {
        const readback = config.actual;
        const settings = config.settings;
        const fields = Object.keys(desired) as (keyof ConfigDesired)[];
        const current = readback && fields.every(key => same(settings?.[key], readback.current[key]))
          && same(readback.reserved_account, config.reservedAccount)
          && same(readback.pending_settings ?? {}, config.pendingSettings)
          && same(readback.post_run_actions ?? [], config.postRunActions);
        if (!this.control.observationFresh || !current) await this.control.fresh();
      }
      const result = application?.result;
      if (result) {
        if (result.apply_status === 'applied') config.resetDraft();
        const reserved = result.results.some(step => step.outcome === 'success'
          && (step.reservation_outcome || step.reservation_changed != null));
        const changed = Object.keys(settingChanges(committed, config.settings ?? {})).length > 0;
        if (reserved || changed || !this.control.observationFresh && Object.keys(committed).length) {
          const observed = this.control.snapshot.observation?.session_config;
          const matchesReservation = observed && result.pending_settings && result.post_run_actions
            && same(observed.pending_settings, result.pending_settings)
            && same(observed.post_run_actions, result.post_run_actions)
            && same(observed.reserved_account, result.reserved_account)
            && observed.reserved_provider === result.reserved_provider;
          await this.control.fresh(!changed && (!reserved || !!matchesReservation));
        }
      }
      this.feedback.detail = application ? this.applicationDiagnostic(application, assignment !== undefined)
        : config.error || msg('config.stalePlan');
      if (config.error && !this.feedback.detail) this.feedback.detail = config.error;
      if (assignment !== undefined && desired.run_mode) {
        const failure = modeFailure(application, desired.run_mode);
        if (failure) {
          if (!this.feedback.detail) this.feedback.detail = msg(modeAssignmentMessages[failure.status]);
          return { failure, application };
        }
      }
      return { application };
    } catch (reason) {
      this.feedback.detail = errorText(reason);
      applied = false;
      planRedundant = undefined;
      return { failure: { status: 'failed' } } as const;
    }
    finally {
      if (assignment === undefined && !applied) this.feedback.report(this.feedback.detail, planTone, undefined, planRedundant);
      this.feedback.changing = false;
      if (assignment === undefined) this.control.assignmentLocked = false;
      this.feedback.changed();
    }
  }

  private applicationDiagnostic(application: ConfigApplication, assigned = false): HubText {
    const { receipt, result, verification } = application;
    const published = runnerOwnsPresentation(receipt.presentation_disposition ?? result?.presentation_disposition);
    const steps = assigned ? result?.results.filter(step => step.outcome !== 'success'
      && step.outcome !== 'not_attempted' && !runnerOwnsPresentation(step.presentation_disposition)) ?? [] : [];
    const causes = [...new Set([published ? receipt.decodeError : featureDetail(receipt) || result?.code,
      ...steps.flatMap(step => [receipt.operation, step.setting, step.code, ...step.codes ?? [], ...step.diagnostics ?? []])])]
      .filter(Boolean).join('\n');
    const withEvidence = (status: HubText) => causes ? msg('quick.outcome', { status, code: causes }) : status;
    if (receipt.state === 'not-sent') return withEvidence(msg('config.notSent'));
    if (!result && (receipt.stateBeforeDecode ?? receipt.state) === 'failure') return withEvidence(msg('quick.failed'));
    if (!result && receipt.state === 'rejected') return withEvidence(msg('quick.rejected'));
    if (verification === 'observed') return withEvidence(msg('config.readbackMatches'));
    if (verification === 'different') {
      let detail = withEvidence(msg('config.readbackDifferent'));
      for (const { setting, expected, observed } of application.differences ?? [])
        detail = msg('quick.outcome', { status: detail, code: msg('config.settingDifference', {
          setting, expected: JSON.stringify(expected), observed: JSON.stringify(observed),
        }) });
      return detail;
    }
    if (verification === 'unknown' || result?.apply_status === 'unknown') {
      const status = msg(!result && receipt.phase === 'completed' ? 'config.readbackUnknown' : 'config.receiptUnknown');
      if (application.readbackError)
        return msg('quick.outcome', { status: withEvidence(status), code: application.readbackError });
      return withEvidence(status);
    }
    if (!result) return withEvidence(msg('config.receiptUnknown'));
    if (result.apply_status === 'applied') {
      const requested = application.plan.desired.run_mode;
      if (!requested || result.results.some(step => step.setting === 'run_mode' && step.reservation_outcome)) return '';
      const confirmed = appliedRunMode(application);
      return confirmed === undefined ? msg('config.receiptUnknown')
        : confirmed !== requested ? msg('assignment.mismatch') : '';
    }
    const status = msg(applyOutcomes[result.apply_status]);
    if (published) return assigned || receipt.decodeError ? withEvidence(status) : '';
    const code = [causes, ...result.plan?.errors ?? [], result.plan?.recommended_next_action].filter(Boolean).join('\n');
    if (!assigned && !code && result.results.length && result.apply_status !== 'partial') return '';
    return code ? msg('quick.outcome', { status, code }) : status;
  }

  private readonly waiting = new Map<ConfigApplication, ConfigApplication['receipt']>();

  observeApplications() {
    for (const [application, receipt] of this.waiting) {
      if (application.receipt === receipt && application.verification === 'unknown') continue;
      this.presentApplication(application);
    }
  }

  private presentApplication(application: ConfigApplication) {
    this.waiting.delete(application);
    const { receipt, result, verification } = application;
    const independent = !!receipt.decodeError || receipt.state === 'not-sent' || verification === 'unknown'
      || verification === 'observed' || verification === 'different'
      || result?.apply_status === 'partial' || result?.apply_status === 'unknown' || result?.apply_status === 'applied';
    const redundant = independent ? undefined : () => {
      const { result, receipt } = application;
      const step = result?.results.find(item => item.outcome !== 'success' && item.outcome !== 'not_attempted');
      const aggregate = receipt.presentation_disposition ?? result?.presentation_disposition;
      return runnerOwnsPresentation(aggregate) || aggregate == null && !receipt.diagnostics?.length
        && !result?.plan && (receipt.code || result?.code) === step?.code
        && runnerOwnsPresentation(step?.presentation_disposition);
    };
    if (verification === 'unknown' && !result) {
      this.waiting.set(application, receipt);
      this.feedback.report(this.applicationDiagnostic(application), 'warning', application,
        () => application.settingsVerifiedRevision === this.control.config.providerRevision);
      return;
    }
    const tone = verification === 'different' || receipt.state === 'not-sent'
      || verification === 'unavailable' && receipt.state === 'failure' ? 'error'
      : result?.apply_status === 'cancelled' ? 'result'
      : independent ? 'warning' : 'error';
    this.feedback.report(this.applicationDiagnostic(application), tone, application, redundant);
    if (result && result.results.length > 1 && result.apply_status !== 'applied') {
      for (const step of result.results) {
        if (!isDirector(step.setting) || step.outcome !== 'success' && step.outcome !== 'not_attempted') continue;
        const setting = msg(step.setting === 'automatic_art_director' ? 'quick.artDirector' : 'quick.languageDirector');
        const status = msg(step.outcome === 'success' ? 'quick.directorApplied' : 'quick.directorSkipped');
        this.feedback.report(msg('quick.directorResult', { setting, status }), 'result', step,
          () => runnerOwnsPresentation(step.presentation_disposition));
      }
    }
    for (const step of result?.results ?? []) {
      if (step.outcome === 'success' || step.outcome === 'not_attempted') continue;
      const aggregate = runnerOwnsPresentation(receipt.presentation_disposition ?? result?.presentation_disposition)
        ? '' : featureDetail(receipt) || result?.code;
      const causes = [...new Set([step.code, ...step.codes ?? [], ...step.diagnostics ?? []])]
        .filter(code => code && !aggregate?.split('\n').includes(code));
      if (causes.length || result?.apply_status === 'partial' || !aggregate && !step.code && !step.codes?.length && !step.diagnostics?.length)
        this.feedback.report(msg('quick.outcome', {
          status: msg(applyOutcomes[step.outcome]), code: [...causes, receipt.operation, step.setting].join('\n'),
        }), step.outcome === 'unknown' ? 'warning' : step.outcome === 'cancelled' ? 'result' : 'error',
        step, () => runnerOwnsPresentation(step.presentation_disposition));
    }
  }

  async selectProvider(agentId: string) {
    this.restoration.finish();
    if (this.confirmation.pendingConfigInteraction !== undefined) {
      this.feedback.changed();
      return;
    }
    const action = this.control.config.providerAction;
    await this.control.config.serializeSelection(async () => {
      if (action === this.control.config.providerAction) return this.provider.change(agentId, true);
      this.rejectBeforeDispatch(msg('config.stalePlan'));
    },
      () => { this.rejectBeforeDispatch(this.feedback.unavailableReason || msg('config.identityChanged')); return undefined; });
  }

  selectAssignedProvider(agentId: string, token: symbol) {
    this.restoration.finish();
    return this.provider.change(agentId, true, token);
  }
}
