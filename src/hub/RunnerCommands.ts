import { sessionInvoke as invoke } from './hubAttachment';
import { HubError, msg, type HubText } from './i18n';
import type { FeatureAdmission } from './runnerConfigContract';
import { SubmissionQueue } from './runnerSubmission';
import { isDesignMode, selectedArt, supportsRun } from './runnerRunContract';
import type { RunnerTypedRun } from './RunnerTypedRun';
import { controlTiming } from './runnerControlTransport';
import type { RunnerControl, ControlResult, ControlSnapshot, RunnerCommand } from './runnerControl';
import type { RunnerControlConnection } from './runnerControlTransport';

// Python str.isspace(), including its extra information separators and excluding BOM.
const runnerWhitespace = /[\t-\r \x1c-\x1f\x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]/;
function runnerCommandCandidate(text: string) {
  let start = 0;
  while (start < text.length && runnerWhitespace.test(text[start])) start++;
  return text.slice(start);
}
export function isRunnerCommand(text: string) { return runnerCommandCandidate(text).startsWith('/'); }

// Product slash dispatch strips the argument before forwarding it.
export function exactRunArgument(text: string) {
  return !!text && !runnerWhitespace.test(text[0]) && !runnerWhitespace.test(text[text.length - 1]);
}
function typedRunArguments(text: string) {
  const candidate = runnerCommandCandidate(text);
  // Match the canonical slash parser: consume one separator, preserve the full argument.
  if (candidate === '/run') return '';
  if (candidate.length > 4 && candidate.startsWith('/run') && runnerWhitespace.test(candidate[4])) return candidate.slice(5);
}
export function runnerCommandName(text: string) {
  const candidate = runnerCommandCandidate(text);
  const separator = candidate.search(runnerWhitespace);
  return separator < 0 ? candidate : candidate.slice(0, separator);
}
export function isWorkDeliveryCommand(text: string) {
  const command = runnerCommandName(text);
  return command === '/run' || command === '/resume' || command === '/recover' || command === '/reissue';
}

export type CommandAttempt = { admission: FeatureAdmission; result?: ControlResult; workDelivery: boolean;
  designEpoch?: number; retired?: boolean; taskNumber?: string;
  state: 'pending' | 'completed' | 'not-sent' | 'unknown' };

export function flattenCommands(commands: RunnerCommand[]): RunnerCommand[] {
  return commands.flatMap(command => [command, ...flattenCommands(command.children)]);
}
export function commandNamed(snapshot: ControlSnapshot, text: string) {
  return flattenCommands(snapshot.observation?.commands ?? []).find(command => command.text === text && command.visible);
}

export async function selectSubject(control: Pick<RunnerControl, 'commands' | 'when' | 'fresh'>,
  command: string, available: () => boolean, current: () => boolean, observed: () => boolean) {
  const attempt = await control.commands.command(command, available);
  const settled = () => !current() || attempt.state !== 'pending' || undefined;
  const choosing = () => attempt.designEpoch !== undefined && attempt.result?.state === 'pending-interaction';
  await control.when(() => settled() || choosing() || undefined, controlTiming.completionMs);
  // Runner suspends its command deadline while the user owns the picker.
  if (!settled() && choosing()) await control.when(settled);
  if (!current()) return false;
  const result = attempt.result;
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

export class RunnerCommands {
  private dispatching = false;
  private designKey?: string;
  private designEpoch = 0;
  private designRequest?: { attempt?: CommandAttempt };
  private resumeAttempt?: CommandAttempt;
  get resumeResult() { return this.resumeAttempt?.result; }
  get subjects() {
    const result = this.designResult;
    if (result?.command === '/subject --list' && result.state === 'accepted'
      && result.phase === 'completed' && result.ownerStatus === 'SUCCESS'
      && result.subjects?.every(row => row.id && !runnerWhitespace.test(row.id)
        && typeof row.registered === 'boolean')) {
      if (this.connection.snapshot.observation?.run_mode !== 'art-run') return result.subjects;
      if (result.stage !== 'domain' && result.stage !== 'operation') return [];
      return result.subjects.filter(row => row.registered && (result.stage === 'domain'
        ? !result.availability?.some(item => item.id === row.id)
        : row.id === 'inspect' || row.id === 'inspect-with-correction'));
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
  private readonly commandAttempts = new Map<number, CommandAttempt>();
  private unidentifiedCommand = false;
  private unidentifiedWorkCommand = false;
  private workCommandsSending = 0;

  constructor(private readonly connection: Pick<RunnerControlConnection, 'snapshot' | 'sessionId' | 'availableSession'>,
    private readonly typedRun: RunnerTypedRun, private readonly changed: () => void,
    private readonly fresh: () => Promise<ControlSnapshot>, private readonly taskNumber: () => string | undefined) {}

  get diagnostic(): HubText | undefined {
    const command = this.commandAttempt;
    if (command?.admission.state === 'not-sent') return command.admission.detail;
    if (command?.state === 'unknown') return msg('runtime.session.deliveryFailure', {
      diagnostic: command.result?.code || (command.admission.state === 'outcome-unknown' ? command.admission.detail : ''),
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
    return tabCommand === undefined ? this.unresolved
      : this.unidentifiedCommand || [...this.commandAttempts.values()].some(({ state, result }) => {
        if (!result || result.command === tabCommand) return true;
        // The native deadline retains the acknowledgement phase while final completion is unknown.
        const acknowledged = state === 'pending' && result.state === 'queued'
          || state === 'unknown' && result.state === 'outcome-unknown'
            && result.phase === 'queued' && result.code === 'CONTROL_COMPLETION_TIMEOUT';
        return !acknowledged;
      });
  }

  tabCommand(text: string) {
    const { snapshot } = this.connection;
    const commands = flattenCommands(snapshot.observation?.commands ?? []);
    const exact = commands.find(command => command.text === text
      && (text !== '/resume' && text !== '/finalize' || command.id === text.slice(1)));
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
    const view = this.connection.snapshot.observation;
    if (!view || !isDesignMode(view.run_mode)) return false;
    const art = view.run_mode === 'art-run';
    const subject = art ? selectedArt(view) : view.design_run;
    const binding = subject?.target;
    return view.target.owner === 'Project' && view.target.binding_state === 'bound'
      && !!binding?.product?.trim() && !!binding.product_id?.trim() && binding.project === view.target.project
      && !!subject?.domain?.trim() && (art ? ['inspect', 'inspect-with-correction'] : ['new', 'fresh', 'modify'])
        .includes(subject.operation ?? '');
  }
  get canRunTyped() {
    const { features, observation } = this.connection.snapshot;
    const cap = features?.run;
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
    if (name === '/resume' && text.trim() !== '/resume') return msg('quick.artResume');
    if ((name === '/resume' || name === '/run') && !selectedArt(observation)?.operation)
      return msg('quick.artDraft');
  }
  submitCommand(text: string, ticket?: string) {
    const error = this.artCommandError(text);
    if (error) throw new HubError(error);
    const run = typedRunArguments(text);
    const mode = this.connection.snapshot.observation?.run_mode;
    if (isDesignMode(mode) && run !== undefined) return this.runTyped(run, ticket);
    return run !== undefined && mode === 'issue-run' && this.canRunTyped
      ? this.runTyped(run, ticket) : this.command(text, undefined, ticket);
  }
  runTyped(text: string, ticket?: string) {
    const session = this.commandSession();
    const features = this.connection.snapshot.features;
    if (!features || !this.canRunTyped)
      throw new HubError(msg('runtime.control.unavailable'));
    if (isDesignMode(this.connection.snapshot.observation?.run_mode)) this.resumeAttempt = this.designRequest = undefined;
    return this.typedRun.submit({ session, generation: features.generation }, text, ticket);
  }
  async command(text: string, stillAvailable?: () => boolean, ticket?: string) {
    const id = this.commandSession();
    const generation = this.connection.snapshot.features?.generation;
    const connection = this.connection.snapshot.presentationGeneration;
    const epoch = this.designEpoch;
    const design = isDesignMode(this.connection.snapshot.observation?.run_mode);
    return this.commandAdmissions.enqueue(async () => {
      if (this.commandSession() !== id || generation !== this.connection.snapshot.features?.generation
        || connection !== this.connection.snapshot.presentationGeneration || stillAvailable && !stillAvailable())
        throw new HubError(msg('runtime.session.ownershipChanged'));
      if (!design) return this.admitCommand(id, generation, text, ticket);
      if (epoch !== this.designEpoch) throw new HubError(msg('runtime.session.ownershipChanged'));
      const name = runnerCommandName(text);
      if (!['/subject', '/resume', '/settings', '/clear'].includes(name))
        return this.admitCommand(id, generation, text, ticket);
      if (name === '/resume' && (this.typedRun.designBlocked || this.workUnresolved)) {
        const checking = this.typedRun.designBlocked;
        if (checking) await this.typedRun.checkDesign();
        if (!this.typedRun.designPending && (this.typedRun.designBlocked || this.workUnresolved)) await this.fresh();
        if (this.commandSession() !== id || epoch !== this.designEpoch || stillAvailable && !stillAvailable()
          || !this.typedRun.designMatches)
          throw new HubError(msg('runtime.session.ownershipChanged'));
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
        if (!this.typedRun.designMatches)
          throw new HubError(msg('quick.artDraft'));
      }
      if (this.designBusy || name === '/resume' && this.designWorkPending)
        throw new HubError(this.typedRun.designPending ? msg(this.connection.snapshot.observation?.run_mode === 'art-run' ? 'quick.artPending' : 'quick.registering')
          : this.diagnostic || msg('runtime.control.unavailable'));
      const request: { attempt?: CommandAttempt } = {};
      this.designRequest = request;
      request.attempt = await this.admitCommand(id, generation, text, ticket, epoch);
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
    const workDelivery = isWorkDeliveryCommand(text);
    const taskNumber = ['/resume', '/finalize'].includes(runnerCommandName(text)) ? this.taskNumber() : undefined;
    if (workDelivery) this.workCommandsSending++;
    this.dispatching = true; this.changed();
    try {
      const admission = await invoke<FeatureAdmission>('runner_command', { id, command: text, ticket });
      const attempt: CommandAttempt = { admission, workDelivery, designEpoch, taskNumber, state: admission.state === 'submitted' ? 'pending'
        : admission.state === 'not-sent' ? 'not-sent' : 'unknown' };
      if (designEpoch !== undefined && designEpoch !== this.designEpoch && workDelivery) {
        attempt.state = 'unknown';
        attempt.retired = true;
        return attempt;
      }
      this.commandAttempt = attempt;
      if (admission.state === 'submitted') {
        if (this.connection.sessionId === id && generation === admission.generation && generation === this.connection.snapshot.features?.generation)
          this.commandAttempts.set(admission.id, attempt);
        else attempt.state = 'unknown';
      }
      if (attempt.state === 'unknown' && designEpoch === undefined && runnerCommandName(text) !== '/subject') {
        this.unidentifiedCommand = true;
        this.unidentifiedWorkCommand ||= workDelivery;
      }
      this.observe();
      return attempt;
    }
    catch (reason) {
      const attempt: CommandAttempt = { admission: { state: 'outcome-unknown', detail: String(reason) },
        workDelivery, state: 'unknown', designEpoch };
      this.commandAttempt = attempt;
      if (designEpoch === undefined && runnerCommandName(text) !== '/subject') {
        this.unidentifiedCommand = true;
        this.unidentifiedWorkCommand ||= workDelivery;
      }
      return attempt;
    } finally {
      this.dispatching = false;
      if (workDelivery) this.workCommandsSending--;
      this.changed();
    }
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

  observe() {
    const { runnerSessionId, features, observation, presentationGeneration, state } = this.connection.snapshot;
    const key = state === 'ready' && isDesignMode(observation?.run_mode)
      ? JSON.stringify([runnerSessionId, features?.generation, presentationGeneration, observation.selection.agent_id,
        this.typedRun.currentDesignBinding, observation.target, selectedArt(observation)?.revision]) : undefined;
    if (this.designKey !== key) {
      this.designKey = key;
      this.designEpoch++;
      if (this.resumeAttempt?.state === 'unknown') this.resumeAttempt.retired = true;
      this.resumeAttempt = this.designRequest = undefined;
    }
    for (const [id, attempt] of this.commandAttempts) {
      if (attempt.designEpoch !== undefined && attempt.workDelivery && attempt.designEpoch !== this.designEpoch) {
        attempt.state = 'unknown';
        attempt.retired = true;
        this.commandAttempts.delete(id);
        continue;
      }
      if (attempt.admission.state !== 'submitted' || attempt.admission.generation !== this.connection.snapshot.features?.generation) {
        attempt.state = 'unknown';
        this.unidentifiedWorkCommand ||= attempt.workDelivery;
        this.commandAttempts.delete(id);
        continue;
      }
      const result = this.connection.snapshot.results.find(result => result.id === id);
      if (result) attempt.result = result;
      if (result?.state === 'not-sent') {
        attempt.state = 'not-sent';
        this.commandAttempts.delete(id);
      } else if (result && (['rejected', 'failure'].includes(result.state)
        || result.state === 'accepted' && result.phase === 'completed')) {
        attempt.state = 'completed';
        this.commandAttempts.delete(id);
      } else if (result?.state === 'outcome-unknown' || this.connection.snapshot.state === 'disconnected') {
        attempt.state = 'unknown';
        if (result && runnerCommandName(result.command) === '/subject') this.commandAttempts.delete(id);
      }
    }
    this.settleResume();
  }
}
