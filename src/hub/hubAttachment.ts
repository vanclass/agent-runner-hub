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
type ImageEdit = { json: string; images: string[] };
type Edit = string | ImageEdit;
type Attachment = { epoch: number; sessions: Member[]; edits: Record<string, [number, Edit]> };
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

// Composer projections include immutable base64 strings, also in pending
// submissions. Keep those strings by reference between writes, in JSON traversal order.
function project(key: string, data: unknown): Edit {
  const composer = data as { references?: unknown[]; inputs?: unknown[]; recovery?: { drafts?: unknown[] } } | undefined;
  if ((key !== 'entry' && !key.startsWith('tab:')) ||
      !(composer?.references?.length || composer?.inputs?.length || composer?.recovery?.drafts?.length))
    return JSON.stringify(data) ?? '';
  const images: string[] = [];
  const json = JSON.stringify(data, (name, value) => {
    if (name !== 'imageData' || typeof value !== 'string') return value;
    images.push(value);
    return '';
  }) ?? '';
  return images.length ? { json, images } : json;
}

function read(edit: Edit) {
  if (typeof edit === 'string') return JSON.parse(edit);
  let next = 0;
  return JSON.parse(edit.json, (name, value) =>
    name === 'imageData' && value === '' ? edit.images[next++] : value);
}

function sameEdit(previous: Edit, next: Edit) {
  if (typeof next === 'string') return previous === next;
  if (typeof previous === 'string') return previous.includes('"imageData":') && previous === wire(next);
  return previous.json === next.json && previous.images.length === next.images.length
    && previous.images.every((image, i) => image === next.images[i]);
}

function wire(edit: Edit) {
  return typeof edit === 'string' ? edit : JSON.stringify(read(edit));
}

export function retained<T>(key: string): T | undefined {
  const edit = current?.edits[key];
  return edit?.[1] ? read(edit[1]) as T : undefined;
}

const pending = new Map<string, Promise<void>>();
export function checkpoint(key: string, data: unknown) {
  if (!current) return Promise.resolve();
  const value = project(key, data);
  const latest = current.edits[key];
  if (latest && sameEdit(latest[1], value)) {
    // Compact native JSON on the first unchanged projection after adoption.
    if (typeof latest[1] === 'string' && typeof value !== 'string') latest[1] = value;
    return pending.get(key) ?? Promise.resolve();
  }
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
        await sessionInvoke<void>('hub_checkpoint', { key, revision: edit[0], value: wire(edit[1]) });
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
