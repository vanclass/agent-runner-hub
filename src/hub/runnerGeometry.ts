import { invoke } from '@tauri-apps/api/core';
import type { Terminal } from '@xterm/xterm';

type Size = { cols: number; rows: number };
export type GeometrySuspension = 'prepare' | 'apply' | 'native-resize' | 'cancel' | 'native-readback' | 'xterm-fit' | 'finish';
type Result = 'fitted' | 'deferred' | { suspendedAt: GeometrySuspension };
type Reply = {
  status: string;
  code?: string;
  transition?: string;
  transition_phase?: string;
  remaining_ms?: number;
  native_rows?: number;
  native_columns?: number;
  native_resize?: 'submitted' | 'not_started' | 'uncertain';
};
type Retirement = {
  batch: Set<string>;
  parsed: Set<string>;
  check?: () => void;
};

// Runner Local Control v1 bounds the hold to five seconds from preparation.
const leaseMs = 5000;
const isToken = (text: string) => /^[0-9a-f]{32}$/.test(text);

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

  constructor(private readonly terminal: Terminal) {
    terminal.parser.registerOscHandler(6973, text => {
      if (isToken(text)) this.retirement?.batch.add(text);
      return true;
    });
  }

  parsedBatch() {
    const retirement = this.retirement;
    if (!retirement) return;
    for (const token of retirement.batch) retirement.parsed.add(token);
    retirement.batch.clear();
    retirement.check?.();
  }

  async fit(id: string, generation: number, target: Size, live: () => boolean): Promise<Result> {
    const retirement: Retirement = { batch: new Set(), parsed: new Set() };
    this.retirement = retirement;
    const exchange = (operation: string, fields: Record<string, number | string>) =>
      invoke<Reply>('runner_terminal_geometry', {
        id, generation, request: { operation: 'terminal_geometry.' + operation, ...fields },
      });
    const dimensions = { rows: target.rows, columns: target.cols };
    const deadline = performance.now() + leaseMs;
    let transition: string | undefined;
    let cancelSafe = true;
    try {
      const prepared = await exchange('prepare', {
        old_rows: this.terminal.rows, old_columns: this.terminal.cols, ...dimensions,
      });
      if (prepared.code === 'TERMINAL_GEOMETRY_UNCONFIRMED') return { suspendedAt: 'prepare' };
      if (prepared.status !== 'accepted' || prepared.transition_phase !== 'preparing'
        || !prepared.transition || !isToken(prepared.transition)) return 'deferred';
      const token = transition = prepared.transition;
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
          void exchange('apply', { transition: token, ...dimensions }).then(resolve, () => resolve(undefined));
        });
        if (!applied) return { suspendedAt: 'apply' };
        if (applied.status === 'rejected') {
          cancelSafe = true;
          if (applied.code === 'TERMINAL_GEOMETRY_NOT_READY') continue;
          return applied.code === 'TERMINAL_GEOMETRY_UNCONFIRMED' ? { suspendedAt: 'apply' } : 'deferred';
        }
        if (applied.status !== 'accepted' || applied.transition_phase !== 'applying') return { suspendedAt: 'apply' };
        if (applied.native_resize === 'not_started') {
          // Authorization is already live. Confirm cancellation before allowing another fit.
          if (!live()) return { suspendedAt: 'cancel' };
          const cancelled = await exchange('cancel', { transition }).catch(() => undefined);
          return cancelled?.status === 'accepted' && cancelled.transition_phase === 'cancelled'
            ? 'deferred' : { suspendedAt: 'cancel' };
        }
        const remaining = applied.remaining_ms;
        if ((applied.native_resize !== 'submitted' && applied.native_resize !== 'uncertain') || !Number.isInteger(remaining)
          || !remaining || remaining < 0 || remaining > leaseMs) return { suspendedAt: 'native-resize' };
        return await this.finish(exchange, transition, target, sent + remaining, live);
      }
      return 'deferred';
    } catch {
      return cancelSafe ? 'deferred' : { suspendedAt: 'apply' };
    } finally {
      this.retirement = undefined;
      if (transition && cancelSafe && live()) {
        await exchange('cancel', { transition }).catch(() => {});
      }
    }
  }

  private async finish(
    exchange: (operation: string, fields: Record<string, number | string>) => Promise<Reply>,
    transition: string, size: Size, deadline: number, live: () => boolean,
  ): Promise<Result> {
    const active = () => live() && performance.now() < deadline;
    while (active()) {
      const status = await exchange('status', { transition }).catch(() => undefined);
      if (status?.status !== 'accepted' || status.transition_phase !== 'applying') break;
      if (status.native_rows !== size.rows || status.native_columns !== size.cols) continue;
      if (!active()) break;
      const fitted = await beforeDeadline<boolean>(deadline, resolve => {
        this.terminal.write('', () => {
          if (!active()) { resolve(false); return; }
          try {
            this.terminal.resize(size.cols, size.rows);
            resolve(true);
          } catch { resolve(false); }
        });
      }).catch(() => undefined);
      if (!fitted) return { suspendedAt: 'xterm-fit' };
      if (!active()) return { suspendedAt: 'finish' };
      const finished = await exchange('finish', { transition, rows: size.rows, columns: size.cols }).catch(() => undefined);
      return finished?.status === 'accepted' && finished.transition_phase === 'finished'
        ? 'fitted' : { suspendedAt: 'finish' };
    }
    return { suspendedAt: 'native-readback' };
  }
}
