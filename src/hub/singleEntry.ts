import { EntryRecovery, stageLabels, type FailureStage } from './entryRecovery';
import { PendingInputs } from './pendingInputs';
import { reserveVisibleEntry } from './RunnerAllocation';
import { checkpoint, retained } from './hubAttachment';
import { msg, errorText, HubError, type HubText } from './i18n';
import { projectSingleEntryDefaults } from './preferences';
import type { RunnerSession } from './RunnerSession';
import type { RunnerObservation } from './runnerControl';
import { commandNamed } from './RunnerCommands';
import { submissionIntent } from './instructionInput';
import { instructionRoute, submissionDestination, verifyRoute } from './instructionRoute';
import { awaitingAdmission, deliveryReady, SubmissionQueue, submitInstruction, takeSubmissionDraft, withPreparedReferences,
  submissionOutcome, type SubmissionReceipt } from './runnerSubmission';
import { copy, isSessionProvider, same, sameInstallation, type ConfigAccount, type SessionProvider } from './runnerConfigContract';
import { modelCapabilities, type EntryCatalog } from './RunnerOptionCatalogs';
import type { QuickChange } from './QuickSettings';
import { configuredTarget, entryMode, entrySettings, providerFor, settingChanges } from './runnerConfigDefaults';
import { confirmedSettings } from './RunnerConfigService';
import { modeAssignmentMessages } from './RunnerQuickConfig';
import { RunnerReferenceSelection } from './referenceSelection';
import { InstructionHistory } from './instructionHistory';
import { runModes, supportsRunMode } from './runnerWork';
import { selectedArt } from './runnerRunContract';
import type { RunMode } from './RunnerNavigation';
import type { WorkCompletionUrl } from './workCompletionUrl';

type Target = RunnerObservation['target'];
type Model = Pick<RunnerObservation['selection'], 'model' | 'reasoning_effort' | 'service_tier' | 'agent_id'>;
export type ProviderPreferences = Partial<Record<SessionProvider, { accountIdentity?: ConfigAccount | null; model?: Model | null }>>;
export type EntryDefaults = { target?: Target; model?: Model; accountIdentity?: ConfigAccount;
  provider?: SessionProvider; providerPreferences?: ProviderPreferences;
  runMode?: string; root?: string; allocationPolicy?: 'always-new' | 'reuse-idle' | 'reuse-same-mode'; initialized?: true };
export type EntryExecution = { account?: ConfigAccount; model?: string; reasoning?: string;
  modelProvider?: SessionProvider; tier?: string; root?: string; target?: string | null };
export type SingleEntryDefaults = Pick<EntryDefaults, 'allocationPolicy' | 'runMode' | 'provider'> & { roleId?: string; execution?: EntryExecution };

const emptyCatalog: EntryCatalog = { providers: [], accounts: [], models: [], modes: [], targets: [] };

type EntrySubmission = ReturnType<typeof submissionIntent> & {
  stage?: FailureStage;
  input?: ReturnType<PendingInputs['begin']>;
  roleId?: string;
  retainedRun?: string;
  defaults: SingleEntryDefaults;
  selection?: RunnerReferenceSelection; revision: number; token: symbol;
  completionUrl?: WorkCompletionUrl;
};
type EntryReceipt = { submission: EntrySubmission; session: RunnerSession };
export type EntryCompletionUrlSettings = {
  enabled: () => boolean;
  initial?: WorkCompletionUrl;
  save: (value: WorkCompletionUrl) => void;
};


// Lifecycle callers require their existing release checks.
export function idleReason(session: RunnerSession) {
  const control = session.control, snapshot = control.snapshot, observation = snapshot.observation;
  if (control.brief.blocked || control.brief.busy) return msg('runtime.entry.controlUnsettled');
  if (!control.observationFresh || !observation) return msg('runtime.entry.freshUnavailable');
  if (session.references.prepared) return msg('runtime.entry.referencesPrepared');
  if (observation.attention.account_setup_required || observation.attention.awaiting_user_command_reason)
    return msg('runtime.entry.attentionUnsettled');
  if (control.commands.sending || control.commands.unresolved || snapshot.results.some(result =>
    ['sending', 'queued', 'pending-interaction', 'outcome-unknown'].includes(result.state)))
    return msg('runtime.entry.controlUnsettled');
  const released = commandNamed(snapshot, '/target')?.enabled && commandNamed(snapshot, '/files')?.enabled;
  if (!released)
    return msg('runtime.entry.releaseUnconfirmed');
  return '';
}

export class SingleEntry {
  draft = '';
  readonly instructionHistory = new InstructionHistory();
  composerCompact = false;
  readonly attachments: RunnerReferenceSelection;
  defaults: SingleEntryDefaults;
  get catalog() { return this.readCatalog(providerFor(this.defaults)); }
  prepareRoles() { this.readCatalog(providerFor(this.defaults), true); }
  get role() {
    return this.defaults.runMode === 'subagent-run'
      ? this.catalog.roles?.find(row => row.id === this.defaults.roleId) : undefined;
  }
  selectRole(roleId: string) {
    this.saveSelection({ ...this.defaults, runMode: 'subagent-run', roleId });
  }
  detail: HubText = '';
  runnerId?: string;
  private readonly submissions = new SubmissionQueue();
  private reported?: string | symbol;
  private draftRevision = 0;
  private completionUrl?: WorkCompletionUrl;
  get workCompletionUrl() { return this.completionUrl; }
  setWorkCompletionUrl(value: WorkCompletionUrl) {
    this.completionUrl = value;
    this.completionUrlSettings?.save(value);
    this.changed();
  }
  private readonly receipts = new Map<SubmissionReceipt, EntryReceipt>();

  showStartupFailure(detail: string) {
    this.detail = detail;
    this.changed();
  }

  activity(session?: RunnerSession): HubText | undefined {
    for (const [receipt, item] of this.receipts) {
      if (session ? item.session !== session : item.submission.input?.ticket !== this.reported) continue;
      if (awaitingAdmission(receipt)) return msg('runtime.session.deliveryPending');
    }
    const { detail } = this;
    if (session) {
      if (session.view.id === this.runnerId && session.assignmentReserved && typeof detail === 'object'
        && (detail.key === 'runtime.entry.checking' || detail.key === 'runtime.session.deliveryPending')) return detail;
      return;
    }
    if (typeof detail === 'object' && (detail.key === 'brief.pending' || detail.key === 'brief.requested'
      || detail.key === 'brief.runConfirmed' || detail.key === 'interaction.runDelivered'
      || detail.key === 'work.started' || detail.key === 'work.liveStarted'
      || detail.key === 'work.accepted' || detail.key === 'work.inputDelivered'
      || detail.key === 'work.retained' && detail.values?.state !== 'unknown')) return;
    return detail;
  }

  constructor(private readonly list: () => readonly RunnerSession[],
    private readonly create: (location: string, token: symbol, provider?: string, mode?: RunMode, executionMode?: string, command?: boolean,
      compatible?: (session: RunnerSession) => boolean) => {
      session: RunnerSession; launched: Promise<void>; settlePlacement?: (verifiedMode?: string) => void;
    },
    private readonly changed: (durable?: boolean) => void, defaults: SingleEntryDefaults = {},
    private readonly saveDefaults: (value: SingleEntryDefaults) => void = () => {},
    private readonly readCatalog: (provider?: string, prepare?: boolean) => EntryCatalog = () => emptyCatalog,
    private readonly affiliation: (id: string) => string | undefined = () => undefined,
    private readonly completionUrlSettings?: EntryCompletionUrlSettings) {
    this.defaults = projectSingleEntryDefaults(defaults) ?? {};
    if (this.defaults.runMode === 'language-run' || this.defaults.runMode === 'design-run' || this.defaults.runMode === 'art-run')
      this.defaults = { ...this.defaults, runMode: undefined };
    this.attachments = new RunnerReferenceSelection(undefined, changed, detail => { this.detail = detail; changed(); });
    this.completionUrl = completionUrlSettings?.initial;
  }

  private async allocate(submission: EntrySubmission, location?: string) {
    const { defaults, command, token } = submission;
    const provider = command ? undefined : providerFor(defaults);
    const mode = command ? undefined : entryMode(defaults, submission.run);
    const policy = defaults.allocationPolicy ?? 'always-new';
    const compatible = submission.roleId ? (session: RunnerSession) => this.compatibleRole(submission, session) : undefined;
    const { session, blocked } = policy === 'always-new' ? {} : await reserveVisibleEntry(this.list(), {
      defaults, command, token, provider, mode, location, compatible, brief: submission.run, roleId: submission.roleId,
    }, this.affiliation);
    if (session) {
      if (submission.roleId) submission.retainedRun = session.roles.live?.subagent_run_id ?? '';
      return { session, reused: true, connection: session.control.authenticatedConnection };
    }
    if (!location) throw new HubError(blocked || msg('runtime.entry.noEligible'));
    const placement = runModes.find(candidate => candidate === mode);
    const allocated = this.create(location, token, provider, placement, mode, command, compatible);
    return { ...allocated, reused: false, connection: allocated.session.control.authenticatedConnection };
  }
  private compatibleRole(submission: EntrySubmission, session: RunnerSession) {
    const live = session.roles.live;
    if (!live?.role_id) return !live?.selection && !live?.subagent_run_id && !live?.invocation_id
      && !submission.retainedRun && (entrySettings(submission.defaults, submission.run).execution.target !== null
        || session.control.config.settings?.target === '');
    if (live.role_id !== submission.roleId || !live.input_ready || live.active
      || submission.retainedRun !== undefined && submission.retainedRun !== live.subagent_run_id) return false;
    try { this.assertSettings(submission, session); }
    catch { return false; }
    return true;
  }

  get allocationPolicy() { return this.defaults.allocationPolicy ?? 'always-new'; }

  setAllocationPolicy(value: SingleEntryDefaults['allocationPolicy']) {
    this.saveSelection({ ...this.defaults, allocationPolicy: value });
  }

  private clearSubmittedDraft(text: string) {
    this.instructionHistory.recordSubmission(text);
    this.composerCompact = true;
    this.draft = '';
    this.draftRevision++;
  }
  setDraft(value: string) {
    this.composerCompact = false;
    if (value !== this.draft) this.draftRevision++;
    this.draft = value;
    this.changed();
  }
  selectQuickSetting(change: QuickChange) {
    let { provider, runMode } = this.defaults;
    const execution = { ...this.defaults.execution };
    if ('provider' in change) {
      provider = isSessionProvider(change.provider) ? change.provider : undefined;
      if (provider && execution.account?.agent_id !== provider) execution.account = undefined;
    } else {
      const { desired, modelProvider } = change;
      if (desired.run_mode != null && !supportsRunMode(desired.run_mode)) return;
      if ('account' in desired) execution.account = desired.account ?? undefined;
      if ('run_mode' in desired) runMode = desired.run_mode ?? undefined;
      if ('root' in desired) execution.root = desired.root ?? undefined;
      if ('target' in desired) execution.target = runMode === 'subagent-run' ? desired.target : desired.target ?? undefined;
      if ('service_tier' in desired) execution.tier = desired.service_tier ?? undefined;
      if (desired.model && 'id' in desired.model) {
        execution.model = desired.model.id ?? undefined;
        execution.modelProvider = isSessionProvider(modelProvider) ? modelProvider : undefined;
      }
      if (desired.model && 'reasoning_effort' in desired.model) execution.reasoning = desired.model.reasoning_effort ?? undefined;
    }
    const selectedProvider = provider ?? execution.account?.agent_id;
    const accountModels = execution.account && !same(execution.account, this.defaults.execution?.account)
      ? this.catalog.models.filter(choice => same(choice.account, execution.account)) : [];
    if (execution.model && (selectedProvider && selectedProvider !== execution.modelProvider
      || accountModels.length && !modelCapabilities(accountModels, execution.model).length)) {
      execution.model = undefined;
      execution.modelProvider = undefined;
    }
    this.saveSelection({ ...this.defaults, provider, runMode, execution });
  }

  private saveSelection(next: SingleEntryDefaults) {
    const defaults = projectSingleEntryDefaults(next);
    if (!defaults || same(defaults, this.defaults)) return;
    this.defaults = defaults;
    this.saveDefaults(copy(defaults));
    this.changed();
  }

  readonly recovery = new EntryRecovery();
  recover(ticket: string) {
    if (this.instructionHistory.composing) return;
    const draft = this.recovery.open(ticket, this.draft, this.attachments, this.completionUrl);
    if (!draft) return;
    this.instructionHistory.record(this.draft, draft.text);
    if (ticket === this.reported) this.detail = '';
    this.completionUrl = draft.completionUrl;
    this.completionUrlSettings?.save(draft.completionUrl);
    this.setDraft(draft.text);
  }
  discard(ticket: string) {
    this.recovery.discard(ticket);
    if (ticket === this.reported) this.detail = '';
    this.changed();
  }
  private readonly inputs = new PendingInputs();
  private edits() {
    return { inputs: this.inputs.checkpoint(), draft: this.draft, references: this.attachments.checkpoint(),
      recovery: this.recovery.checkpoint() };
  }
  checkpoint() { return checkpoint('entry', this.edits()); }
  restoreEdits() {
    const saved = retained<ReturnType<SingleEntry['edits']>>('entry');
    if (!saved) return;
    this.inputs.hydrate(saved.inputs);
    this.recovery.hydrate(saved.recovery);
    this.draft = saved.draft;
    this.attachments.restore(saved.references);
  }

  async handoff(location: string | undefined, focus: (id: string) => void) {
    if (!this.role?.handoff || this.role.enabled === false) return;
    const defaults = copy(this.defaults);
    const submission: EntrySubmission = {
      ...submissionIntent('', false), defaults, roleId: defaults.roleId,
      revision: this.draftRevision, token: Symbol('Single Entry handoff'),
    };
    await this.deliver(submission, location, focus);
  }

  async submit(location?: string, focus: (id: string) => void = () => {}, brief = false) {
    const intent = submissionIntent(this.draft, brief);
    if (intent.kind === 'empty') return;
    const { text, command } = intent;
    const defaults = copy(this.defaults);
    if (!command && !brief && defaults.runMode != null && !supportsRunMode(defaults.runMode)) {
      this.detail = msg('quick.unsupportedMode'); this.changed(); return;
    }
    const roleId = !command && !brief && defaults.runMode === 'subagent-run' ? defaults.roleId : undefined;
    if (roleId && (!this.role || this.role.enabled === false || !(this.role.dialogue || this.role.specialist))) {
      this.detail = msg('assignment.unavailable'); this.changed(); return;
    }
    let selection: RunnerReferenceSelection | undefined;
    try {
      selection = takeSubmissionDraft(command, this.attachments);
    } catch (reason) {
      this.detail = errorText(reason); this.changed(); return;
    }
    this.clearSubmittedDraft(text);
    const completionUrl: WorkCompletionUrl | undefined = this.completionUrlSettings?.enabled()
      ? { ...(this.completionUrl ?? { url: '', trigger: 'none' }) } : undefined;
    if (completionUrl?.url) {
      this.completionUrl = { ...completionUrl, url: '' };
      this.completionUrlSettings?.save(this.completionUrl);
    }
    const submission: EntrySubmission = {
      input: this.inputs.begin(text, selection),
      ...intent, defaults, roleId, selection, completionUrl,
      revision: this.draftRevision, token: Symbol('Single Entry submission'),
    };
    if (!command) this.recovery.capture(submission.input!, brief, completionUrl);
    const pending = this.deliver(submission, location, focus);
    this.changed();
    await pending;
    this.changed();
  }

  private async deliver(submission: EntrySubmission, location: string | undefined, focus: (id: string) => void) {
    submission.stage = 'allocation';
    const allocation = this.allocate(submission, location).then(assigned => {
      submission.stage = 'startup';
      if (submission.input) submission.input.tab = assigned.session.view.id;
      if ('launched' in assigned) void assigned.launched.catch(() => {});
      return assigned;
    });
    // Allocation starts immediately. Observe failures even while an earlier dispatch holds the FIFO.
    void allocation.catch(() => {});
    return this.submissions.enqueue(() => this.deliverAssigned(submission, allocation, focus));
  }

  private async deliverAssigned(submission: EntrySubmission,
    allocation: ReturnType<SingleEntry['allocate']>, focus: (id: string) => void) {
    const { token } = submission;
    let session: RunnerSession | undefined;
    let settlePlacement: ((verifiedMode?: string) => void) | undefined;
    let verifiedMode: string | undefined;
    this.reported = submission.input?.ticket ?? token;
    this.runnerId = undefined;
    this.detail = msg('runtime.entry.checking'); this.changed();
    try {
      const assigned = await allocation;
      session = assigned.session;
      if ('settlePlacement' in assigned) settlePlacement = assigned.settlePlacement;
      this.runnerId = session.view.id;
      if (this.draftRevision === submission.revision) focus(this.runnerId);
      if ('launched' in assigned) await assigned.launched;
      if (session.view.status !== 'running') throw new HubError(session.view.detail || msg('runtime.entry.launchFailed'));
      const control = session.control;
      const destination = session;
      await deliveryReady(control, !submission.command, () =>
        destination.ownsAssignment(token) ? 'available' : 'unavailable');
      const connection = control.authenticatedConnection;
      if (assigned.connection && !same(assigned.connection, connection))
        throw new HubError(msg('runtime.session.ownershipChanged'));
      verifiedMode = control.snapshot.observation?.run_mode;
      submission.stage = 'configuration';
      if (!submission.command) {
        try { await this.configureAssignment(submission, session); }
        finally {
          if (control.observationFresh) verifiedMode = control.snapshot.observation?.run_mode;
        }
      }
      if (submission.roleId) {
        const current = () => session!.ownsAssignment(token) && !!connection
          && same(connection, control.authenticatedConnection);
        const assignment = { token, current };
        if (!current() || !await session.roles.applyAssigned(submission.roleId, assignment)
          || !current()) throw new HubError(msg('runtime.entry.selectionMismatch'));
        submission.retainedRun ??= session.roles.live?.subagent_run_id;
        this.verifyRole(submission, session);
        if (!submission.input) {
          if (!await session.roles.handoff({ token, current: () => {
            if (!current()) return false;
            this.verifyRole(submission, session!);
            return true;
          } })) throw new HubError(msg('quick.reviewAgain'));
          this.detail = '';
          session.release(token);
          return;
        }
      }
      if (!submission.command && (verifiedMode === 'design-run' && !control.snapshot.observation?.design_run?.domain
        || verifiedMode === 'art-run' && !selectedArt(control.snapshot.observation)?.operation)) {
        if (!session.ownsAssignment(token) || !connection || !same(connection, control.authenticatedConnection)
          || session.view.draft || session.references.prepared || session.foregroundInteraction)
          throw new HubError(msg('runtime.entry.inputUnsettled'));
        session.references.takeFrom(submission.selection!);
        session.setDraft(submission.text);
        if (submission.completionUrl) session.setWorkCompletionUrl(submission.completionUrl);
        this.inputs.finish(submission.input!);
        submission.selection!.dispose();
        session.release(token);
        this.detail = msg(verifiedMode === 'art-run' ? 'quick.artDraft' : 'quick.designDraft');
        session.showDiagnostic(this.detail);
        return;
      }
      submission.stage = 'routing';
      submission.input!.connection = connection;
      const receipt = await this.dispatch(submission, session, assigned.reused);
      this.receipts.set(receipt, { submission, session });
      this.observe(candidate => candidate === session);
    } catch (reason) {
      this.settle(submission, session, false, submission.stage ?? 'delivery');
      const stage = submission.stage ?? 'delivery';
      const detail = submission.selection ? msg('recovery.failure', {
        stage: msg(stageLabels[stage]), reason: errorText(reason),
      }) : errorText(reason);
      this.detail = msg('runtime.entry.unsent', { reason: detail });
      session?.showDiagnostic(msg('lifecycle.submissionBlocked', { reason: detail }));
    } finally {
      settlePlacement?.(verifiedMode);
      this.changed(true);
    }
  }

  private async configureAssignment(submission: EntrySubmission, session: RunnerSession) {
    const { defaults, token, run: brief } = submission;
    const { control, quick } = session, { config } = control;
    const provider = providerFor(defaults);
    const mismatch = () => new HubError(msg('runtime.entry.selectionMismatch'));
    const live = submission.roleId ? session.roles.live : undefined;
    if (submission.retainedRun || live?.selection || live?.subagent_run_id || live?.invocation_id) {
      if (!session.ownsAssignment(token) || !this.compatibleRole(submission, session)) throw mismatch();
      return;
    }
    const connection = control.authenticatedConnection;
    if (!connection || !session.ownsAssignment(token)) throw mismatch();
    if (provider && control.snapshot.observation?.selection.agent_id !== provider
      && !await quick.selectAssignedProvider(provider, token)) throw new HubError(quick.detail || msg('config.notSent'));
    const revision = config.providerRevision;
    const owned = () => session.ownsAssignment(token) && same(connection, control.authenticatedConnection)
      && revision === config.providerRevision && (!provider || provider === config.observedAgentId)
      && !session.foregroundInteraction && !config.uncertain && !config.reservationPending;
    if (!owned() || submission.roleId && !this.compatibleRole(submission, session)) throw mismatch();
    const initial = config.settings;
    const { desired, execution, selected } = entrySettings(defaults, brief, initial?.run_mode);
    if (!selected) return;
    if (desired.model?.id === 'Latest' && !desired.model.restore && !config.capability?.latest_model_selection)
      throw new HubError(msg('config.unsupported'));
    const reconcile = async (replan: boolean): Promise<void> => {
      const current = config.settings;
      const changes = settingChanges(desired, current ?? {});
      if (changes.root && current?.root && sameInstallation(changes.root, current.root)) delete changes.root;
      if (!Object.keys(changes).length) return;
      if (changes.account) {
        if (desired.model) changes.model = desired.model;
        if (desired.service_tier) changes.service_tier = desired.service_tier;
      }
      const result = await quick.change(changes, execution.modelProvider, token);
      const application = result?.application;
      const reply = application?.result;
      if (replan && application?.receipt.state === 'rejected' && application.receipt.phase === 'completed'
        && !application.receipt.decodeError
        && reply?.apply_status === 'rejected' && !reply.results.length && !reply.outcome_unknown
        && (reply.code === 'CONFIG_REVISION_STALE' || reply.code === 'CONFIG_PLAN_MISMATCH')) {
        if (!owned()) throw mismatch();
        await control.fresh();
        if (!owned() || !control.observationFresh
          || control.freshWork.state !== 'available' && control.snapshot.observation?.execution.work_disposition !== 'configuration')
          throw mismatch();
        if (!same(initial, config.settings)) return;
        return reconcile(false);
      }
      if (result?.failure || !result?.application || result.application.verification !== 'verified'
        || result.application.result?.apply_status !== 'applied') throw new HubError(quick.detail
        || (result?.failure ? msg(modeAssignmentMessages[result.failure.status]) : msg('config.receiptUnknown')));
      const committedRoot = confirmedSettings(result.application).root;
      if (changes.root && (!committedRoot || !sameInstallation(changes.root, committedRoot))) throw mismatch();
      if (!owned()) throw mismatch();
      await control.fresh();
    };
    await reconcile(true);
    if (!owned()) throw mismatch();
    this.assertSettings(submission, session);
  }

  private matchesPinned(execution: EntryExecution, session: RunnerSession) {
    const { account, reasoning, tier, target, model, modelProvider } = execution;
    if (!account && !model && !reasoning && !tier && target === undefined) return true;
    const pinned = session.roles.live?.selection;
    const { config } = session.control;
    const agent = config.observedAgentId;
    if (!pinned || pinned.source !== 'pinned'
      || account && (account.agent_id !== agent || account.profile_name !== pinned.profile)
      || reasoning && reasoning !== pinned.reasoning_effort
      || tier && tier !== pinned.service_tier) return false;
    if (target !== undefined) {
      const actual = pinned.target === null ? null : configuredTarget({ ...pinned.target, binding_state: 'bound' });
      if (target !== actual) return false;
    }
    if (!model) return true;
    if (modelProvider && modelProvider !== agent) return false;
    if (model !== 'Latest') return model === pinned.model;
    if (!agent || !config.capability?.latest_model_selection) return false;
    const catalog = config.optionsFor({ agent_id: agent, profile_name: pinned.profile });
    const latest = catalog?.options.models.find(row => row.id === 'Latest' && row.agent_id === agent);
    return !!latest?.effective_id && latest.effective_id === pinned.model;
  }

  private assertSettings({ defaults, run: brief, roleId }: EntrySubmission, session: RunnerSession) {
    const { config, snapshot } = session.control;
    const settings = config.settings;
    const { mode, provider, execution, selected } = entrySettings(defaults, brief, settings?.run_mode);
    if (!selected) return;
    const { account, model, reasoning, tier, target, root } = execution;
    const live = roleId ? session.roles.live : undefined;
    if (live?.selection || live?.subagent_run_id || live?.invocation_id) {
      if (config.uncertain || snapshot.observation?.run_mode !== mode
        || provider && snapshot.observation?.selection.agent_id !== provider
        || !this.matchesPinned(execution, session))
        throw new HubError(msg('runtime.entry.selectionMismatch'));
      return;
    }
    if (config.uncertain || config.reservationPending || !settings
      || provider && (snapshot.observation?.selection.agent_id !== provider
        || config.reservedProvider && config.reservedProvider !== provider)
      || account && (!same(settings.account, account)
        || config.reservedAccount && !same(config.reservedAccount, account))
      || model && model !== settings.model?.id
      || reasoning && reasoning !== settings.model?.reasoning_effort
      || tier && tier !== settings.service_tier
      || mode && mode !== settings.run_mode
      || target !== undefined && (target ?? '') !== settings.target
      || root && (!settings.root || !sameInstallation(settings.root, root)))
      throw new HubError(msg('runtime.entry.selectionMismatch'));
  }

  private verifyRole(submission: EntrySubmission, session: RunnerSession) {
    this.assertSettings(submission, session);
    if (!submission.roleId) return;
    const { roles, control } = session;
    const live = roles.live;
    if (!control.observationFresh || roles.pending || live?.role_id !== submission.roleId
      || !live.input_ready || live.active || !roles.committed?.enabled
      || submission.retainedRun !== live.subagent_run_id
      || (submission.input ? roles.inputBlocked : !roles.committed.handoff))
      throw new HubError(msg('runtime.entry.selectionMismatch'));
  }

  private async dispatch(submission: EntrySubmission, session: RunnerSession, reused: boolean) {
    const { text, command, run: brief, token, selection, completionUrl } = submission;
    const { control } = session;
    const input = submission.input!;
    const { connection } = input;
    const workCommand = command && submission.workCommand;
    const observation = control.snapshot.observation;
    if (command && submission.name === '/run') input.designBinding = control.typedRun.currentDesignBinding;
    const commandTarget = workCommand && observation ? copy(submissionDestination(observation)) : undefined;
    const destination = command ? undefined : verifyRoute(instructionRoute(control));
    const providerRevision = control.config.providerRevision;
    if (!command || workCommand) {
      this.detail = msg('runtime.session.deliveryPending');
      this.changed();
    }
    await this.checkpoint();
    const ownsAssignment = () => !session.foregroundInteraction && session.ownsAssignment(token)
      && !!connection && same(connection, control.authenticatedConnection);
    if (!ownsAssignment()) throw new HubError(msg('runtime.entry.inputUnsettled'));
    if (command) {
      if (reused && workCommand) {
        await session.references.verifyAssignment();
        if (!ownsAssignment()) throw new HubError(msg('runtime.entry.inputUnsettled'));
      }
      const current = control.snapshot.observation;
      if (commandTarget && (!current || !same(commandTarget, submissionDestination(current))))
        throw new HubError(msg('runtime.entry.inputUnsettled'));
      if (completionUrl) session.setWorkCompletionUrl(completionUrl);
      session.quick.restoration.finish();
      session.presentation.pages.follow();
      return control.commands.submitCommand(text, input.ticket);
    }
    const attachments = selection!;
    attachments.bind(control.attachments);
    const verify = () => {
      verifyRoute(instructionRoute(control), destination);
      if (!session.ownsAssignment(token, attachments.preparationLease) || session.foregroundInteraction
        || !same(connection, control.authenticatedConnection)
        // Configuration guidance belongs to Runner. Never attach to a continuation or unverified workload.
        || session.actions.freshWork.state !== 'available' && control.snapshot.observation?.execution.work_disposition !== 'configuration'
        || control.config.providerRevision !== providerRevision)
        throw new HubError(msg('runtime.session.ownershipChanged'));
      this.verifyRole(submission, session);
    };
    control.assignmentLocked = false;
    submission.stage = 'attachments';
    return withPreparedReferences(attachments, 'assignment', verify, () => {
      submission.stage = brief ? 'staging' : 'delivery';
      session.presentation.pages.follow();
      if (completionUrl) session.setWorkCompletionUrl(completionUrl);
      return submitInstruction(control, text, brief, attachments, input.ticket);
    });
  }

  private settle(submission: EntrySubmission, session: RunnerSession | undefined, delivered: boolean,
    result: FailureStage | SubmissionReceipt) {
    if (!submission.input) { session?.release(submission.token); return; }
    this.inputs.finish(submission.input);
    const { selection, token } = submission;
    selection?.finishSubmission();
    if (!delivered && selection)
      this.recovery.failed(submission.input, selection, session?.references, session?.view.name, result,
        !submission.input.connection || same(submission.input.connection, session?.control.authenticatedConnection));
    selection?.dispose();
    session?.release(token);
  }

  observe(includesSession: (session: RunnerSession) => boolean = () => true) {
    if (this.inputs.uncertain) {
      const sessions = this.list();
      const { rejected, invocationFailures } = this.inputs.reconcile(id =>
        sessions.find(session => session.view.id === id)?.control);
      for (const input of rejected) {
        const session = sessions.find(candidate => candidate.view.id === input.tab);
        this.recovery.restored(input, session?.view.name);
      }
      for (const input of invocationFailures) {
        if (!input.brief) continue;
        const session = sessions.find(candidate => candidate.view.id === input.tab);
        this.recovery.restored(input, session?.view.name, true);
        session?.showDiagnostic(msg('brief.runRejected'));
      }
      for (const session of sessions) session.restoredAssignment = this.inputs.holds(session.view.id);
      if (!this.reported) this.detail = this.inputs.uncertain ? msg('lifecycle.submissionUnverified') : '';
    }
    for (const [receipt, item] of this.receipts) {
      const { submission, session } = item;
      if (!includesSession(session)) continue;
      const { state, detail } = submissionOutcome(session.control, receipt, session.view.name);
      if (this.reported === submission.input?.ticket) this.detail = detail;
      session.presentSubmission(receipt);
      if (state === 'pending' || state === 'unknown') continue;
      if (submission.input && session.control.typedRun.holdsDesign(submission.input.ticket)) continue;
      this.receipts.delete(receipt);
      this.settle(submission, session, state === 'delivered', receipt);
    }
  }
}
