import { msg, errorText, type HubText } from './i18n';
import { invoke } from '@tauri-apps/api/core';

export type GeneratedImage = { imageId: string; sourceSequence: number; outputIndex: number;
  source: string; mimeType: string; byteLength: number; sha256: string; width: number; height: number };
type Verified = { image: GeneratedImage; bytes: number[] };
type Inventory = { images: GeneratedImage[]; incomplete: { detail: string } | null };
type State = 'loading' | 'available' | 'empty' | 'unsupported' | 'unavailable' | 'failed';
type Resource = {
  image: GeneratedImage;
  state: 'idle' | 'reading' | 'ready' | 'evicted' | 'failed' | 'unavailable';
  detail?: HubText;
  url?: string;
  enlarged?: boolean;
  changed: () => void;
};
const previews = new Set<Resource>();
const waitingForRead = new Set<() => void>();
let reads = 0;
// Bound Blob memory and IPC reads across tabs.
const imagePolicy = Object.freeze({ cacheBytes: 64 * 1024 * 1024, cacheEntries: 8,
  concurrentReads: 2 });
const same = (a: GeneratedImage, b: GeneratedImage) => a.imageId === b.imageId && a.sha256 === b.sha256
  && a.byteLength === b.byteLength && a.width === b.width && a.height === b.height
  && a.sourceSequence === b.sourceSequence && a.outputIndex === b.outputIndex && a.source === b.source && a.mimeType === b.mimeType;
function release(item: Resource) {
  if (item.url) URL.revokeObjectURL(item.url);
  item.url = undefined;
  previews.delete(item);
}
function retain(item: Resource, url: string) {
  release(item);
  while (previews.size >= imagePolicy.cacheEntries ||
    [...previews].reduce((sum, entry) => sum + entry.image.byteLength, item.image.byteLength) > imagePolicy.cacheBytes) {
    const oldest = [...previews].find(entry => !entry.enlarged) ?? previews.values().next().value!;
    release(oldest);
    oldest.state = 'evicted';
    oldest.changed();
  }
  item.url = url;
  item.state = 'ready';
  previews.add(item);
}
export class RunnerImages {
  private discovery: State = 'loading';
  private diagnostic: HubText = msg('runtime.images.waiting');
  warning?: HubText;
  private readonly resources = new Map<string, Resource>();
  private readonly placements = new Map<string, number>();
  private readonly visible = new Set<string>();
  private scheduled = false;
  selectedId?: string;
  private id?: string;
  private stopped = false;
  private active = false;
  private supported = false;
  private ready = false;
  private blocked = false;
  private working = false;
  private listing?: Promise<void>;
  private dirty = true;
  private inventoryRevision = 0;
  constructor(private readonly changed: () => void) {}
  start(id: string) { this.id = id; }

  private clear() {
    waitingForRead.delete(this.tick);
    for (const item of this.resources.values()) release(item);
    this.resources.clear();
    this.warning = this.selectedId = undefined;
  }

  invalidate() {
    this.inventoryRevision++;
    this.dirty = true;
    this.clear();
  }

  receive(payload: Record<string, unknown>) {
    if (this.stopped || !this.ready || !this.supported || !Array.isArray(payload.images)) return;
    this.inventoryRevision++;
    this.applyInventory(payload as Inventory);
    this.tick();
  }

  get items() {
    return [...this.resources.values()].map(item => item.image).filter(image => !this.placements.has(image.imageId));
  }
  get discovering() { return this.working; }
  get placed() { return this.placements.size > 0; }
  get selected() { return this.selectedId ? this.resources.get(this.selectedId) : undefined; }
  get preview() { return this.selected?.url ? this.selected : undefined; }
  get busy() { return this.working || this.selected?.state === 'reading'; }
  get canRefresh() { return this.ready && this.supported && !this.busy; }
  get state(): State {
    const item = this.selected;
    if (this.discovery !== 'available' || !item) return this.discovery;
    if (item.state === 'failed' || item.state === 'unavailable') return item.state;
    if (item.state === 'reading') return 'loading';
    if (item.state === 'evicted') return 'unavailable';
    return item.url ? 'available' : 'loading';
  }
  get detail() {
    if (this.selected?.state === 'evicted') return msg('images.evicted');
    if (this.discovery !== 'available') return this.diagnostic;
    return this.selected?.detail ?? msg(this.preview ? 'runtime.images.verified' : 'runtime.images.waitingRead');
  }

  place(id: string) {
    this.placements.set(id, (this.placements.get(id) ?? 0) + 1);
    if (this.selectedId === id) this.selectedId = this.items[0]?.imageId;
    this.schedule();
    return () => {
      const count = this.placements.get(id)!;
      if (count > 1) this.placements.set(id, count - 1);
      else {
        this.placements.delete(id);
        this.retire(id);
        this.selectedId ??= this.items[0]?.imageId;
      }
      this.schedule();
    };
  }

  // Page pruning can occur during projection. Publish after that pass.
  private schedule() {
    if (this.scheduled) return;
    this.scheduled = true;
    queueMicrotask(() => {
      this.scheduled = false;
      if (!this.stopped) { this.tick(); this.changed(); }
    });
  }

  private retire(id: string) {
    const item = this.resources.get(id);
    if (!item) return;
    release(item);
    this.resources.set(id, { image: item.image, state: 'idle', changed: this.changed });
  }

  focus(id: string, url: string) {
    const item = this.resources.get(id);
    if (item?.url !== url) return;
    item.enlarged = true;
    return () => { item.enlarged = false; };
  }

  resource(id: string) { return this.resources.get(id); }
  show(id: string) {
    this.visible.add(id);
    const item = this.resource(id);
    if (item?.state === 'evicted') item.state = 'idle';
    this.tick();
    return () => { this.visible.delete(id); };
  }
  mount() {
    this.active = true;
    if (this.selected?.state === 'evicted') this.selected.state = 'idle';
    this.tick();
    return () => { this.active = false; waitingForRead.delete(this.tick); };
  }
  observe(supported: boolean, ready: boolean, blocked: boolean) {
    this.supported = supported; this.ready = ready; this.blocked = blocked;
    if (!ready || !supported) {
      if (this.resources.size || !this.dirty) this.invalidate();
      this.discovery = !ready ? 'unavailable' : 'unsupported';
      this.diagnostic = !ready ? msg('runtime.images.connectionUnavailable') : msg('runtime.images.unsupported');
      return;
    }
    this.tick();
  }

  private readonly tick = () => {
    waitingForRead.delete(this.tick);
    if (this.stopped || !this.active || !this.id || !this.ready || !this.supported || this.blocked || this.working) return;
    if (this.dirty) { void this.refresh(); return; }
    for (const id of [this.selectedId, ...this.visible]) {
      if (!id || id !== this.selectedId && !this.placements.has(id)) continue;
      const item = this.resources.get(id);
      if (item?.state !== 'idle') continue;
      if (reads >= imagePolicy.concurrentReads) {
        waitingForRead.add(this.tick);
        return;
      }
      void this.load(this.id, item);
    }
  };

  select(id: string) {
    if (id === this.selectedId || !this.items.some(image => image.imageId === id)) return;
    if (this.selectedId) this.retire(this.selectedId);
    this.selectedId = id;
    this.retry(id);
  }
  retry(id: string) {
    const item = this.resource(id);
    if (!item) { void this.refresh(); return; }
    if (item.state !== 'reading') {
      item.state = 'idle';
      item.detail = undefined;
      this.tick();
      this.changed();
    }
  }

  refresh(manual = false) {
    if (this.listing) return this.listing;
    if (this.working) return Promise.resolve();
    return this.listing = this.discover(manual).finally(() => {
      this.listing = undefined;
      this.tick();
      this.changed();
    });
  }
  private async discover(manual: boolean) {
    const id = this.id;
    const revision = this.inventoryRevision;
    if (this.stopped || !id || !this.ready || !this.supported || this.working) return;
    this.dirty = false;
    this.working = true; this.discovery = 'loading'; this.diagnostic = msg('runtime.images.discovering');
    this.changed();
    let applied = false;
    try {
      const inventory = await invoke<Inventory>('runner_images_list', { id });
      if (!this.stopped && this.id === id && this.ready && this.supported
        && revision === this.inventoryRevision) {
        this.applyInventory(inventory);
        applied = true;
      }
    } catch (reason) {
      if (revision === this.inventoryRevision) {
        this.clear();
        this.discovery = (reason as { state?: string })?.state === 'unavailable' ? 'unavailable' : 'failed';
        this.diagnostic = this.failureDetail(reason);
      }
    } finally { this.working = false; }
    if (applied && manual && this.selected && this.selected.state !== 'reading') this.selected.state = 'idle';
  }
  private applyInventory(inventory: Inventory) {
    this.dirty = false;
    const items = inventory.images;
    this.warning = inventory.incomplete ? msg('runtime.images.incomplete', { diagnostic: inventory.incomplete.detail }) : undefined;
    const previous = this.selectedId;
    const hadItems = !!this.resources.size;
    const old = new Map(this.resources);
    this.resources.clear();
    for (const image of items) {
      const item = old.get(image.imageId);
      if (item && same(item.image, image)) {
        this.resources.set(image.imageId, item);
        old.delete(image.imageId);
      } else {
        this.resources.set(image.imageId, { image, state: 'idle', changed: this.changed });
        if (hadItems && !this.placements.has(image.imageId)) this.selectedId = image.imageId;
      }
    }
    for (const item of old.values()) release(item);
    if (!this.selected) this.selectedId = this.items[0]?.imageId;
    if (previous && previous !== this.selectedId) this.retire(previous);
    this.discovery = items.length ? 'available' : inventory.incomplete ? 'unavailable' : 'empty';
    this.diagnostic = msg(items.length ? 'runtime.images.previews' : 'runtime.images.empty');
  }

  private async load(id: string, item: Resource) {
    const selected = item.image;
    item.state = 'reading';
    item.detail = msg('runtime.images.retrieving');
    reads++;
    try {
      const verified = await invoke<Verified>('runner_image_read', { id, imageId: selected.imageId });
      if (this.resource(selected.imageId) !== item || this.id !== id) return;
      if (!same(verified.image, selected) || verified.bytes.length !== selected.byteLength
        || !['image/png', 'image/gif'].includes(selected.mimeType))
        throw { state: 'failed', detail: msg('runtime.images.mismatch') };
      const url = URL.createObjectURL(new Blob([new Uint8Array(verified.bytes)], { type: selected.mimeType }));
      retain(item, url);
      item.detail = undefined;
    } catch (reason) {
      if (this.resource(selected.imageId) === item) {
        release(item);
        item.state = (reason as { state?: string })?.state === 'unavailable' ? 'unavailable' : 'failed';
        item.detail = this.failureDetail(reason);
      }
    } finally {
      reads--;
      if (!this.stopped) this.changed();
      for (const resume of [...waitingForRead]) {
        if (reads >= imagePolicy.concurrentReads) break;
        resume();
      }
    }
  }

  private failureDetail(reason: unknown) {
    return (reason as { detail?: HubText })?.detail ??
      msg('runtime.images.failedWithDiagnostic', { diagnostic: errorText(reason) });
  }

  rejectRendering(id: string, url: string) {
    const item = this.resource(id);
    if (item?.url !== url) return;
    release(item);
    item.state = 'failed';
    item.detail = msg('runtime.images.renderFailed');
    this.changed();
  }

  stop() {
    this.invalidate();
    this.stopped = true; this.ready = false; this.active = false;
    this.discovery = 'unavailable'; this.diagnostic = msg('runtime.images.ownerEnded');
  }
}
