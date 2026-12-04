import { Channel, invoke } from '@tauri-apps/api/core';

export type PtyRequest = {
  program?: string; args?: string[]; cwd?: string; env?: Record<string, string>;
  runnerLocation?: string;
  cols: number; rows: number;
};
export type PtyExit = { id: string; code: number | null; error: string | null;
  settled: boolean; terminationError?: string };
export type PtyProvenance = { streamId: string; workspace: string };
export type PtyOutput = (bytes: Uint8Array, consumed: () => void, provenance?: PtyProvenance) => void;
type PtyEvent = ({ type: 'output'; id: string; sequence: number; bytes: number[]; provenance?: PtyProvenance })
  | { type: 'control'; id: string; update: unknown }
  | ({ type: 'exit' } & PtyExit);
export type Pty = {
  id: string;
  write(bytes: Uint8Array): Promise<void>;
  resize(cols: number, rows: number): Promise<void>;
  close(): Promise<boolean>;
};

export async function openPty(request: PtyRequest, output: PtyOutput,
  exit: (event: PtyExit) => void, error: (reason: unknown) => void,
  control?: (id: string, update: unknown) => void): Promise<Pty> {
  let exited = false, settled = false;
  const channel = new Channel<PtyEvent>();
  channel.onmessage = event => {
    if (event.type === 'exit') { exited = true; settled ||= event.settled === true; exit(event); return; }
    if (event.type === 'control') { if (!exited) control?.(event.id, event.update); return; }
    // Acknowledge after xterm consumes this batch; the Rust reader bounds queued output.
    try { output(new Uint8Array(event.bytes), () => {
      void invoke('pty_ack', { id: event.id, sequence: event.sequence }).catch(reason => { if (!exited) error(reason); });
    }, event.provenance); } catch (reason) {
      error(reason);
      void invoke('pty_close', { id: event.id }).catch(error);
    }
  };
  const id = await invoke<string>('pty_open', { request, onEvent: channel });
  let input: Promise<void> = Promise.resolve();
  let closing: Promise<boolean> | undefined;
  return { id,
    write(bytes) {
      const sent = input.then(() => invoke<void>('pty_write', { id, bytes: Array.from(bytes) }));
      input = sent.catch(() => {});
      return sent;
    },
    resize: (cols, rows) => exited ? Promise.resolve() : invoke('pty_resize', { id, cols, rows }),
    close: () => settled ? Promise.resolve(true) : closing ??= invoke<boolean>('pty_close', { id })
      .then(verified => settled ||= verified === true).finally(() => { closing = undefined; }),
  };
}
