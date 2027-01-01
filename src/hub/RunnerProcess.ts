import { connectPty, type Replay } from './runnerPty';
import type { Member, Binding } from './hubAttachment';
import { type Pty, type PtyExit, type PtyOutput, type PtyRequest } from '../../.project-config/managed/web-app-desktop/terminal/bridge';
import { errorText, HubError, msg, type HubText } from './i18n';
import { launchFailure } from './runnerInstallation';
import type { RunnerStatusNotifications } from './RunnerStatusNotifications';

import type { RestartProblem } from './RunnerRestarts';

export function processExitDetail(event: PtyExit) {
  return event.code === 0 && !event.error && event.settled ? undefined
    : msg(event.code !== null ? 'lifecycle.exit' : event.settled ? 'lifecycle.exitUnknown' : 'lifecycle.streamEnded',
      { code: event.code ?? undefined, diagnostic: event.error ?? '' });
}

type ProcessEvent = { kind: 'started' } | { kind: 'exit'; exit: PtyExit }
  | { kind: 'draining' } | { kind: 'close-complete' }
  | { kind: 'launch-failed'; detail: HubText };

export class RunnerProcess {
  private handle?: Pty;
  private opening?: Promise<void>;
  private closing?: Promise<boolean>;
  private state: 'not-created' | 'opening' | 'unknown' | 'open' | 'closing' | 'draining' | 'settled' | 'failed' = 'not-created';
  private exitReceived?: () => void;
  get canRetryTermination() {
    return !!this.handle && !this.settled && !this.closing && this.state !== 'draining';
  }
  private pendingInput: Uint8Array[] = [];
  get pty() { return this.handle; }
  get running() { return this.state === 'open'; }
  get settled() { return this.state === 'settled' || this.state === 'not-created'; }
  get exited() { return this.state === 'settled' || this.state === 'failed'; }
  launchIssue?: Readonly<{ definitive: boolean; detail: HubText }>;
  exit?: PtyExit;
  private terminationProblem?: RestartProblem;
  get terminationIssue() { return this.terminationProblem?.detail; }
  private terminationNotice?: object;

  presentTerminationIssue(notifications: RunnerStatusNotifications) {
    if (this.terminationIssue) {
      const source = this.terminationNotice ??= {};
      const failed = this.terminationProblem?.state === 'failed';
      notifications.publish(source, { tone: failed ? 'error' : 'warning', kind: 'termination', text: this.terminationIssue },
        undefined, () => !failed && (source !== this.terminationNotice || !this.terminationIssue));
    }
  }

  get restartCleanupProblem(): RestartProblem {
    return { state: this.terminationProblem?.state ?? 'unconfirmed', detail: msg('restart.cleanupFailed') };
  }

  get replacementProblem(): RestartProblem | undefined {
    const { launchIssue, exit } = this;
    if (exit) return { state: exit.settled ? 'failed' : this.terminationProblem?.state ?? 'unconfirmed',
      detail: this.terminationIssue ?? processExitDetail(exit) ?? msg('restart.launchFailed') };
    if (launchIssue) return { state: launchIssue.definitive ? 'failed' : 'unconfirmed', detail: launchIssue.detail };
  }

  constructor(private control: { start(id: string): void; receive(update: unknown): void },
    private event: (event: ProcessEvent) => void,
    private output: PtyOutput,
    private replay: Replay,
    private error: (reason: unknown) => void) {}

  write(bytes: Uint8Array) {
    if (this.replaying) return;
    if (this.closing || this.draining || this.state === 'closing' || this.exited || this.launchIssue)
      throw new HubError(msg('runtime.session.inputUnavailable'));
    if (!this.handle) this.pendingInput.push(bytes);
    else void this.handle.write(bytes).catch(this.error);
  }

  open(request: PtyRequest & { runnerLocation: string }, binding: Binding, existing?: Member) {
    if (this.closing) return Promise.resolve();
    return this.opening ??= this.launch(request, binding, existing);
  }

  private replaying = false;
  private async launch(request: PtyRequest & { runnerLocation: string }, binding: Binding, existing?: Member) {
    this.state = 'opening';
    const early: { id: string; update: unknown }[] = [];
    try {
      this.replaying = !!existing;
      this.handle = await connectPty(request, binding, existing, this.output, exit => {
        if (this.handle && exit.id !== this.handle.id) return;
        this.exit = exit;
        this.exitReceived?.();
        this.state = exit.settled ? 'settled' : 'failed';
        this.pendingInput = [];
        this.terminationProblem = exit.settled ? undefined : this.terminationDiagnostic();
        this.terminationNotice = undefined;
        this.event({ kind: 'exit', exit });
      }, this.error, (id, update) => {
        if (!this.handle) early.push({ id, update });
        else if (this.handle.id === id) this.control.receive(update);
      }, this.replay, () => {
        this.state = 'draining';
        this.terminationProblem = this.terminationNotice = undefined;
        this.event({ kind: 'draining' });
      });
      this.replaying = false;
    } catch (reason) {
      if (existing) {
        this.state = 'unknown';
        throw reason;
      }
      const failure = launchFailure(request.runnerLocation, reason);
      this.launchIssue = { definitive: failure.notCreated, detail: failure.detail };
      this.state = failure.notCreated ? 'not-created' : 'unknown';
      this.pendingInput = [];
      this.event({ kind: 'launch-failed', detail: failure.detail });
      return;
    }
    if (this.exited || this.closing || this.draining) { this.pendingInput = []; return; }
    if (existing?.state === 'closing' || existing?.state === 'exited') {
      this.state = 'closing';
      this.pendingInput = [];
      return;
    }
    this.state = 'open';
    this.control.start(this.handle.id);
    for (const bytes of this.pendingInput.splice(0)) this.write(bytes);
    this.event({ kind: 'started' });
    for (const { id, update } of early) if (id === this.handle.id) this.control.receive(update);
  }

  private get draining() { return this.state === 'draining'; }

  close(observeOnly = false) {
    return this.closing ??= this.settleClose(observeOnly).finally(() => {
      this.closing = undefined;
      this.event({ kind: 'close-complete' });
    });
  }

  private terminationDiagnostic(reason?: unknown): RestartProblem {
    const diagnostic = reason ? errorText(reason) : this.exit?.terminationError;
    const code = reason && typeof reason === 'object' && 'code' in reason && typeof reason.code === 'string' ? reason.code : '';
    if (this.exit?.terminationError || code === 'termination-failed')
      return { state: 'failed', detail: msg('lifecycle.terminationFailed', { code: code || 'termination-failed', diagnostic }) };
    return { state: 'unconfirmed', detail: diagnostic
      ? msg('lifecycle.terminationUnknownDetail', { code, diagnostic }) : msg('lifecycle.terminationUnknown') };
  }

  private async settleClose(observeOnly: boolean) {
    const previousNotice = this.terminationNotice;
    let rejected = false;
    try {
      await this.opening;
      if (!this.settled && this.handle && !observeOnly && !this.draining) {
        if (!this.exited) this.state = 'closing';
        if (await this.handle.close()) this.state = 'settled';
      }
    } catch (reason) {
      rejected = true;
      if (!this.settled && !this.draining) this.terminationProblem = this.terminationDiagnostic(reason);
    }
    if (!this.exited && this.handle && (!rejected || this.draining)) {
      await new Promise<void>(resolve => {
        // Draining confirms containment. Only ordered Exit releases the presentation.
        const deadline = setTimeout(() => { if (!this.draining) resolve(); }, 10000);
        this.exitReceived = () => { clearTimeout(deadline); resolve(); };
      });
      this.exitReceived = undefined;
    }
    if (this.settled) this.terminationProblem = undefined;
    else this.terminationProblem ??= this.terminationDiagnostic();
    if (this.terminationNotice === previousNotice) this.terminationNotice = undefined;
    return this.settled;
  }
}
