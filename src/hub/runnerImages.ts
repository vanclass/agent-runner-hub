import { msg, errorText, type HubText } from './i18n';
import { invoke } from '@tauri-apps/api/core';
import type { Content } from './runnerContent';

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
  enlarged?: number;
  changed: () => void;
};
const previews = new Set<Resource>();
type Placement = { resource?: Resource; changed: () => void; release: () => void };
const placementsByContent = new WeakMap<object, Placement>();

export function retainedPreview(content: object) {
  return placementsByContent.get(content)?.resource;
}

function releasePlacement(content: object, placement: Placement) {
  return () => {
    if (placementsByContent.get(content) === placement) placementsByContent.delete(content);
    placement.release();
  };
}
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
  private readonly placements = new Map<string, Set<Placement>>();
  private readonly visible = new Map<string, number>();
  private scheduled = false;
  selectedId?: string;
  private id?: string;
  private stopped = false;
  private active = false;
  private supported = false;
  private ready = false;
  private blocked = false;
  private operation?: 'list' | Resource;
  private listing?: { promise: Promise<void>; finish: () => void; manual: boolean };
  private dirty = true;
  constructor(private readonly changed: () => void) {}
  start(id: string) { this.id = id; }

  private clear(retainPlaced = false) {
    waitingForRead.delete(this.tick);
    for (const item of this.resources.values()) {
      const placements = this.placements.get(item.image.imageId);
      if (!retainPlaced || !item.url || !placements?.size) release(item);
      else {
        // The verified Blob stays in the same bounded preview cache. It
        // cannot be read through a successor session's inventory by ID.
        item.changed = () => placements.forEach(placement => placement.changed());
        for (const placement of placements) {
          placement.resource = item;
          placement.release = () => {
            placements.delete(placement);
            if (!placements.size) release(item);
          };
        }
        this.placements.delete(item.image.imageId);
      }
    }
    this.resources.clear();
    this.warning = this.selectedId = undefined;
  }

  invalidate(retainPlaced = false) {
    this.cancelListing();
    this.dirty = true;
    this.clear(retainPlaced);
  }

  private cancelListing() {
    this.listing?.finish();
    this.listing = undefined;
  }

  receive(payload: Record<string, unknown>) {
    if (this.stopped || !this.ready || !this.supported || !Array.isArray(payload.images)) return;
    this.cancelListing();
    this.applyInventory(payload as Inventory);
    this.tick();
  }

  get items() {
    return [...this.resources.values()].map(item => item.image).filter(image => !this.placements.has(image.imageId));
  }
  get discovering() { return !!this.listing; }
  get placed() { return this.placements.size > 0; }
  get selected() { return this.selectedId ? this.resources.get(this.selectedId) : undefined; }
  get preview() { return this.selected?.url ? this.selected : undefined; }
  get busy() { return !!this.operation; }
  get canRefresh() { return this.ready && this.supported && !this.discovering && this.selected?.state !== 'reading'; }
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

  place(content: Content, changed: () => void) {
    if (content.kind === 'generated_image') return this.register(content, changed);
    if (!content.images) return;
    const releases = Array.from(content.images.values(), image => this.register(image, changed));
    return () => releases.forEach(drop => drop());
  }

  private register(content: { contentId: string }, changed: () => void) {
    const id = content.contentId;
    const placements = this.placements.get(id) ?? new Set<Placement>();
    const placement: Placement = { changed, release: () => {
      placements.delete(placement);
      if (!placements.size) {
        this.placements.delete(id);
        this.retire(id);
        this.selectedId ??= this.items[0]?.imageId;
      }
      this.schedule();
    } };
    placementsByContent.set(content, placement);
    placements.add(placement);
    this.placements.set(id, placements);
    if (this.selectedId === id) this.selectedId = this.items[0]?.imageId;
    this.schedule();
    return releasePlacement(content, placement);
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
    const item = [...previews].find(entry => entry.url === url && entry.image.imageId === id);
    if (!item) return;
    item.enlarged = (item.enlarged ?? 0) + 1;
    return () => { item.enlarged = (item.enlarged ?? 1) - 1; };
  }

  resource(id: string) { return this.resources.get(id); }
  show(id: string) {
    this.visible.set(id, (this.visible.get(id) ?? 0) + 1);
    const item = this.resource(id);
    if (item?.state === 'evicted') item.state = 'idle';
    this.tick();
    return () => {
      const count = this.visible.get(id)!;
      if (count === 1) this.visible.delete(id);
      else this.visible.set(id, count - 1);
    };
  }
  mount() {
    this.active = true;
    if (this.selected?.state === 'evicted') this.selected.state = 'idle';
    this.tick();
    return () => {
      this.active = false;
      waitingForRead.delete(this.tick);
      if (this.operation !== 'list') this.cancelListing();
    };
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
    if (this.stopped || !this.active || !this.id || !this.ready || !this.supported || this.blocked || this.operation) return;
    if (this.listing || this.dirty) {
      this.operation = 'list';
      void this.discover(this.id, this.listing ?? this.requestList(false)).finally(this.complete);
      return;
    }
    for (const id of [this.selectedId, ...this.visible.keys()]) {
      if (!id || id !== this.selectedId && !this.placements.has(id)) continue;
      const item = this.resources.get(id);
      if (item?.state !== 'idle') continue;
      if (reads >= imagePolicy.concurrentReads) {
        waitingForRead.add(this.tick);
        return;
      }
      this.operation = item;
      reads++;
      void this.load(this.id, item).finally(this.complete);
      return;
    }
  };

  private readonly complete = () => {
    const read = this.operation !== 'list';
    this.operation = undefined;
    if (read) {
      reads--;
      for (const resume of [...waitingForRead]) {
        if (reads >= imagePolicy.concurrentReads) break;
        resume();
      }
    }
    this.tick();
    if (!this.stopped) this.changed();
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
    if (item.state !== 'reading' && this.operation !== item) {
      if (!this.discovering) this.discovery = 'available';
      item.state = 'idle';
      item.detail = undefined;
      this.tick();
      this.changed();
    }
  }

  refresh(manual = false) {
    if (!this.active || !this.id || !this.ready || !this.supported || this.stopped) return Promise.resolve();
    const request = this.listing ?? this.requestList(manual);
    this.tick();
    return request.promise;
  }

  private requestList(manual: boolean) {
    let finish!: () => void;
    const promise = new Promise<void>(resolve => { finish = resolve; });
    return this.listing = { promise, finish, manual };
  }

  private async discover(id: string, request: NonNullable<RunnerImages['listing']>) {
    this.dirty = false;
    this.discovery = 'loading';
    this.diagnostic = msg('runtime.images.discovering');
    this.changed();
    try {
      const inventory = await invoke<Inventory>('runner_images_list', { id });
      if (this.listing !== request) return;
      this.applyInventory(inventory);
      if (request.manual && this.selected) this.selected.state = 'idle';
    } catch (reason) {
      if (this.listing === request) {
        this.discovery = (reason as { state?: string })?.state === 'unavailable' ? 'unavailable' : 'failed';
        this.diagnostic = this.failureDetail(reason);
      }
    } finally {
      if (this.listing === request) this.cancelListing();
    }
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
    try {
      const verified = await invoke<Verified>('runner_image_read', { id, imageId: selected.imageId });
      if (this.resource(selected.imageId) !== item || this.id !== id || item.state !== 'reading') return;
      if (!same(verified.image, selected) || verified.bytes.length !== selected.byteLength
        || !['image/png', 'image/gif'].includes(selected.mimeType))
        throw { state: 'failed', detail: msg('runtime.images.mismatch') };
      const url = URL.createObjectURL(new Blob([new Uint8Array(verified.bytes)], { type: selected.mimeType }));
      retain(item, url);
      item.detail = undefined;
    } catch (reason) {
      if (this.resource(selected.imageId) === item && item.state === 'reading') {
        if ((reason as { code?: string })?.code === 'GENERATED_IMAGE_UNAVAILABLE') release(item);
        item.state = (reason as { state?: string })?.state === 'unavailable' ? 'unavailable' : 'failed';
        item.detail = this.failureDetail(reason);
      }
    }
  }

  private failureDetail(reason: unknown) {
    return (reason as { detail?: HubText })?.detail ??
      msg('runtime.images.failedWithDiagnostic', { diagnostic: errorText(reason) });
  }

  rejectRendering(id: string, url: string) {
    const item = [...previews].find(entry => entry.url === url && entry.image.imageId === id);
    if (!item) return;
    release(item);
    item.state = 'failed';
    item.detail = msg('runtime.images.renderFailed');
    item.changed();
  }

  stop(ownerEnded = false) {
    this.invalidate(true);
    // Verified resources transferred to their placements in clear(). An
    // unresolved placement may outlive this session, but owns no resource.
    for (const entries of this.placements.values()) {
      for (const placement of entries) placement.release = () => {};
    }
    this.placements.clear();
    this.stopped = true; this.ready = false; this.active = false;
    this.discovery = 'unavailable';
    this.diagnostic = msg(ownerEnded ? 'runtime.images.ownerEnded' : 'runtime.images.connectionUnavailable');
  }
}
