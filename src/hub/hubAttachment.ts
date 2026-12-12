import { invoke, isTauri } from '@tauri-apps/api/core';

export type Binding = { tab?: string; standby?: string };
export type NativeReceipt = { ticket: string; operation: string; id: number; generation: number;
  connection: number; outcome?: string };
export type Member = {
  receipts?: NativeReceipt[];
  id: string;
  binding: Binding & { root: string };
  state: 'opening' | 'live' | 'closing' | 'exited';
  high: number;
};
type Attachment = { epoch: number; sessions: Member[]; edits: Record<string, [number, string]> };
let current: Attachment | undefined;

export async function attachHub() {
  if (!isTauri()) return;
  const attachment = await invoke<Attachment>('hub_attach');
  if (!attachment?.epoch || !Array.isArray(attachment.sessions)) throw Error('Runner membership unavailable');
  current = attachment;
  Object.defineProperty(window, '__HUB_EPOCH__', { value: current.epoch });
  window.addEventListener('pagehide', () => {
    current = undefined;
    void invoke('hub_detach', { epoch: attachment.epoch }).catch(console.error);
  }, { once: true });
}

export function sessionInvoke<T>(command: string, args?: Record<string, unknown>) {
  return invoke<T>(command, { ...args, epoch: current?.epoch });
}

export function inventory() { return current?.sessions ?? []; }

// Installed only after attachment and replay settle and React commits the workspace.
export function reportRendering(workspace: HTMLElement) {
  const host = window as Window & { __HUB_RENDER__?: (probe: number) => void };
  if (!current || !('__HUB_RENDER__' in host)) return;
  const check = (probe: number) => {
    const report = () => {
      if (host.__HUB_RENDER__ !== check || !current || !workspace.isConnected) return;
      const sidebar = workspace.querySelector<HTMLElement>('.sidebar');
      if (!sidebar?.offsetHeight || !workspace.offsetWidth || !workspace.offsetHeight
        || getComputedStyle(workspace).visibility !== 'visible') return;
      void sessionInvoke('hub_rendered', { probe }).catch(console.error);
    };
    // Hidden controllers can suspend animation frames. Verify layout without
    // forcing a window out of the tray. Visible views must cross a paint.
    if (document.hidden) report();
    else requestAnimationFrame(() => requestAnimationFrame(report));
  };
  host.__HUB_RENDER__ = check;
  check(0);
  return () => { host.__HUB_RENDER__ = undefined; };
}

export function retained<T>(key: string): T | undefined {
  const edit = current?.edits[key];
  return edit?.[1] ? JSON.parse(edit[1]) as T : undefined;
}

const pending = new Map<string, Promise<void>>();
export function checkpoint(key: string, data: unknown) {
  if (!current) return Promise.resolve();
  const value = JSON.stringify(data) ?? '';
  const latest = current.edits[key];
  if (latest?.[1] === value) return pending.get(key) ?? Promise.resolve();
  const state = current;
  const revision = (latest?.[0] ?? 0) + 1;
  state.edits[key] = [revision, value];
  const writing = pending.get(key);
  if (writing) return writing;

  // One in-flight write and one latest value per editor. A dispatch waiting
  // for its checkpoint also waits for any edit that supersedes that value.
  const flush = async () => {
    let acknowledged = latest;
    try {
      while (current === state && state.edits[key] !== acknowledged) {
        const edit = state.edits[key];
        await sessionInvoke<void>('hub_checkpoint', { key, revision: edit[0], value: edit[1] });
        acknowledged = edit;
      }
    } catch (reason) {
      if (acknowledged) state.edits[key] = acknowledged;
      else delete state.edits[key];
      throw reason;
    } finally {
      pending.delete(key);
    }
  };
  const sent = flush();
  pending.set(key, sent);
  void sent.catch(console.error);
  return sent;
}
