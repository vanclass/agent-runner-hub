import { sessionInvoke as invoke } from './hubAttachment';
import type { Terminal } from '@xterm/xterm';
import type { Pty } from '../../.project-config/managed/web-app-desktop/terminal/bridge';
import type { RunnerControl } from './runnerControl';
import type { RunnerTerminalPresentation } from './RunnerTerminalPresentation';
import { msg } from './i18n';
import type { RunnerStatusNotifications } from './RunnerStatusNotifications';

type Size = { cols: number; rows: number };
type Exchange = (operation: string, fields: Record<string, number | string>) => Promise<Reply>;
type Transition = {
  token: string;
  generation: number;
  expires: number;
  previous: Size;
  target: Size;
  exchange: Exchange;
  live: () => boolean;
};
export type GeometrySuspension = 'prepare' | 'apply' | 'native-resize' | 'cancel' | 'native-readback' | 'xterm-fit' | 'finish';
type Result = 'fitted' | 'deferred' | 'suspended';
type AttemptResult = 'fitted' | 'deferred' | GeometrySuspension;
type Reply = {
  status: string;
  code?: string;
  transition?: string;
  transition_phase?: string;
  remaining_ms?: number;
  native_rows?: number;
  native_columns?: number;
  native_resize?: 'submitted' | 'not_started' | 'uncertain';
  native_resize_settled?: boolean;
};
type Retirement = {
  batch: Set<string>;
  parsed: Set<string>;
  check?: () => void;
};

// Runner Local Control v1 bounds the hold to five seconds from preparation.
const leaseMs = 5000;
const fitAndFinishReserveMs = 100;
const nextReadbackDelay = (delay: number) => delay ? Math.min(delay * 4, 512) : 32;
const isToken = (text: string) => /^[0-9a-f]{32}$/.test(text);
const matches = (reply: Reply, size: Size) => reply.native_rows === size.rows && reply.native_columns === size.cols;
const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

function beforeDeadline<T>(deadline: number, subscribe: (resolve: (value: T) => void) => void) {
  return new Promise<T | undefined>(resolve => {
    const timeout = setTimeout(() => resolve(undefined), Math.max(0, Math.ceil(deadline - performance.now())));
    subscribe(value => {
      clearTimeout(timeout);
      resolve(value);
    });
  });
}

// One coordinated ConPTY transition on the retained terminal.
class RunnerGeometryTransition {
  private retirement?: Retirement;
  private readonly marker;
  private suspended?: { stage: GeometrySuspension; transition?: Transition };
  get suspension() { return this.suspended; }
  private notifiedSuspension?: object;

  presentSuspension(notifications: RunnerStatusNotifications, running: boolean) {
    const suspension = running ? this.suspended : undefined;
    if (suspension) {
      this.notifiedSuspension = suspension;
      notifications.publish(suspension, {
        text: msg('lifecycle.geometrySuspended', { stage: suspension.stage }), tone: 'warning',
      }, true);
    } else if (this.notifiedSuspension) {
      notifications.remove(this.notifiedSuspension);
      this.notifiedSuspension = undefined;
    }
  }

  constructor(private readonly terminal: Terminal, private readonly resize: (cols: number, rows: number) => void) {
    this.marker = terminal.parser.registerOscHandler(6973, text => {
      if (isToken(text)) this.retirement?.batch.add(text);
      return true;
    });
  }

  dispose() {
    this.marker.dispose();
    this.retirement = this.suspended = undefined;
  }

  parsedBatch() {
    const retirement = this.retirement;
    if (!retirement) return;
    for (const token of retirement.batch) retirement.parsed.add(token);
    retirement.batch.clear();
    retirement.check?.();
  }

  async fit(id: string, generation: number, target: Size, live: () => boolean,
    recoverySupported: boolean, changed: () => void): Promise<Result> {
    if (this.suspended) {
      const { transition, stage } = this.suspended;
      if (stage === 'native-resize' || !recoverySupported || transition?.generation !== generation
        || !await this.recover(transition, live))
        return 'suspended';
      this.suspended = undefined;
      changed();
      return 'fitted';
    }
    if (target.rows === this.terminal.rows && target.cols === this.terminal.cols)
      return 'fitted';
    if (this.terminal.buffer.active.type !== 'normal') return 'deferred';
    const exchange: Exchange = (operation, fields) => invoke<Reply>('runner_terminal_geometry', {
      id, generation, request: { operation: 'terminal_geometry.' + operation, ...fields },
    }).catch(() => ({ status: 'unknown' }));
    const previous = { rows: this.terminal.rows, cols: this.terminal.cols };
    const retirement: Retirement = { batch: new Set(), parsed: new Set() };
    this.retirement = retirement;
    const deadline = performance.now() + leaseMs;
    const prepared = await exchange('prepare', {
      old_rows: previous.rows, old_columns: previous.cols, rows: target.rows, columns: target.cols,
    });
    const token = prepared.transition;
    const transition = prepared.status === 'accepted' && prepared.transition_phase === 'preparing' && token && isToken(token)
      ? { token, generation, expires: performance.now() + leaseMs, previous, target, exchange, live } : undefined;
    const result = prepared.code === 'TERMINAL_GEOMETRY_UNCONFIRMED' ? 'prepare'
      : transition && live() ? await this.apply(transition, retirement, deadline) : 'deferred';
    if (this.retirement !== retirement) return 'deferred';
    this.retirement = undefined;
    if (result === 'fitted' || result === 'deferred') return result;

    this.suspended = { stage: result, transition };
    changed();
    if (result !== 'native-resize' && recoverySupported && transition && await this.recover(transition, live)) {
      this.suspended = undefined;
      changed();
      return 'fitted';
    }
    return 'suspended';
  }

  private async apply(attempt: Transition, retirement: Retirement, deadline: number): Promise<AttemptResult> {
    const { token, target, exchange, live } = attempt;
    const dimensions = { rows: target.rows, columns: target.cols };
    const retired = () => retirement.parsed.has(token);
    if (!retired()) {
      await beforeDeadline<boolean>(deadline, resolve => {
        retirement.check = () => { if (retired()) resolve(true); };
      });
    }
    const active = () => live() && performance.now() < deadline && this.terminal.buffer.active.type === 'normal';
    if (!retired() || !active()) return this.cancel(attempt);

    let sent = performance.now();
    // Loss of this response may mean apply and the native resize both ran.
    let applied = await exchange('apply', { transition: token, ...dimensions });
    for (let delay = 32; applied.status === 'rejected' && applied.code === 'TERMINAL_GEOMETRY_NOT_READY';
      delay = nextReadbackDelay(delay)) {
      // Parsing can win the race with the writer recording retirement.
      if (!active() || performance.now() + delay >= deadline) break;
      await wait(delay);
      if (!active()) break;
      sent = performance.now();
      applied = await exchange('apply', { transition: token, ...dimensions });
    }
    if (applied.status === 'rejected') {
      if (applied.code === 'TERMINAL_GEOMETRY_UNCONFIRMED') return 'apply';
      return this.cancel(attempt);
    }
    if (applied.status !== 'accepted' || applied.transition_phase !== 'applying') return 'apply';
    // The Runner authorized apply, even if native did not submit a resize.
    if (applied.native_resize === 'not_started') return this.cancel(attempt, true);
    // V1 cannot qualify settlement when the native submission itself is uncertain.
    if (applied.native_resize === 'uncertain') return 'native-resize';
    const remaining = applied.remaining_ms;
    if (applied.native_resize !== 'submitted' || !Number.isInteger(remaining)
      || !remaining || remaining < 0 || remaining > leaseMs) return 'apply';
    return this.finish(attempt, sent + remaining);
  }

  private async cancel({ token, exchange, live }: Transition, applied = false): Promise<AttemptResult> {
    if (!live()) return 'cancel';
    const reply = await exchange('cancel', { transition: token });
    return (reply.status === 'accepted' && reply.transition_phase === 'cancelled')
      || (!applied && reply.code === 'TERMINAL_GEOMETRY_TRANSITION_INACTIVE') ? 'deferred' : 'cancel';
  }

  private async finish({ exchange, token, target, live }: Transition, deadline: number): Promise<AttemptResult> {
    const active = () => live() && performance.now() < deadline;
    // ConPTY can apply the submitted size asynchronously. Back off within
    // the lease, reserving time for the ordered xterm write and finish.
    for (let delay = 0; active(); delay = nextReadbackDelay(delay)) {
      const budget = deadline - performance.now() - fitAndFinishReserveMs;
      if (budget <= 0 || budget < Math.min(delay, 32)) break;
      if (delay) await wait(Math.min(delay, budget));
      if (!active()) break;
      const status = await exchange('status', { transition: token });
      if (!active()) break;
      if (status.status === 'unknown') continue;
      if (status.status !== 'accepted' || status.transition_phase !== 'applying') break;
      if (!status.native_resize_settled || !matches(status, target)) continue;
      if (!await this.fitParsed(target, deadline, active)) return 'xterm-fit';
      if (!active()) return 'finish';
      const finished = await exchange('finish', { transition: token, rows: target.rows, columns: target.cols });
      return live() && finished.status === 'accepted' && finished.transition_phase === 'finished' ? 'fitted' : 'finish';
    }
    return 'native-readback';
  }

  private async recover({ exchange, token, previous, target, expires }: Transition, live: () => boolean) {
    // The prepare receipt bounds the writer's hold from above. Observe once
    // after that hold instead of querying while recovery cannot be admitted.
    if (!live()) return false;
    if (performance.now() < expires) await wait(expires - performance.now());
    if (!live() || !this.suspended) return false;
    const status = await exchange('status', { transition: token });
    if (status.status !== 'accepted' || status.transition_phase !== 'unconfirmed'
      || !status.native_resize_settled) return false;
    const size = matches(status, target) ? target : matches(status, previous) ? previous : undefined;
    const deadline = performance.now() + leaseMs;
    const active = () => live() && performance.now() < deadline;
    if (!size || !active() || !await this.fitParsed(size, deadline, active) || !active()) return false;
    const recovered = await exchange('recover', { transition: token, rows: size.rows, columns: size.cols });
    return recovered.status === 'accepted' && recovered.transition_phase === 'recovered' && live();
  }

  private fitParsed(size: Size, deadline: number, active: () => boolean) {
    if (size.cols === this.terminal.cols && size.rows === this.terminal.rows)
      return Promise.resolve(active() && this.terminal.buffer.active.type === 'normal');
    return beforeDeadline<boolean>(deadline, resolve => {
      this.terminal.write('', () => {
        if (!active() || this.terminal.buffer.active.type !== 'normal') { resolve(false); return; }
        try {
          this.resize(size.cols, size.rows);
          resolve(this.terminal.cols === size.cols && this.terminal.rows === size.rows);
        } catch { resolve(false); }
      });
    }).catch(() => false);
  }
}

type FitSession = { disposed: boolean; closing?: boolean; running: boolean; pty?: Pty };

export class RunnerGeometry {
  private openingGeometry = false;
  private activeFit?: Promise<void> | 'legacy';
  private get fitting() { return this.activeFit !== undefined; }
  private attached = false;
  private fitTimer?: ReturnType<typeof setTimeout>;
  private fitPending = false;
  private readonly transition?: RunnerGeometryTransition;
  private deferredGeometry = false;
  private geometryObservation?: number;
  private geometryReadiness?: string;

  constructor(private readonly presentation: Pick<RunnerTerminalPresentation,
    'terminal' | 'usesConPty' | 'measuredGeometry' | 'resize' | 'attach'>,
    private readonly control: Pick<RunnerControl, 'snapshot'>,
    private readonly session: () => FitSession,
    private readonly changed: () => void,
    private readonly error: (reason: unknown) => void) {
    if (presentation.usesConPty) this.transition = new RunnerGeometryTransition(presentation.terminal,
      (cols, rows) => presentation.resize(cols, rows));
  }

  private get terminal() { return this.presentation.terminal; }
  get suspension() { return this.transition?.suspension; }

  async duringOpen(open: () => Promise<void>) {
    this.openingGeometry = true;
    try { await open(); }
    finally {
      this.openingGeometry = false;
      this.scheduleFit();
    }
  }

  presentSuspension(notifications: RunnerStatusNotifications, running: boolean) {
    this.transition?.presentSuspension(notifications, running);
  }

  parsedBatch() { this.transition?.parsedBatch(); }

  cancelScheduledFit() {
    clearTimeout(this.fitTimer);
    this.fitTimer = undefined;
    this.fitPending = false;
  }

  dispose() { this.transition?.dispose(); }

  observe() {
    const { state, terminalGeometrySupported, terminalGeometryRecoverySupported, presentationGeneration,
      observationSerial } = this.control.snapshot;
    const readiness = `${state}:${terminalGeometrySupported}:${terminalGeometryRecoverySupported}:${presentationGeneration}`;
    const observationChanged = this.geometryObservation !== observationSerial;
    if (this.fitTimer === undefined
      && (readiness !== this.geometryReadiness || this.deferredGeometry && observationChanged)) this.scheduleFit();
    this.geometryReadiness = readiness;
    this.geometryObservation = observationSerial;
  }

  async fitBeforeInstruction() {
    // ConPTY growth adds empty rows below the cursor. Let the echo use the
    // expanded screen, even if the fit for the tall draft is still running.
    if (!this.transition || !this.attached) return;
    if (this.activeFit) await this.activeFit;
    if (!this.attached || this.suspension) return;
    const size = this.presentation.measuredGeometry();
    if (!size || size.rows <= this.terminal.rows) return;
    this.cancelScheduledFit();
    this.fitAttached(size);
    await this.activeFit;
  }

  private scheduleFit() {
    const { disposed, closing } = this.session();
    if (!this.attached || disposed || closing || this.openingGeometry) return;
    clearTimeout(this.fitTimer);
    this.fitTimer = setTimeout(() => {
      this.fitTimer = undefined;
      if (this.fitting) this.fitPending = true;
      else this.fitAttached();
    }, 60);
  }
  private fitAttached(measured?: Size) {
    const session = this.session();
    if (session.disposed || session.closing || this.openingGeometry || this.fitting) return;
    const size = measured ?? this.presentation.measuredGeometry();
    if (!size) return;
    const sameSize = size.cols === this.terminal.cols && size.rows === this.terminal.rows;
    const pty = session.running ? session.pty : undefined;
    if (!pty) {
      if (!sameSize) this.presentation.resize(size.cols, size.rows);
      return;
    }
    if (sameSize && !this.suspension) { this.deferredGeometry = false; return; }
    if (this.transition) {
      const { state, terminalGeometrySupported, presentationGeneration } = this.control.snapshot;
      if (state !== 'ready' || !terminalGeometrySupported || !presentationGeneration) {
        this.deferredGeometry = true;
        return;
      }
      this.deferredGeometry = false;
      this.activeFit = this.resizeCoordinated(this.transition, pty, presentationGeneration, size);
      return;
    }
    this.activeFit = 'legacy';
    // Finish writes already queued in xterm before changing its geometry.
    this.terminal.write('', () => { void this.resizeAttached(pty); });
  }
  private async resizeCoordinated(transition: RunnerGeometryTransition, pty: Pty, generation: number, size: { cols: number; rows: number }) {
    const observation = this.geometryObservation;
    const live = () => {
      const current = this.session();
      return !current.disposed && !current.closing && current.pty === pty && current.running
        && this.control.snapshot.state === 'ready' && this.control.snapshot.presentationGeneration === generation;
    };
    try {
      const result = await transition.fit(pty.id, generation, size, live,
        !!this.control.snapshot.terminalGeometryRecoverySupported, () => { if (!this.session().disposed) this.changed(); });
      this.deferredGeometry = result === 'deferred';
      this.fitPending ||= result === 'fitted' && (size.cols !== this.terminal.cols || size.rows !== this.terminal.rows)
        || this.deferredGeometry && observation !== this.geometryObservation;
    } finally {
      this.fitFinished();
    }
  }
  private fitFinished() {
    this.activeFit = undefined;
    if (this.fitPending && this.fitTimer === undefined) this.scheduleFit();
    this.fitPending = false;
  }
  private async resizeAttached(pty: Pty) {
    let size: ReturnType<RunnerTerminalPresentation['measuredGeometry']>;
    try {
      const session = this.session();
      if (session.disposed || session.closing || !session.running || session.pty !== pty) return;
      size = this.presentation.measuredGeometry();
      if (!size || size.cols === this.terminal.cols && size.rows === this.terminal.rows) return;
      await pty.resize(size.cols, size.rows);
      const current = this.session();
      if (current.disposed || current.closing || current.pty !== pty) return;
      const { cols, rows } = size;
      // Keep legacy platform fits ordered against local parser writes.
      await new Promise<void>((resolve, reject) => this.terminal.write('', () => {
        try {
          const current = this.session();
          if (!current.disposed && !current.closing && current.pty === pty)
            this.presentation.resize(cols, rows);
          resolve();
        } catch (reason) { reject(reason); }
      }));
    } catch (reason) {
      this.error(reason);
    } finally {
      this.fitFinished();
    }
  }
  attach(container: HTMLElement) {
    const detach = this.presentation.attach(container, () => this.scheduleFit());
    this.attached = true;
    if (this.session().pty) this.scheduleFit();
    else this.fitAttached();
    return () => {
      this.attached = false;
      this.cancelScheduledFit();
      detach();
    };
  }
}
