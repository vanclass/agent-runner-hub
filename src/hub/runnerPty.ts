import { Channel } from '@tauri-apps/api/core';
import type { Pty, PtyExit, PtyOutput, PtyProvenance, PtyRequest } from '../../.project-config/managed/web-app-desktop/terminal/bridge';
import { sessionInvoke, type Member, type Binding, type NativeReceipt } from './hubAttachment';

type Event = { id: string } & (
  | { type: 'output'; sequence: number; bytes: number[]; provenance?: PtyProvenance; cols: number; rows: number }
  | { type: 'caughtUp'; cols: number; rows: number }
  | { type: 'draining' }
  | { type: 'control'; update: unknown; receipt?: boolean; admissions?: NativeReceipt[] }
  | ({ type: 'exit' } & PtyExit));
export type Replay = {
  resize(cols: number, rows: number): void;
  gap(first: number, last: number): void;
};

export async function connectPty(request: PtyRequest, binding: Binding, existing: Member | undefined,
  output: PtyOutput, exit: (event: PtyExit) => void, error: (reason: unknown) => void,
  control: (id: string, update: unknown) => void, replay: Replay, draining: () => void): Promise<Pty> {
  const channel = new Channel<Event>();
  let cursor = 0, exited = false, settled = false, replaying = !!existing;
  let opening = true;
  let boundId = existing?.id;
  let releaseControl: (() => void) | undefined;
  let ready!: () => void;
  let failed!: (reason: unknown) => void;
  const caughtUp = new Promise<void>((resolve, reject) => { ready = resolve; failed = reject; });
  const deliveryError = (reason: unknown) => {
    if (replaying) failed(reason);
    if (!exited) error(reason);
  };
  channel.onmessage = event => {
    if (exited || boundId && event.id !== boundId) return;
    const { id } = event;
    const parsed = (sequence: number) => {
      void sessionInvoke('pty_ack', { id, sequence }).catch(deliveryError);
    };
    try {
      switch (event.type) {
        case 'draining':
          draining();
          break;
        case 'exit':
          exited = true;
          settled = event.settled;
          exit(event);
          if (settled) void sessionInvoke('pty_release', { id }).catch(error);
          ready();
          break;
        case 'control':
          if (existing && event.admissions) existing.receipts = event.admissions;
          control(id, event.update);
          if (event.receipt) {
            // Until the session has its handle, bound early control delivery
            // to one message. The independent terminal cursor keeps advancing.
            if (opening) releaseControl = () => parsed(0);
            else parsed(0);
          }
          break;
        case 'caughtUp':
          replay.resize(event.cols, event.rows);
          replaying = false;
          ready();
          break;
        case 'output':
          if (event.sequence <= cursor) return;
          if (event.sequence > cursor + 1) replay.gap(cursor + 1, event.sequence - 1);
          if (replaying) replay.resize(event.cols, event.rows);
          cursor = event.sequence;
          output(new Uint8Array(event.bytes), () => parsed(event.sequence), event.provenance);
      }
    } catch (reason) { deliveryError(reason); }
  };
  let id: string;
  if (existing) {
    id = existing.id;
    await Promise.all([sessionInvoke('pty_attach', { id, onEvent: channel }), caughtUp]);
  } else {
    id = await sessionInvoke<string>('pty_open', { request, binding, onEvent: channel });
  }
  boundId = id;
  opening = false;
  releaseControl?.();
  let input = Promise.resolve();
  let closing: Promise<boolean> | undefined;
  return { id,
    write(bytes) {
      const sent = input.then(() => sessionInvoke<void>('pty_write', { id, bytes: Array.from(bytes) }));
      input = sent.catch(() => {});
      return sent;
    },
    resize: (cols, rows) => exited ? Promise.resolve() : sessionInvoke('pty_resize', { id, cols, rows }),
    close: () => settled ? Promise.resolve(true) : closing ??= sessionInvoke<boolean>('pty_close', { id, exited })
      .then(verified => settled ||= verified === true).finally(() => { closing = undefined; }),
  };
}
