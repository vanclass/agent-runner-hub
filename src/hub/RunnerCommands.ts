import { sessionInvoke as invoke } from './hubAttachment';
import { HubError, msg, type HubText } from './i18n';
import type { FeatureAdmission } from './runnerConfigContract';
import { SubmissionQueue } from './runnerSubmission';
import { supportsRun } from './runnerRunContract';
import type { RunnerTypedRun } from './RunnerTypedRun';
import type { ControlResult, ControlSnapshot, RunnerCommand } from './runnerControl';
import type { RunnerControlConnection } from './runnerControlTransport';

// Python str.isspace(), including its extra information separators and excluding BOM.
const runnerWhitespace = /[\t-\r \x1c-\x1f\x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]/;
function runnerCommandCandidate(text: string) {
  let start = 0;
  while (start < text.length && runnerWhitespace.test(text[start])) start++;
  return text.slice(start);
}
export function isRunnerCommand(text: string) { return runnerCommandCandidate(text).startsWith('/'); }
function typedRunArguments(text: string) {
  const candidate = runnerCommandCandidate(text);
  // Match the canonical slash parser: consume one separator, preserve the full argument.
  if (candidate === '/run') return '';
  if (candidate.length > 4 && candidate.startsWith('/run') && runnerWhitespace.test(candidate[4])) return candidate.slice(5);
}
export function isWorkDeliveryCommand(text: string) {
  const candidate = runnerCommandCandidate(text);
  const separator = candidate.search(runnerWhitespace);
  const command = separator < 0 ? candidate : candidate.slice(0, separator);
  return command === '/run' || command === '/resume' || command === '/recover' || command === '/reissue';
}

export type CommandAttempt = { admission: FeatureAdmission; result?: ControlResult; workDelivery: boolean;
  state: 'pending' | 'completed' | 'not-sent' | 'unknown' };

export function flattenCommands(commands: RunnerCommand[]): RunnerCommand[] {
  return commands.flatMap(command => [command, ...flattenCommands(command.children)]);
}
export function commandNamed(snapshot: ControlSnapshot, text: string) {
  return flattenCommands(snapshot.observation?.commands ?? []).find(command => command.text === text && command.visible);
}

export class RunnerCommands {
  private dispatching = false;
  private designKey?: string;
  private designEpoch = 0;
  private designRequest?: { attempt?: CommandAttempt };
  private resumeAttempt?: CommandAttempt;
  get resumeResult() { return this.resumeAttempt?.result; }
  domains?: string[];
  get designResult() { return this.designRequest?.attempt?.result; }
  get designBusy() {
    const request = this.designRequest;
    return !!request && (!request.attempt || ['pending', 'unknown'].includes(request.attempt.state))
      || this.typedRun.designPending;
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
    private readonly typedRun: RunnerTypedRun, private readonly changed: () => void) {}

  get diagnostic(): HubText | undefined {
    const command = this.commandAttempt;
    if (command?.admission.state === 'not-sent') return command.admission.detail;
    if (command?.state === 'unknown') return msg('runtime.session.deliveryFailure', {
      diagnostic: command.result?.code || (command.admission.state === 'outcome-unknown' ? command.admission.detail : ''),
    });
    if (command?.result?.code === 'DISPATCH_FAILED') return msg('runtime.entry.commandFailed', { code: command.result.code });
  }

  get unresolved() {
    return this.unidentifiedCommand || this.commandAttempts.size > 0;
  }
  get workUnresolved() {
    return this.workCommandsSending > 0 || this.unidentifiedWorkCommand
      || [...this.commandAttempts.values()].some(attempt => attempt.workDelivery)
      || this.connection.snapshot.results.some(result => isWorkDeliveryCommand(result.command)
        && ['sending', 'queued', 'pending-interaction', 'outcome-unknown'].includes(result.state));
  }
  blocks(tabCommand?: string) {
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
    const exact = commands.find(command => command.text === text);
    if (exact || text !== '/auto-resume' && text !== '/auto-resume off') return exact?.visible ? exact : undefined;
    return commands
      .find(command => command.id === 'auto_resume' && command.visible);
  }

  private commandSession() {
    const id = this.connection.availableSession;
    if (!id) throw new HubError(msg('runtime.control.unavailable'));
    return id;
  }
  get canRunTyped() {
    const { features, observation } = this.connection.snapshot;
    const cap = features?.run;
    return supportsRun(cap) && (observation?.run_mode !== 'design-run'
      || !!cap?.run_modes?.includes('design-run') && supportsRun(cap, 'run.status') && !this.designBusy);
  }
  submitCommand(text: string, ticket?: string) {
    const run = typedRunArguments(text);
    const mode = this.connection.snapshot.observation?.run_mode;
    if (mode === 'design-run' && run !== undefined) return this.runTyped(run, ticket);
    return run !== undefined && mode === 'issue-run' && this.canRunTyped
      ? this.runTyped(run, ticket) : this.command(text, undefined, ticket);
  }
  runTyped(text: string, ticket?: string) {
    const session = this.commandSession();
    const features = this.connection.snapshot.features;
    if (!features || !this.canRunTyped)
      throw new HubError(msg('runtime.control.unavailable'));
    if (this.connection.snapshot.observation?.run_mode === 'design-run') this.resumeAttempt = this.designRequest = undefined;
    return this.typedRun.submit({ session, generation: features.generation }, text, ticket);
  }
  async command(text: string, stillAvailable?: () => boolean, ticket?: string) {
    const id = this.commandSession();
    const generation = this.connection.snapshot.features?.generation;
    const connection = this.connection.snapshot.presentationGeneration;
    const epoch = this.designEpoch;
    const design = this.connection.snapshot.observation?.run_mode === 'design-run';
    return this.commandAdmissions.enqueue(async () => {
      if (this.commandSession() !== id || generation !== this.connection.snapshot.features?.generation
        || connection !== this.connection.snapshot.presentationGeneration || stillAvailable && !stillAvailable())
        throw new HubError(msg('runtime.session.ownershipChanged'));
      if (!design) return this.admitCommand(id, generation, text, ticket);
      if (epoch !== this.designEpoch) throw new HubError(msg('runtime.session.ownershipChanged'));
      const name = text.trimStart().split(/\s/, 1)[0];
      if (!['/domain', '/resume', '/settings'].includes(name)) return this.admitCommand(id, generation, text, ticket);
      if (this.designBusy) throw new HubError(msg('runtime.control.unavailable'));
      const request: { attempt?: CommandAttempt } = {};
      this.designRequest = request;
      if (name !== '/resume') this.domains = undefined;
      request.attempt = await this.admitCommand(id, generation, text, ticket);
      if (epoch === this.designEpoch && name === '/resume') this.resumeAttempt = request.attempt;
      this.updateDomains();
      this.changed();
      return request.attempt;
    });
  }
  private async admitCommand(id: string, generation: number | undefined, text: string, ticket?: string) {
    const workDelivery = isWorkDeliveryCommand(text);
    if (workDelivery) this.workCommandsSending++;
    this.dispatching = true; this.changed();
    try {
      const admission = await invoke<FeatureAdmission>('runner_command', { id, command: text, ticket });
      const attempt: CommandAttempt = { admission, workDelivery, state: admission.state === 'submitted' ? 'pending'
        : admission.state === 'not-sent' ? 'not-sent' : 'unknown' };
      this.commandAttempt = attempt;
      this.dispatching = false;
      if (admission.state === 'submitted') {
        if (this.connection.sessionId === id && generation === admission.generation && generation === this.connection.snapshot.features?.generation)
          this.commandAttempts.set(admission.id, attempt);
        else { attempt.state = 'unknown'; this.unidentifiedCommand = true; }
      } else if (admission.state === 'outcome-unknown') this.unidentifiedCommand = true;
      if (workDelivery && attempt.state === 'unknown') this.unidentifiedWorkCommand = true;
      this.observe();
      return attempt;
    }
    catch (reason) {
      const attempt: CommandAttempt = { admission: { state: 'outcome-unknown', detail: String(reason) }, workDelivery, state: 'unknown' };
      this.commandAttempt = attempt;
      this.unidentifiedCommand = true;
      this.unidentifiedWorkCommand ||= workDelivery;
      this.dispatching = false;
      return attempt;
    } finally {
      if (workDelivery) this.workCommandsSending--;
      this.changed();
    }
  }
  private updateDomains() {
    const result = this.designResult;
    if (result?.state === 'accepted' && result.phase === 'completed' && result.domains
      && result.domains.every(id => typeof id === 'string' && !!id && !/\s/.test(id)))
      this.domains = result.domains;
  }

  observe() {
    const { runnerSessionId, features, observation, presentationGeneration, state } = this.connection.snapshot;
    const key = state === 'ready' && observation?.run_mode === 'design-run'
      ? JSON.stringify([runnerSessionId, features?.generation, presentationGeneration, observation.target,
        observation.design_run?.target, observation.design_run?.domain || '']) : undefined;
    if (this.designKey !== key) {
      this.designKey = key;
      this.designEpoch++;
      this.resumeAttempt = this.domains = this.designRequest = undefined;
    }
    for (const [id, attempt] of this.commandAttempts) {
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
      } else if (result?.state === 'outcome-unknown' || this.connection.snapshot.state === 'disconnected') attempt.state = 'unknown';
    }
    this.updateDomains();
  }
}
