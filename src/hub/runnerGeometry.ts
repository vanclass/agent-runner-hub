import { invoke } from '@tauri-apps/api/core';
import type { Terminal } from '@xterm/xterm';

type Size = { cols: number; rows: number };
type Exchange = (operation: string, fields: Record<string, number | string>) => Promise<Reply>;
type Transition = {
  token: string;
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
const isToken = (text: string) => /^[0-9a-f]{32}$/.test(text);
const matches = (reply: Reply, size: Size) => reply.native_rows === size.rows && reply.native_columns === size.cols;

function beforeDeadline<T>(deadline: number, subscribe: (resolve: (value: T) => void) => void) {
  return new Promise<T | undefined>(resolve => {
    const timeout = setTimeout(() => resolve(undefined), Math.max(0, Math.ceil(deadline - performance.now())));
    subscribe(value => {
      clearTimeout(timeout);
      resolve(value);
    });
  });
}

// One transition on the retained terminal. RunnerSession serializes and coalesces fits.
export class RunnerGeometry {
  private retirement?: Retirement;
  private readonly marker;
  private suspended?: { stage: GeometrySuspension; transition?: Transition };
  get suspendedAt() { return this.suspended?.stage; }
  get suspension() { return this.suspended; }

  constructor(private readonly terminal: Terminal) {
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
    if (this.suspended) return 'suspended';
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
      ? { token, previous, target, exchange, live } : undefined;
    const result = prepared.code === 'TERMINAL_GEOMETRY_UNCONFIRMED' ? 'prepare'
      : transition && live() ? await this.apply(transition, retirement, deadline) : 'deferred';
    if (this.retirement !== retirement) return 'deferred';
    this.retirement = undefined;
    if (result === 'fitted' || result === 'deferred') return result;

    const suspended = this.suspended = { stage: result, transition };
    changed();
    if (recoverySupported && transition && await this.recover(transition) && this.suspended === suspended && live()) {
      this.suspended = undefined;
      changed();
      return 'fitted';
    }
    return 'suspended';
  }

  private async apply(attempt: Transition, retirement: Retirement, deadline: number): Promise<AttemptResult> {
    const { token, target, exchange, live } = attempt;
    const dimensions = { rows: target.rows, columns: target.cols };
    let cancelSafe = true;
    try {
      const retired = () => retirement.parsed.has(token);
      if (!retired()) {
        await beforeDeadline<boolean>(deadline, resolve => {
          retirement.check = () => { if (retired()) resolve(true); };
        });
      }
      while (retired() && live() && performance.now() < deadline) {
        const sent = performance.now();
        // Loss of this response may mean apply and the native resize both ran.
        cancelSafe = false;
        const applied = await beforeDeadline<Reply | undefined>(deadline, resolve => {
          void exchange('apply', { transition: token, ...dimensions }).then(resolve);
        });
        if (!applied) return 'apply';
        if (applied.status === 'rejected') {
          cancelSafe = true;
          if (applied.code === 'TERMINAL_GEOMETRY_NOT_READY') continue;
          return applied.code === 'TERMINAL_GEOMETRY_UNCONFIRMED' ? 'apply' : 'deferred';
        }
        if (applied.status !== 'accepted' || applied.transition_phase !== 'applying') return 'apply';
        if (applied.native_resize === 'not_started') {
          // Authorization is already live. Confirm cancellation before allowing another fit.
          if (!live()) return 'cancel';
          const cancelled = await exchange('cancel', { transition: token });
          return cancelled.status === 'accepted' && cancelled.transition_phase === 'cancelled' ? 'deferred' : 'cancel';
        }
        const remaining = applied.remaining_ms;
        if ((applied.native_resize !== 'submitted' && applied.native_resize !== 'uncertain') || !Number.isInteger(remaining)
          || !remaining || remaining < 0 || remaining > leaseMs) return 'native-resize';
        return await this.finish(attempt, sent + remaining);
      }
      return 'deferred';
    } finally {
      if (cancelSafe && live()) await exchange('cancel', { transition: token });
    }
  }

  private async finish({ exchange, token, target, live }: Transition, deadline: number): Promise<AttemptResult> {
    const active = () => live() && performance.now() < deadline;
    while (active()) {
      const status = await exchange('status', { transition: token });
      if (status.status !== 'accepted' || status.transition_phase !== 'applying') break;
      if (!status.native_resize_settled || !matches(status, target)) continue;
      if (!active()) break;
      if (!await this.fitParsed(target, deadline, active)) return 'xterm-fit';
      if (!active()) return 'finish';
      const finished = await exchange('finish', { transition: token, rows: target.rows, columns: target.cols });
      return finished.status === 'accepted' && finished.transition_phase === 'finished' ? 'fitted' : 'finish';
    }
    return 'native-readback';
  }

  private async recover({ exchange, token, previous, target, live }: Transition) {
    // Observe only the unsettled operation, including the short interval while
    // Runner's writer moves an expired apply to unconfirmed.
    const deadline = performance.now() + leaseMs;
    const active = () => live() && performance.now() < deadline;
    while (active()) {
      const status = await exchange('status', { transition: token });
      if (status.status === 'accepted' && status.transition_phase === 'unconfirmed' && status.native_resize_settled) {
        const size = matches(status, target) ? target : matches(status, previous) ? previous : undefined;
        if (size && active() && await this.fitParsed(size, deadline, active) && active()) {
          const recovered = await exchange('recover', { transition: token, rows: size.rows, columns: size.cols });
          return recovered.status === 'accepted' && recovered.transition_phase === 'recovered';
        }
        return false;
      }
      if (status.status !== 'accepted' && status.code !== 'TERMINAL_GEOMETRY_TRANSITION_INACTIVE') break;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    return false;
  }

  private fitParsed(size: Size, deadline: number, active: () => boolean) {
    return beforeDeadline<boolean>(deadline, resolve => {
      this.terminal.write('', () => {
        if (!active() || this.terminal.buffer.active.type !== 'normal') { resolve(false); return; }
        try {
          this.terminal.resize(size.cols, size.rows);
          resolve(this.terminal.cols === size.cols && this.terminal.rows === size.rows);
        } catch { resolve(false); }
      });
    }).catch(() => false);
  }
}
