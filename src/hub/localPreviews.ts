import { directoryGuard, referenceFailure, type ReferenceContext } from './referenceContext';
import { invoke } from '@tauri-apps/api/core';
import { LocalImageResources } from './localImageResources';
import { previewFormat } from './previewCatalog';

export type ArchiveEntry = { name: string; directory: boolean; size: string };
type ArchivePreview = { kind: 'archive'; entries: ArchiveEntry[] };

export type LocalPreview = { kind: 'image'; url: string; path?: string; digest?: string;
  mimeType?: string; byteLength?: number; revision?: string } | { kind: 'text'; text: string; path?: string }
  | { kind: 'pdf'; bytes: Uint8Array<ArrayBuffer>; path?: string } | (ArchivePreview & { path?: string })
  | { kind: 'loading' } | { kind: 'unavailable'; reason: string };
type NativePreview = { path: string } & ({ kind: 'image'; base64: string; mime: string;
  original_digest?: string; original_size?: number }
  | { kind: 'pdf'; base64: string } | ArchivePreview
  | { kind: 'text'; text: string } | { kind: 'unavailable'; reason: string });
// One bounded sequential reader per selection avoids competing decoders and large IPC fan-out.
// Preview bytes have no submission semantics; cancellation invalidates the entry before completion.
export class LocalPreviews<Key = number> {
  private entries = new Map<Key, { value: LocalPreview; release?: () => void }>();
  private images = new LocalImageResources();
  private queue = Promise.resolve();
  private disposed = false;
  get(key: Key) { return this.entries.get(key)?.value; }
  constructor(private readonly changed: (key: Key) => void, private readonly agentReference = false) {}
  load(key: Key, path: string, origin?: ReferenceContext) {
    if (this.disposed || this.entries.has(key)) return;
    const entry: { value: LocalPreview; release?: () => void } = { value: { kind: 'loading' } };
    this.entries.set(key, entry);
    this.changed(key);
    this.queue = this.queue.then(async () => {
      if (this.entries.get(key) !== entry) return;
      try {
        const result = await invoke<NativePreview>('local_file_preview',
          this.agentReference ? { path, agentReference: true, origin: directoryGuard(origin) } : { path });
        if (this.entries.get(key) !== entry || this.disposed) return;
        if (result.kind === 'unavailable') referenceFailure(origin, result.reason);
        if (result.path !== path) throw new Error('Preview source identity mismatch');
        if (result.kind === 'image') {
          const format = previewFormat(path);
          if (format?.category !== 'image' || result.mime !== (format.previewMime ?? format.mime))
            throw new Error('Preview MIME mismatch');
          Object.assign(entry, this.images.acquire(result.base64, result.mime, path, result.original_digest,
            result.original_size));
        } else if (result.kind === 'pdf') {
          if (previewFormat(path)?.category !== 'pdf') throw new Error('Unexpected PDF preview');
          const binary = atob(result.base64);
          const bytes = new Uint8Array(binary.length);
          for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
          entry.value = { kind: 'pdf', bytes, path };
        } else if (result.kind === 'archive') {
          if (previewFormat(path)?.category !== 'archive') throw new Error('Unexpected archive preview');
          entry.value = { kind: 'archive', entries: result.entries, path };
        } else entry.value = result;
      } catch (error) {
        referenceFailure(origin, error);
        if (this.entries.get(key) === entry) entry.value = { kind: 'unavailable', reason: 'unreadable' };
      }
      finally { if (!this.disposed && this.entries.get(key) === entry) this.changed(key); }
    });
  }
  release(key: Key) {
    const entry = this.entries.get(key);
    this.entries.delete(key);
    entry?.release?.();
  }
  dispose() { this.disposed = true; for (const key of this.entries.keys()) this.release(key); }
}
