import { invoke } from '@tauri-apps/api/core';
import { referenceKey } from './agentReferences';
import { directoryGuard, referenceFailure, type ReferenceContext } from './referenceContext';
import type { LocalPreview } from './localPreviews';
import { previewFormat } from './previewCatalog';
import { Preview, trimPreviews } from './runnerImageCache';

const resources = new Map<string, ReferenceImage>();
const pending = new Set<ReferenceImage>();
let reading: ReferenceImage | undefined;

// One ordinary native decode at a time, shared by active readers. Prefer a
// waiting viewer and drop queued work as soon as its last placement hides.
function readNext() {
  if (reading) return;
  const item = [...pending].find(candidate => candidate.preview.pinned) ?? pending.values().next().value;
  if (!item) return;
  pending.delete(item);
  reading = item;
  void item.read().finally(() => {
    reading = undefined;
    item.prune();
    readNext();
  });
}

class ReferenceImage {
  private readonly listeners = new Set<() => void>();
  private visible = 0;
  private revision?: string;
  value?: LocalPreview;
  readonly preview = new Preview(() => this.visible ? 'required' : this.listeners.size ? 'offscreen' : 'inactive',
    () => {
      this.revision = undefined;
      this.update(undefined);
      this.prune();
    });

  constructor(private readonly key: string, private readonly path: string, private readonly origin?: ReferenceContext) {}

  subscribe(notify: () => void) {
    this.listeners.add(notify);
    return () => {
      this.listeners.delete(notify);
      this.prune();
    };
  }

  show(viewer: boolean) {
    const check = viewer || this.visible === 0;
    this.visible++;
    const unpin = viewer ? this.preview.pin() : undefined;
    if (!viewer) this.preview.touch();
    if (check && reading !== this) {
      pending.add(this);
      readNext();
    }
    return () => {
      this.visible--;
      if (!this.visible) pending.delete(this);
      if (unpin) unpin();
      else trimPreviews();
      this.prune();
    };
  }

  async read() {
    if (!this.preview.url) this.update({ kind: 'loading' });
    try {
      const format = previewFormat(this.path);
      const mime = format?.previewMime ?? format?.mime;
      if (format?.category !== 'image' || !mime) throw 'unsupported';

      const bytes = await invoke<ArrayBuffer>('agent_reference_image', {
        path: this.path, knownRevision: this.revision, origin: directoryGuard(this.origin),
      });
      if (!this.visible) return;
      if (!(bytes instanceof ArrayBuffer)) throw 'decoding';
      if (!bytes.byteLength && this.preview.url && this.revision) return;
      const trailer = new DataView(bytes);
      const revisionOffset = bytes.byteLength - 8;
      const length = revisionOffset - (format.previewMime ? 4 : 0);
      if (length <= 0) throw 'decoding';
      const revision = trailer.getBigUint64(revisionOffset, true);
      const byteLength = format.previewMime ? trailer.getUint32(length, true) : length;
      this.preview.publish(new Blob([new Uint8Array(bytes, 0, length)], { type: mime }));
      this.revision = revision ? revision.toString(16) : undefined;
      this.update({ kind: 'image', url: this.preview.url!, path: this.path,
        revision: this.revision, byteLength });
    } catch (error) {
      referenceFailure(this.origin, error);
      if (!this.visible) return;
      this.preview.release();
      this.revision = undefined;
      this.update({ kind: 'unavailable', reason: typeof error === 'string' ? error : 'unreadable' });
    }
  }

  prune() {
    if (!this.visible && !this.listeners.size && !this.preview.url && reading !== this)
      resources.delete(this.key);
  }

  private update(value: LocalPreview | undefined) {
    this.value = value;
    this.listeners.forEach(notify => notify());
  }
}

function resource(path: string, origin?: ReferenceContext) {
  const key = referenceKey(path, origin);
  let item = resources.get(key);
  if (!item) resources.set(key, item = new ReferenceImage(key, path, origin));
  return item;
}

export async function exportReferenceImage(path: string, signal: AbortSignal) {
  const item = resource(path);
  if (item.preview.data) return item.preview.data;
  const hide = item.show(true);
  let unsubscribe: (() => void) | undefined;
  let done!: () => void;
  try {
    await new Promise<void>(resolve => {
      done = resolve;
      const check = () => {
        if (signal.aborted || item.preview.data || item.value?.kind === 'unavailable' && !pending.has(item))
          resolve();
      };
      unsubscribe = item.subscribe(check);
      signal.addEventListener('abort', done);
      check();
    });
    return item.preview.data;
  } finally {
    signal.removeEventListener('abort', done);
    unsubscribe?.();
    hide();
  }
}

export function readReferenceImage(path: string, origin?: ReferenceContext) {
  return resources.get(referenceKey(path, origin))?.value;
}

export function subscribeReferenceImage(path: string, notify: () => void, origin?: ReferenceContext) {
  return resource(path, origin).subscribe(notify);
}

export function showReferenceImage(path: string, viewer = false, origin?: ReferenceContext) {
  return resource(path, origin).show(viewer);
}
