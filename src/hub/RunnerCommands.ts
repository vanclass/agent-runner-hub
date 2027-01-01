import { sessionInvoke as invoke } from './hubAttachment';
import { HubError, msg, type HubText } from './i18n';
import { same, transportDetail, type FeatureAdmission } from './runnerConfigContract';
import { deliveryDiagnostic, SubmissionQueue } from './runnerSubmission';
import { conceptId, conceptIdentity, matchesArt, isDesignMode, readyProduct, selectedArt, supportsRun } from './runnerRunContract';
import type { RunnerTypedRun } from './RunnerTypedRun';
import { controlTiming } from './runnerControlTransport';
import type { RunnerControl, ControlResult, ControlSnapshot, RunnerCommand } from './runnerControl';
import type { RunnerControlConnection } from './runnerControlTransport';
import { observedIssueOwnership } from './RunnerRestarts';

import { isWorkDeliveryCommand, runnerCommandName, runnerWhitespace, typedRunArguments } from './instructionInput';

export type CommandAttempt = { admission: FeatureAdmission; result?: ControlResult; workDelivery: boolean;
  designEpoch?: number; retired?: boolean; taskNumber?: string;
  issue?: IssueCommand;
  state: 'pending' | 'completed' | 'not-sent' | 'unknown' };

type IssueCommand = {
  text: string; name: string; ticket: string; connection: string; issueId?: string;
  revision?: number | null;
  acknowledgedAt?: number; observed?: boolean;
};

const issueWorkCommand = (name: string) => name === '/run' || name === '/interrupt' || name === '/resume' || name === '/report';
const guardedGroup = (text: string) => /^\/resume --work-group-id ([^\s'"\\]+) --if-target \S+$/.exec(text)?.[1];

export function flattenCommands(commands: RunnerCommand[]): RunnerCommand[] {
  return commands.flatMap(command => [command, ...flattenCommands(command.children)]);
}
export function commandNamed(snapshot: ControlSnapshot, text: string) {
  return flattenCommands(snapshot.observation?.commands ?? []).find(command => command.text === text && command.visible);
}

export async function confirmedCommand(control: Pick<RunnerControl, 'commands' | 'when' | 'fresh'>,
  command: string, available: () => boolean, current: () => boolean, observed: () => boolean,
  onDecision?: 'configuration-only' | ((waiting: () => boolean) => void)) {
  const attempt = await control.commands.command(command, available);
  const settled = () => !current() || attempt.state !== 'pending' || undefined;
  const choosing = () => (command === '/clear' || attempt.designEpoch !== undefined) && attempt.result?.state === 'pending-interaction';
  await control.when(() => settled() || choosing() || undefined, controlTiming.completionMs);
  // Runner suspends its command deadline while the user owns the picker.
  if (!settled() && choosing()) {
    if (onDecision === 'configuration-only') return false;
    onDecision?.(() => !settled() && choosing() && control.commands.designResult === attempt.result);
    await control.when(settled);
  }
  if (!current()) return false;
  const result = attempt.result;
  if (onDecision === 'configuration-only' && attempt.state === 'completed' && result?.command === command
    && (result.state === 'rejected' || result.ownerStatus === 'REJECTED' || result.ownerStatus === 'CANCELLED'))
    return false;
  if (attempt.state !== 'completed' || result?.command !== command || result.state !== 'accepted'
    || result.phase !== 'completed' || result.ownerStatus !== 'SUCCESS') {
    const detail = control.commands.diagnostic || (result?.code || result?.ownerStatus
      ? msg('config.requestFailed', { code: [result.code, result.ownerStatus].filter(Boolean).join(' · ') })
      : msg('config.receiptUnknown'));
    if (attempt.state === 'unknown') await control.fresh().catch(() => {});
    throw new HubError(detail);
  }
  await control.fresh(observed());
  return current();
}

type DesignRequest = { attempt?: CommandAttempt; resume?: boolean };

// A list belongs to the Product and picker stage, not the most recent command.
class SubjectDiscovery {
  request?: DesignRequest;
  publication?: string;
  private scope?: string;
  private selection?: string;
  private revision?: string;

  observe(snapshot: ControlSnapshot, session?: string) {
    const { observation: view, state, runnerSessionId, presentationGeneration, features } = snapshot;
    const art = selectedArt(view);
    const subject = view?.run_mode === 'design-run' ? view.design_run : art;
    const scope = state === 'ready' && session && runnerSessionId && features
      && presentationGeneration !== undefined && isDesignMode(view?.run_mode)
      ? JSON.stringify([session, runnerSessionId, presentationGeneration, features?.generation,
        view.selection.agent_id, view.run_mode, view.target, subject?.target, art?.stage,
        art?.domain, conceptIdentity(art)]) : undefined;
    const selection = JSON.stringify([subject?.domain, conceptIdentity(subject)]);
    const revision = JSON.stringify([subject?.registered, subject?.revision, art?.publication_revision]);
    if (!scope || scope !== this.scope || selection === this.selection && revision !== this.revision)
      this.request = undefined;
    this.scope = scope;
    this.selection = selection;
    this.revision = revision;
  }
}

export class RunnerCommands {
  previousDesign?: { productId: string; domain: string; concept: string; operation: string; source?: string | null };
  private dispatching = false;
  private designKey?: string;
  private designEpoch = 0;
  private designOperation?: string | null;
  private designRequest?: DesignRequest;
  private readonly discovery = new SubjectDiscovery();
  private resumeAttempt?: CommandAttempt;
  get resumeResult() {
    const result = this.resumeAttempt?.result;
    if (result && runnerCommandName(result.command) !== '/resume') return;
    if (result?.art && !matchesArt(result.art, selectedArt(this.connection.snapshot.observation))) return;
    return result;
  }
  private get publication() {
    const run = this.typedRun.designRun;
    if (run?.owner_status === 'SUCCESS' && !run.outcome_unknown)
      return run.publication_revision || run.art?.publication_revision || undefined;
  }
  get subjectList() {
    const revision = this.publication;
    if (revision && revision !== this.discovery.publication) return;
    const attempt = this.discovery.request?.attempt;
    const result = attempt?.result;
    const view = this.connection.snapshot.observation;
    if (attempt?.state === 'completed' && result?.command === '/subject --list'
      && result.state === 'accepted' && result.phase === 'completed' && result.ownerStatus === 'SUCCESS'
      && Array.isArray(result.subjects) && (view?.run_mode !== 'art-run'
        || result.stage === (selectedArt(view)?.stage ?? 'domain'))) return result;
  }
  get subjects() {
    const result = this.subjectList;
    if (result?.subjects) {
      const art = this.connection.snapshot.observation?.run_mode === 'art-run';
      return result.subjects.filter(row => {
        if (typeof row?.id !== 'string' || typeof row.registered !== 'boolean'
          || row.label != null && typeof row.label !== 'string') return false;
        if (!art) return !!row.id && !runnerWhitespace.test(row.id);
        if (!row.registered) return false;
        if (result.stage === 'operation') return row.id === 'inspect' || row.id === 'inspect-with-correction';
        const [domain, ...ids] = row.id.split(' ');
        return result.stage === 'domain' && conceptId(domain) && ids.every(conceptId)
          && new Set(ids).size === ids.length
          && !result.availability?.some(item => item?.id === domain || item?.id === row.id);
      });
    }
  }
  get designResult() { return this.designRequest?.attempt?.result; }
  get designCommandPending() {
    const request = this.designRequest;
    return !!request && (!request.attempt || request.attempt.state === 'pending');
  }
  get designBusy() {
    return this.designCommandPending || this.typedRun.designPending;
  }
  get sending() { return this.dispatching; }

  stopSending() { this.dispatching = false; }
  private readonly commandAdmissions = new SubmissionQueue();
  private commandAttempt?: CommandAttempt;
  private readonly commandAttempts = new Map<number | string, CommandAttempt>();
  private unidentifiedCommand = false;
  private unidentifiedWorkCommand = false;
  private workCommandsSending = 0;

  constructor(private readonly connection: Pick<RunnerControlConnection, 'snapshot' | 'sessionId' | 'availableSession'>,
    private readonly typedRun: RunnerTypedRun, private readonly changed: () => void,
    private readonly fresh: () => Promise<ControlSnapshot>, private readonly taskNumber: () => string | undefined) {}

  get diagnostic(): HubText | undefined {
    const command = this.commandAttempt;
    if (command?.retired || command?.issue && command.issue.connection !== this.issueConnection()) return;
    if (command?.admission.state === 'not-sent') return command.admission.detail;
    if (command?.state === 'unknown') return msg('runtime.session.deliveryFailure', {
      diagnostic: deliveryDiagnostic(command.result) || (command.admission.state === 'outcome-unknown' ? command.admission.detail : ''),
    });
    if (command?.result?.code === 'DISPATCH_FAILED') return msg('runtime.entry.commandFailed', { code: command.result.code });
  }

  get unresolved() {
    return this.unidentifiedCommand || this.commandAttempts.size > 0 || this.resumeAttempt?.state === 'unknown';
  }
  get designWorkPending() {
    return this.workCommandsSending > 0 || this.unidentifiedWorkCommand
      || [...this.commandAttempts.values()].some(item => item.workDelivery
        && (item.designEpoch === undefined || item.state !== 'unknown'))
      || this.connection.snapshot.results.some(item => isWorkDeliveryCommand(item.command)
        && ['sending', 'queued', 'pending-interaction'].includes(item.state));
  }
  get workUnresolved() {
    return this.workCommandsSending > 0 || this.unidentifiedWorkCommand || this.resumeAttempt?.state === 'unknown'
      || [...this.commandAttempts.values()].some(attempt => attempt.workDelivery)
      || this.connection.snapshot.results.some(result => isWorkDeliveryCommand(result.command)
        && (['sending', 'queued', 'pending-interaction'].includes(result.state)
          || result.state === 'outcome-unknown' && !((this.resumeResult?.publicationRevision || this.resumeResult?.art?.outcome)
            && result.id < this.resumeResult.id && runnerCommandName(result.command) === '/resume')));
  }
  blocks(tabCommand?: string) {
    if (isDesignMode(this.connection.snapshot.observation?.run_mode)
      && (tabCommand === '/resume' || tabCommand === '/subject' || tabCommand === '/settings' || tabCommand === '/clear'))
      return this.unidentifiedCommand || [...this.commandAttempts.values()].some(item =>
        item.designEpoch === undefined || item.state !== 'unknown');
    const retained = this.connection.snapshot.results.filter(result => result.ticket
      && !this.commandAttempts.has(result.ticket)
      && ['sending', 'queued', 'pending-interaction', 'outcome-unknown'].includes(result.state));
    if (tabCommand === undefined) return this.unresolved || retained.length > 0;
    return this.unidentifiedCommand || [...this.commandAttempts.values()].some(({ state, result, issue }) =>
      this.blocksCommand(tabCommand, state, result, issue?.name, issue?.acknowledgedAt !== undefined))
      || retained.some(result => this.blocksCommand(tabCommand, result.state === 'outcome-unknown' ? 'unknown' : 'pending',
        result, runnerCommandName(result.command)));
  }

  private blocksCommand(tabCommand: string, state: CommandAttempt['state'], result?: ControlResult,
    issueCommand?: string, issueAcknowledged = false) {
    const name = runnerCommandName(tabCommand);
    if (name === '/resume' && issueCommand === name && result &&
      (result.state === 'queued' || result.state === 'accepted')) {
      const next = guardedGroup(tabCommand), prior = guardedGroup(result.command);
      if (next && prior && next !== prior) return false;
    }
    if (issueCommand && issueWorkCommand(name)
      && (name === issueCommand || name === '/run' || issueCommand === '/run'
        || issueCommand === '/interrupt' && name === '/resume')) return true;
    if (!result || result.command === tabCommand) return true;
    // A queue acknowledgement can survive the native deadline.
    return !issueAcknowledged && !(state === 'pending' && result.state === 'queued'
      || state === 'unknown' && result.phase === 'queued' && result.code === 'CONTROL_COMPLETION_TIMEOUT');
  }

  tabCommand(text: string) {
    const { snapshot } = this.connection;
    const commands = flattenCommands(snapshot.observation?.commands ?? []);
    const expectedId = text === '/report' ? 'issue_run.report'
      : text === '/resume' || text === '/finalize' ? text.slice(1) : undefined;
    const exact = commands.find(command => command.text === text && (!expectedId || command.id === expectedId));
    if (exact || text !== '/auto-resume' && text !== '/auto-resume off') return exact?.visible ? exact : undefined;
    return commands
      .find(command => command.id === 'auto_resume' && command.visible);
  }

  private commandSession() {
    const id = this.connection.availableSession;
    if (!id) throw new HubError(msg('runtime.control.unavailable'));
    return id;
  }
  get productReady() {
    return !!readyProduct(this.connection.snapshot.observation);
  }
  get canRunTyped() {
    const { features, observation } = this.connection.snapshot;
    const cap = features?.run;
    if (observation?.scoped_direct) return false;
    if (observation?.run_mode === 'art-run') {
      const art = selectedArt(observation);
      if (!art?.operation || art.workload_id || this.typedRun.designRun?.art?.workload_id) return false;
    }
    return observation?.run_mode !== 'subagent-run' && supportsRun(cap) && (!isDesignMode(observation?.run_mode)
      || !!cap?.run_modes?.includes(observation.run_mode) && supportsRun(cap, 'run.status')
        && !this.designCommandPending && !this.typedRun.designBlocked && !this.workUnresolved);
  }
  artCommandError(text: string) {
    const { observation } = this.connection.snapshot;
    if (observation?.run_mode !== 'art-run') return;
    const name = runnerCommandName(text);
    if (name === '/resume' && text.trim() !== '/resume'
      && (this.typedRun.designBlocked || this.workUnresolved || this.designWorkPending)) return msg('quick.artResume');
  }
  submitCommand(text: string, ticket?: string) {
    const error = this.artCommandError(text);
    if (error) throw new HubError(error);
    const run = typedRunArguments(text);
    const mode = this.connection.snapshot.observation?.run_mode;
    if (isDesignMode(mode) && run !== undefined
      && (mode !== 'art-run' || selectedArt(this.connection.snapshot.observation!)?.operation))
      return this.runTyped(run, ticket);
    return run !== undefined && mode === 'issue-run' && this.canRunTyped
      ? this.runTyped(run, ticket) : this.command(text, undefined, ticket);
  }
  runTyped(text: string, ticket?: string) {
    const session = this.commandSession();
    const features = this.connection.snapshot.features;
    if (!features || !this.canRunTyped)
      throw new HubError(msg('runtime.control.unavailable'));
    if (this.connection.snapshot.observation?.run_mode === 'issue-run' && (this.sending || this.blocks('/run')))
      throw new HubError(msg('runtime.control.finishPending'));
    if (isDesignMode(this.connection.snapshot.observation?.run_mode)) this.resumeAttempt = this.designRequest = undefined;
    return this.typedRun.submit({ session, generation: features.generation }, text, ticket);
  }
  async command(text: string, stillAvailable?: () => boolean, ticket?: string) {
    const id = this.commandSession();
    const generation = this.connection.snapshot.features?.generation;
    const connection = this.connection.snapshot.presentationGeneration;
    const epoch = this.designEpoch;
    const scope = this.connection.snapshot.observation?.scoped_direct;
    const design = isDesignMode(this.connection.snapshot.observation?.run_mode);

    return this.commandAdmissions.enqueue(async () => {
      const verify = () => {
        const actual = this.commandSession();
        const snapshot = this.connection.snapshot;
        if (actual !== id)
          throw new HubError(msg('runtime.session.sessionChanged', { expected: id, actual }));
        if (generation !== snapshot.features?.generation || connection !== snapshot.presentationGeneration)
          throw new HubError(msg('runtime.session.connectionChanged', {
            expected: generation + '/' + connection, actual: snapshot.features?.generation + '/' + snapshot.presentationGeneration,
          }));
        const current = snapshot.observation?.scoped_direct;
        if (!!scope !== !!current || !same(scope?.scoped_destination, current?.scoped_destination))
          throw new HubError(msg('work.scopeUnavailable'));
        if (stillAvailable && !stillAvailable()) throw new HubError(msg('runtime.session.inputUnavailable'));
        if (design && epoch !== this.designEpoch) throw new HubError(msg('runtime.session.bindingChanged'));
      };
      verify();
      if (!design) return this.admitCommand(id, generation, text, ticket);
      const name = runnerCommandName(text);
      if (!['/subject', '/resume', '/settings', '/clear'].includes(name))
        return this.admitCommand(id, generation, text, ticket);
      if (name === '/resume' && (this.typedRun.designBlocked || this.workUnresolved)) {
        const checking = this.typedRun.designBlocked;
        if (checking) await this.typedRun.checkDesign();
        if (!this.typedRun.designPending && (this.typedRun.designBlocked || this.workUnresolved)) await this.fresh();
        verify();
        if (!this.typedRun.designMatches) throw new HubError(msg('runtime.session.bindingChanged'));
        const settled = this.typedRun.designRun;
        if (checking && settled?.art && settled.owner_status === 'SUCCESS' && settled.outcome)
          throw new HubError(settled.outcome);
        if (checking && settled?.design && settled.initiation_status === 'started'
          && settled.publication_revision && ['published', 'unchanged'].includes(settled.outcome))
          throw new HubError(msg(settled.outcome === 'unchanged' ? 'quick.unchanged' : 'quick.published'));
        const command = this.tabCommand(name);
        if (!command?.enabled || this.connection.snapshot.deliveryIncomplete)
          throw new HubError(command?.disabled_reason || msg('runtime.control.freshUnavailable'));
      }
      if (name === '/resume' && this.connection.snapshot.observation?.run_mode === 'art-run') {
        const error = this.artCommandError(text);
        if (error) throw new HubError(error);
        if (this.typedRun.designRun && !this.typedRun.designMatches)
          throw new HubError(msg('quick.artDraft'));
      }
      if (this.designBusy || name === '/resume' && this.designWorkPending)
        throw new HubError(this.typedRun.designPending ? msg(this.connection.snapshot.observation?.run_mode === 'art-run' ? 'quick.artPending' : 'quick.registering')
          : this.diagnostic || msg('runtime.control.unavailable'));
      const request: DesignRequest = { resume: name === '/resume' };
      if (text === '/subject --list') {
        this.discovery.request = request;
        this.discovery.publication = this.publication;
      }
      this.designRequest = request;
      request.attempt = await this.admitCommand(id, generation, text, ticket, epoch);
      this.checkSubjectResult();
      if (epoch === this.designEpoch && name === '/resume') {
        if (this.resumeAttempt?.state === 'unknown' && this.resumeAttempt.admission.state !== 'submitted')
          this.resumeAttempt.retired = true;
        this.resumeAttempt = request.attempt;
        this.settleResume();
      }
      this.changed();
      return request.attempt;
    });
  }
  private async admitCommand(id: string, generation: number | undefined, text: string, ticket?: string, designEpoch?: number) {
    const name = runnerCommandName(text);
    const { observation, presentationGeneration } = this.connection.snapshot;
    const connection = this.issueConnection();
    const binding = (guardedGroup(text) && observation?.issue_run_group_resume)
      || observation?.issue_run_execution_ownership || observation?.issue_run_execution;
    const issue: IssueCommand | undefined = observation?.run_mode === 'issue-run' && issueWorkCommand(name) && connection
      ? { text, name, ticket: ticket ?? crypto.randomUUID(), connection,
        issueId: binding?.issue_run_id || undefined, revision: binding?.state_revision } : undefined;
    if (issue && (this.blocks(name === '/resume' ? text : name)
      || name !== '/interrupt' && (this.typedRun.pending || this.typedRun.deliveryBlocked)))
      throw new HubError(msg('runtime.control.finishPending'));
    const workDelivery = isWorkDeliveryCommand(text);
    const taskNumber = ['/resume', '/finalize'].includes(runnerCommandName(text)) ? this.taskNumber() : undefined;
    if (workDelivery) this.workCommandsSending++;
    this.dispatching = true; this.changed();
    try {
      const admission = await invoke<FeatureAdmission>('runner_command', { id, command: text, ticket: issue?.ticket ?? ticket,
        connectionGeneration: issue ? presentationGeneration : undefined })
        .catch((reason): FeatureAdmission => ({ state: 'outcome-unknown', detail: transportDetail('command', reason) }));
      const attempt: CommandAttempt = { admission, workDelivery, designEpoch, taskNumber, issue, state: admission.state === 'submitted' ? 'pending'
        : admission.state === 'not-sent' ? 'not-sent' : 'unknown' };
      if (issue && this.issueConnection() && this.issueConnection() !== issue.connection) {
        attempt.retired = true;
        return attempt;
      }
      if (designEpoch !== undefined && designEpoch !== this.designEpoch && workDelivery) {
        attempt.state = 'unknown';
        attempt.retired = true;
        return attempt;
      }
      this.commandAttempt = attempt;
      if (issue) {
        if (attempt.state !== 'not-sent') this.commandAttempts.set(issue.ticket, attempt);
      } else if (admission.state === 'submitted') {
        if (this.connection.sessionId === id && generation === admission.generation && generation === this.connection.snapshot.features?.generation)
          this.commandAttempts.set(admission.id, attempt);
        else attempt.state = 'unknown';
      }
      if (attempt.state === 'unknown' && !issue && designEpoch === undefined && name !== '/subject') {
        this.unidentifiedCommand = true;
        this.unidentifiedWorkCommand ||= workDelivery;
      }
      this.observe();
      return attempt;
    }
    finally {
      this.dispatching = false;
      if (workDelivery) this.workCommandsSending--;
      this.changed();
    }
  }

  private issueConnection() {
    const { runnerSessionId, features, presentationGeneration } = this.connection.snapshot;
    if (runnerSessionId && features && presentationGeneration !== undefined)
      return JSON.stringify([this.connection.sessionId, runnerSessionId, features.generation, presentationGeneration]);
  }

  private observeIssueAcknowledgement(issue: IssueCommand) {
    const { observation, observationCurrent, observationSerial = 0, coverage, deliveryIncomplete,
      observationFailure, state } = this.connection.snapshot;
    if (issue.acknowledgedAt === undefined) {
      issue.acknowledgedAt = observationSerial;
      queueMicrotask(() => {
        if (this.issueConnection() === issue.connection && this.connection.snapshot.state === 'ready')
          void this.fresh().catch(() => {});
      });
      return false;
    }
    if (state !== 'ready' || !observationCurrent || deliveryIncomplete || observationFailure
      || !coverage?.includes('runner.observation.changed')
      || observationSerial <= issue.acknowledgedAt || !observation) return false;
    // A guarded continuation has its own observation even when the aggregate
    // interpreter and ownership fields are unavailable during live execution.
    const groups = observation.issue_run_group_resume;
    if (groups && guardedGroup(issue.text) && groups.issue_run_id === issue.issueId
      && groups.state_revision >= (issue.revision ?? 0)) return true;
    if (!coverage.includes('work.changed')) return false;
    const owner = observedIssueOwnership(observation);
    const interpreter = observation.issue_run_execution;
    const action = observation.issue_run_user_action;
    return !!owner && owner.status !== 'unknown' && (!issue.issueId || owner.issue_run_id === issue.issueId)
      && owner.state_revision >= (issue.revision ?? 0)
      && (owner.status !== 'absent' || observation.execution.owned_execution_alive === false)
      && interpreter?.issue_run_id === owner.issue_run_id && interpreter.state_revision === owner.state_revision
      && action?.issue_run_id === owner.issue_run_id && action.state_revision === owner.state_revision
      && (issue.name !== '/interrupt' || ['paused', 'inactive', 'contained'].includes(observation.issue_run_pause_status ?? ''));
  }
  private settleResume() {
    const result = this.resumeResult;
    if (result?.state === 'accepted' && result.phase === 'completed' && result.ownerStatus === 'SUCCESS'
      && (result.art?.outcome || result.userInputRequired || result.publicationRevision && ['published', 'unchanged'].includes(result.outcome || ''))) {
      this.typedRun.retireDesign();
      for (const [id, attempt] of this.commandAttempts) {
        if (attempt.designEpoch !== this.designEpoch || !attempt.workDelivery || attempt.state !== 'unknown') continue;
        attempt.retired = true;
        this.commandAttempts.delete(id);
      }
    }
  }

  private checkSubjectResult() {
    const result = this.designResult;
    if (result?.publicationRevision || result?.command.startsWith('/subject ')
      && result.command !== '/subject --list' && ['failure', 'rejected'].includes(result.state)
      && result.ownerStatus !== 'CANCELLED') this.discovery.request = undefined;
  }

  observe() {
    this.discovery.observe(this.connection.snapshot, this.connection.sessionId);
    const { runnerSessionId, features, observation, presentationGeneration, state } = this.connection.snapshot;
    const design = observation?.run_mode === 'design-run' ? observation.design_run : undefined;
    if (design?.domain || this.previousDesign?.productId !== design?.target?.product_id)
      this.previousDesign = undefined;
    const key = state === 'ready' && isDesignMode(observation?.run_mode)
      ? JSON.stringify([runnerSessionId, features?.generation, presentationGeneration, observation.selection.agent_id,
        observation.target, observation.run_mode, design
          ? [design.target, design.domain, conceptIdentity(design), design.inheritance_source]
          : this.typedRun.currentDesignBinding, selectedArt(observation)?.revision]) : undefined;
    // Publication can clear the operation before the correlated /resume reply arrives.
    const clearing = this.designRequest?.resume && this.designOperation && !design?.operation;
    const changedOperation = this.designOperation !== design?.operation;
    this.designOperation = design?.operation;
    if (this.designKey !== key || changedOperation && !clearing) {
      this.designKey = key;
      this.designEpoch++;
      const list = this.discovery.request;
      if (list && list.attempt?.state !== 'completed') this.discovery.request = undefined;
      if (this.resumeAttempt?.state === 'unknown') this.resumeAttempt.retired = true;
      this.resumeAttempt = this.designRequest = undefined;
    }
    for (const [id, attempt] of this.commandAttempts) {
      const { issue, admission } = attempt;
      if (issue) {
        const current = this.issueConnection();
        if (current && current !== issue.connection) {
          attempt.retired = true;
          this.commandAttempts.delete(id);
          continue;
        }
        if (current !== issue.connection) continue;
      }
      if (attempt.designEpoch !== undefined && attempt.workDelivery && attempt.designEpoch !== this.designEpoch) {
        attempt.state = 'unknown';
        attempt.retired = true;
        this.commandAttempts.delete(id);
        continue;
      }
      if (!issue && (admission.state !== 'submitted' || admission.generation !== features?.generation)) {
        attempt.state = 'unknown';
        this.unidentifiedWorkCommand ||= attempt.workDelivery;
        this.commandAttempts.delete(id);
        continue;
      }
      const result = this.connection.snapshot.results.find(result => issue
        ? result.command === issue.text && (admission.state === 'submitted' && admission.generation === features?.generation
          ? result.id === admission.id : result.ticket === issue.ticket)
        : result.id === id) ?? (issue ? attempt.result : undefined);
      if (result) attempt.result = result;
      if (result?.state === 'not-sent') {
        attempt.state = 'not-sent';
        this.commandAttempts.delete(id);
      } else if (result && (['rejected', 'failure'].includes(result.state)
        || result.state === 'accepted' && result.phase === 'completed')) {
        attempt.state = 'completed';
        if (issue?.name === '/report' && result.state === 'accepted') {
          if (result.ownerStatus === 'SUCCESS' && (!issue.issueId || result.issueRunId !== issue.issueId
            || !result.reportId?.trim())) {
            attempt.result = { ...result, code: 'REPORT_RECEIPT_UNVERIFIED', presentation_disposition: undefined };
            attempt.state = 'unknown';
            continue;
          }
          if (result.ownerStatus !== 'SUCCESS') attempt.result = { ...result, state: 'failure' };
        } else if (issue && result.state === 'accepted' && (result.userPauseStatus === 'pending'
          || (!result.executionOutcome || result.executionOutcome === 'accepted') && result.executionCompleted === false)) {
          issue.observed = this.observeIssueAcknowledgement(issue);
          if (!issue.observed) continue;
        }
        this.commandAttempts.delete(id);
      } else if (result?.state === 'outcome-unknown' || this.connection.snapshot.state === 'disconnected') {
        attempt.state = 'unknown';
        if (result && runnerCommandName(result.command) === '/subject') this.commandAttempts.delete(id);
      } else if (issue && (result?.state === 'queued' || result?.state === 'pending-interaction')) {
        attempt.state = 'pending';
      }
    }
    this.settleResume();
    this.checkSubjectResult();
  }
}
