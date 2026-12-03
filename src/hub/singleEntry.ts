import { msg, errorText, HubError, type HubText } from './i18n';
import { HubSelections, type EntryCatalogAccess } from './HubSelections';
import type { RunnerSession } from './RunnerSessions';
import { commandNamed, isRunnerCommand, type RunnerObservation } from './runnerControl';
import { FailedSubmissionDrafts, SubmissionQueue, submissionOutcome, submitConfiguredWork, type SubmissionReceipt } from './runnerSubmission';
import { copy, type ConfigAccount, type SessionProvider } from './runnerConfigContract';
import { RunnerReferenceSelection } from './referenceSelection';
import { InstructionHistory } from './instructionHistory';
import { runModes } from './runnerWork';
import type { RunMode } from './RunnerNavigation';

type Target = RunnerObservation['target'];
type Model = Pick<RunnerObservation['selection'], 'model' | 'reasoning_effort' | 'service_tier' | 'agent_id'>;
export type ProviderPreferences = Partial<Record<SessionProvider, { accountIdentity?: ConfigAccount | null; model?: Model | null }>>;
export type EntryDefaults = { target?: Target; model?: Model; accountIdentity?: ConfigAccount;
  provider?: SessionProvider; providerPreferences?: ProviderPreferences;
  runMode?: string; root?: string; allocationPolicy?: 'always-new' | 'reuse-idle' | 'reuse-same-mode'; initialized?: true };

type EntrySubmission = {
  text: string; defaults: EntryDefaults; brief: boolean; command: boolean;
  selection?: RunnerReferenceSelection; revision: number; token: symbol;
};
type EntryReceipt = { submission: EntrySubmission; session: RunnerSession };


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
  readonly selections: HubSelections;
  readonly attachments: RunnerReferenceSelection;
  get defaults() { return this.selections.defaults; }
  get catalog() { return this.selections.catalog; }
  detail: HubText = '';
  runnerId?: string;
  private readonly submissions = new SubmissionQueue();
  readonly failedDrafts = new FailedSubmissionDrafts();
  private reported?: symbol;
  private draftRevision = 0;
  private readonly receipts = new Map<SubmissionReceipt, EntryReceipt>();
  constructor(private readonly list: () => readonly RunnerSession[],
    private readonly create: (location: string, token: symbol, provider?: string, mode?: RunMode) => {
      session: RunnerSession; launched: Promise<void>; settlePlacement?: (verifiedMode?: string) => void;
    },
    private readonly changed: () => void, defaults: EntryDefaults = {},
    saveDefaults: (value: EntryDefaults) => void = () => {},
    optionsSource: () => RunnerSession | undefined = () => this.list()[0],
    private readonly affiliation: (id: string) => string | undefined = () => undefined,
    catalogs?: EntryCatalogAccess) {
    this.selections = new HubSelections(() => optionsSource()?.control.config, changed, defaults, saveDefaults, () => true,
      service => {
        const control = optionsSource()?.control;
        return control?.config === service && control.observationFresh ? control.snapshot.observation : undefined;
      }, undefined, false, catalogs);
    this.attachments = new RunnerReferenceSelection(undefined, changed);
  }

  private async allocate(submission: EntrySubmission, location?: string) {
    const { defaults, command, token } = submission;
    const provider = command ? undefined : defaults.provider ?? defaults.accountIdentity?.agent_id;
    const policy = defaults.allocationPolicy ?? 'always-new';
    if (policy !== 'always-new') for (const candidate of this.list()) {
      if (!candidate.assignmentAvailable || policy === 'reuse-same-mode'
        && (!defaults.runMode || this.affiliation(candidate.view.id) !== defaults.runMode)) continue;
      try { await candidate.control.fresh(true); } catch { continue; }
      if (provider && candidate.control.config.observedAgentId !== provider || idleReason(candidate)
        || !candidate.reserve(token)) continue;
      return { session: candidate, provider, reused: true };
    }
    if (!location) throw new HubError(msg('runtime.entry.noEligible'));
    const mode = command ? undefined : runModes.find(mode => mode === defaults.runMode);
    return { ...this.create(location, token, provider, mode), provider, reused: false };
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
  setDefault<K extends keyof EntryDefaults>(key: K, value: EntryDefaults[K]) { this.selections.setDefault(key, value); }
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
    const submission = { text, defaults, selection, brief, command, revision: this.draftRevision, token: Symbol('Single Entry submission') };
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
      this.detail = msg('work.configuring', { name: session.view.name }); this.changed();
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
      const receipt = await this.dispatch(submission, session, assigned.provider, mode => { verifiedMode = mode; });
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

  private async dispatch(submission: EntrySubmission, session: RunnerSession, provider: string | undefined,
    onVerifiedMode: (mode: string) => void) {
    const { text, command, brief, defaults, token, selection } = submission;
    const { control } = session, { config } = control;
    if (session.foregroundInteraction || !session.ownsAssignment(token))
      throw new HubError(msg('runtime.entry.inputUnsettled'));
    if (command) {
      await session.references.verifyAssignment();
      const { attempt, detail } = await session.deliver(token, text);
      if (!attempt) throw new HubError(detail);
      return attempt;
    }
    if (provider && config.observedAgentId !== provider) {
      const result = await config.selectProvider(provider);
      if (!result?.confirmed) throw new HubError(result?.reason || config.error
        || msg('config.requestFailed', { code: result?.code ?? 'CONFIG_PROVIDER_REJECTED' }));
      const snapshot = await control.fresh(config.observedAgentId === provider);
      if (!session.ownsAssignment(token) || snapshot.observation?.selection.agent_id !== provider)
        throw new HubError(msg('config.identityChanged'));
    }
    const attachments = selection!;
    attachments.bind(control);
    const receipt = await submitConfiguredWork<SubmissionReceipt>(config, control.work, defaults, text,
      () => this.admitAttachments(attachments, session, token),
      brief ? lease => control.brief.submit(text, lease) : undefined,
      control.observationFresh ? control.snapshot.observation : undefined, onVerifiedMode);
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
