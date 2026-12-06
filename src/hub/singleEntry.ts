import { msg, errorText, HubError, type HubText } from './i18n';
import { projectEntryDefaults } from './preferences';
import type { RunnerSession } from './RunnerSessions';
import { commandNamed, isRunnerCommand, type RunnerObservation } from './runnerControl';
import { FailedSubmissionDrafts, SubmissionQueue, submissionOutcome, type SubmissionReceipt } from './runnerSubmission';
import { copy, type ConfigAccount, type SessionProvider } from './runnerConfigContract';
import { RunnerReferenceSelection } from './referenceSelection';
import { InstructionHistory } from './instructionHistory';
import { runModes } from './runnerWork';
import type { RunMode } from './RunnerNavigation';
import type { WorkCompletionUrl } from './workCompletionUrl';

type Target = RunnerObservation['target'];
type Model = Pick<RunnerObservation['selection'], 'model' | 'reasoning_effort' | 'service_tier' | 'agent_id'>;
export type ProviderPreferences = Partial<Record<SessionProvider, { accountIdentity?: ConfigAccount | null; model?: Model | null }>>;
export type EntryDefaults = { target?: Target; model?: Model; accountIdentity?: ConfigAccount;
  provider?: SessionProvider; providerPreferences?: ProviderPreferences;
  runMode?: string; root?: string; allocationPolicy?: 'always-new' | 'reuse-idle' | 'reuse-same-mode'; initialized?: true };

type EntrySubmission = {
  text: string; defaults: EntryDefaults; brief: boolean; command: boolean;
  selection?: RunnerReferenceSelection; revision: number; token: symbol;
  completionUrl?: WorkCompletionUrl;
};
type EntryReceipt = { submission: EntrySubmission; session: RunnerSession };
export type EntryCompletionUrlSettings = {
  enabled: () => boolean;
  initial?: WorkCompletionUrl;
  save: (value: WorkCompletionUrl) => void;
};


// Runner's /target and /files projections establish a released, idle surface for reassignment.
export function idleReason(session: RunnerSession) {
  const control = session.control, snapshot = control.snapshot, observation = snapshot.observation;
  if (control.brief.blocked || control.brief.busy) return msg('runtime.entry.controlUnsettled');
  if (!control.observationFresh || !observation) return msg('runtime.entry.freshUnavailable');
  if (session.references.prepared) return msg('runtime.entry.referencesPrepared');
  if (observation.attention.account_setup_required || observation.attention.awaiting_user_command_reason)
    return msg('runtime.entry.attentionUnsettled');
  if (control.sending || control.commandUnresolved || snapshot.results.some(result =>
    ['sending', 'queued', 'pending-interaction', 'outcome-unknown'].includes(result.state)))
    return msg('runtime.entry.controlUnsettled');
  if (!commandNamed(snapshot, '/target')?.enabled || !commandNamed(snapshot, '/files')?.enabled)
    return msg('runtime.entry.releaseUnconfirmed');
  return '';
}

export class SingleEntry {
  draft = '';
  readonly instructionHistory = new InstructionHistory();
  composerCompact = false;
  readonly attachments: RunnerReferenceSelection;
  defaults: EntryDefaults;
  get providerOptions() { return this.optionsSource()?.control.config.providers?.providers; }
  detail: HubText = '';
  runnerId?: string;
  private readonly submissions = new SubmissionQueue();
  readonly failedDrafts = new FailedSubmissionDrafts();
  private reported?: symbol;
  private draftRevision = 0;
  private completionUrl?: WorkCompletionUrl;
  get workCompletionUrl() { return this.completionUrl; }
  setWorkCompletionUrl(value: WorkCompletionUrl) {
    this.completionUrl = value;
    this.completionUrlSettings?.save(value);
    this.changed();
  }
  private readonly receipts = new Map<SubmissionReceipt, EntryReceipt>();
  constructor(private readonly list: () => readonly RunnerSession[],
    private readonly create: (location: string, token: symbol, provider?: string, mode?: RunMode, executionMode?: string) => {
      session: RunnerSession; launched: Promise<void>; settlePlacement?: (verifiedMode?: string) => void;
    },
    private readonly changed: () => void, defaults: EntryDefaults = {},
    private readonly saveDefaults: (value: EntryDefaults) => void = () => {},
    private readonly optionsSource: () => RunnerSession | undefined = () => this.list()[0],
    private readonly affiliation: (id: string) => string | undefined = () => undefined,
    private readonly completionUrlSettings?: EntryCompletionUrlSettings) {
    const { allocationPolicy, runMode, provider } = defaults;
    this.defaults = { allocationPolicy, runMode, provider };
    this.attachments = new RunnerReferenceSelection(undefined, changed);
    this.completionUrl = completionUrlSettings?.initial;
  }

  private async allocate(submission: EntrySubmission, location?: string) {
    const { defaults, command, token } = submission;
    const provider = command ? undefined : defaults.provider;
    const mode = command ? undefined : submission.brief ? 'issue-run' : defaults.runMode;
    const policy = defaults.allocationPolicy ?? 'always-new';
    if (policy !== 'always-new') for (const candidate of this.list()) {
      if (!candidate.assignmentAvailable || policy === 'reuse-same-mode'
        && (!defaults.runMode || this.affiliation(candidate.view.id) !== defaults.runMode)) continue;
      try { await candidate.control.fresh(true); } catch { continue; }
      if (provider && candidate.control.config.observedAgentId !== provider
        || mode && candidate.control.snapshot.observation?.run_mode !== mode || idleReason(candidate)
        || !candidate.reserve(token)) continue;
      return { session: candidate, reused: true };
    }
    if (!location) throw new HubError(msg('runtime.entry.noEligible'));
    const placement = runModes.find(candidate => candidate === mode);
    return { ...this.create(location, token, provider, placement, mode), reused: false };
  }
  get allocationPolicy() { return this.defaults.allocationPolicy ?? 'always-new'; }

  private clearSubmittedDraft(text: string) {
    this.instructionHistory.finishComposition(text);
    this.instructionHistory.record(text, '');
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
  restoreFailedDraft() {
    if (this.draft) return;
    const text = this.failedDrafts.restore(this.attachments);
    if (text !== undefined) {
      this.instructionHistory.record('', text);
      this.setDraft(text);
    }
  }
  setDefault<K extends 'allocationPolicy' | 'runMode' | 'provider'>(key: K, value: EntryDefaults[K]) {
    const defaults = projectEntryDefaults({ ...this.defaults, [key]: value });
    if (!defaults) return;
    this.defaults = defaults;
    this.saveDefaults(copy(defaults));
    this.changed();
  }
  async submit(location?: string, focus: (id: string) => void = () => {}, brief = false) {
    const text = this.draft;
    if (!text.trim()) return;
    const defaults = copy(this.defaults), command = !brief && isRunnerCommand(text);
    let selection: RunnerReferenceSelection | undefined;
    try {
      if (!command) selection = this.attachments.takeDraft();
    } catch (reason) {
      this.clearSubmittedDraft(text);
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
      text, defaults, selection, brief, command, completionUrl,
      revision: this.draftRevision, token: Symbol('Single Entry submission'),
    };
    const pending = this.submissions.enqueue(() => this.deliver(submission, location, focus));
    this.changed();
    await pending;
    this.changed();
  }

  private async deliver(submission: EntrySubmission, location: string | undefined, focus: (id: string) => void) {
    const { token, selection } = submission;
    let session: RunnerSession | undefined;
    let settlePlacement: ((verifiedMode?: string) => void) | undefined;
    let verifiedMode: string | undefined;
    this.reported = token;
    this.detail = msg('runtime.entry.checking'); this.changed();
    try {
      const assigned = await this.allocate(submission, location);
      session = assigned.session;
      if ('settlePlacement' in assigned) settlePlacement = assigned.settlePlacement;
      this.runnerId = session.view.id;
      if (this.draftRevision === submission.revision) focus(this.runnerId);
      if ('launched' in assigned) await assigned.launched;
      if (session.view.status !== 'running') throw new HubError(session.view.detail || msg('runtime.entry.launchFailed'));
      const control = session.control;
      if (submission.command && !assigned.reused) {
        const ready = await control.when(() => control.tabClosing || control.connectionFailed
          || control.snapshot.state === 'connecting' && control.observationFailed ? false
          : control.snapshot.state === 'ready' ? true : undefined);
        if (!ready) throw new HubError(msg('runtime.control.unavailable'));
      } else await control.fresh(true);
      const reason = assigned.reused ? idleReason(session) : '';
      if (reason) throw new HubError(msg('runtime.entry.unsent', { reason }));
      const observation = control.snapshot.observation;
      verifiedMode = observation?.run_mode;
      const { defaults } = submission;
      if (!submission.command && (defaults.provider && observation?.selection.agent_id !== defaults.provider
        || defaults.runMode && observation?.run_mode !== defaults.runMode)) {
        this.failedDrafts.retain(submission.text);
        throw new HubError(msg('runtime.entry.selectionMismatch'));
      }
      const receipt = await this.dispatch(submission, session);
      this.receipts.set(receipt, { submission, session });
      this.detail = submissionOutcome(session.control, receipt, session.view.name).detail;
      this.observe();
      if (this.receipts.has(receipt) && !selection?.ownsPendingReferences) session.release(token);
    } catch (reason) {
      this.settle(submission, session, false);
      this.detail = errorText(reason);
    } finally {
      settlePlacement?.(verifiedMode);
      this.changed();
    }
  }

  private async dispatch(submission: EntrySubmission, session: RunnerSession) {
    const { text, command, brief, token, selection, completionUrl } = submission;
    const { control } = session;
    if (session.foregroundInteraction || !session.ownsAssignment(token))
      throw new HubError(msg('runtime.entry.inputUnsettled'));
    if (command) {
      await session.references.verifyAssignment();
      if (completionUrl) session.setWorkCompletionUrl(completionUrl);
      const { attempt, detail } = await session.deliver(token, text);
      if (!attempt) throw new HubError(detail);
      return attempt;
    }
    if (brief && control.snapshot.observation?.run_mode !== 'issue-run')
      throw new HubError(msg('brief.unavailable'));
    const attachments = selection!;
    attachments.bind(control);
    const providerRevision = control.config.providerRevision;
    const mode = control.snapshot.observation?.run_mode;
    const lease = await this.admitAttachments(attachments, session, token);
    if (control.config.providerRevision !== providerRevision || control.snapshot.observation?.run_mode !== mode)
      throw new HubError(msg('runtime.session.ownershipChanged'));
    if (completionUrl) session.setWorkCompletionUrl(completionUrl);
    const receipt = brief ? await control.brief.submit(text, lease) : await control.work.submit(text, lease);
    if (!attachments.ownsPendingReferences) attachments.finishSubmission(false);
    return receipt;
  }

  private async admitAttachments(selection: RunnerReferenceSelection, session: RunnerSession, token: symbol) {
    if (!session.ownsAssignment(token)) throw new HubError(msg('runtime.entry.inputUnsettled'));
    session.control.assignmentLocked = false;
    await selection.preflight(true);
    selection.assertReadyForDelivery();
    if (!session.ownsAssignment(token, selection.deliveryLease) || session.foregroundInteraction)
      throw new HubError(msg('runtime.entry.inputUnsettled'));
    return selection.deliveryLease;
  }

  private settle(submission: EntrySubmission, session: RunnerSession | undefined, delivered: boolean, restore = true) {
    const { selection, token } = submission;
    selection?.finishSubmission(delivered, true);
    if (delivered || restore && !selection?.hasDraft && !selection?.otherPending.length) selection?.dispose();
    else if (restore && selection && this.draftRevision === submission.revision
      && this.attachments.available && !this.attachments.hasDraft && selection.unbind()) {
      this.attachments.takeFrom(selection);
      selection.dispose();
    } else this.failedDrafts.retain(submission.text, selection, session?.references);
    session?.release(token);
  }

  observe() {
    for (const [receipt, item] of this.receipts) {
      const { submission, session } = item;
      const { state, detail } = submissionOutcome(session.control, receipt, session.view.name);
      if (this.reported === submission.token) this.detail = detail;
      if (state === 'pending' || state === 'unknown') continue;
      this.receipts.delete(receipt);
      this.settle(submission, session, state === 'delivered', !('brief' in receipt && receipt.staged));
    }
  }
}
