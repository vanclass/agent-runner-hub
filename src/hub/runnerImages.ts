import { msg, errorText, type HubText } from './i18n';
import { invoke } from '@tauri-apps/api/core';
import { RunnerImageCollection, pageKey, type Discovery, type ImagePage } from './runnerImageCollection';
import type { Content } from './runnerContent';
import type { PageSelector } from './runnerPageStream';
import { Preview, trimPreviews, type PreviewUse } from './runnerImageCache';

export type GeneratedImage = { imageId: string; sourceSequence: number; outputIndex: number;
  source: string; mimeType: string; byteLength: number; sha256: string; width: number; height: number };
type Verified = { image: GeneratedImage; bytes: number[]; originalPath?: string };
export type GeneratedOriginal = { path: string; generated: { id: string; expected: GeneratedImage; retained?: RetainedImage } };
type Inventory = { images: GeneratedImage[]; incomplete: { detail: string } | null };
type State = 'loading' | 'available' | 'empty' | 'unsupported' | 'unavailable' | 'failed';
export type RetainedImage = { executionId: string; page: PageSelector };
export type Resource<T = GeneratedImage> = {
  image: T;
  original?: GeneratedOriginal;
  imageId: string;
  retained?: RetainedImage;
  owner?: string;
  state: 'idle' | 'reading' | 'ready' | 'evicted' | 'failed' | 'unavailable';
  detail?: HubText;
  readonly url?: string;
  preview: Preview;
  changed: () => void;
};
export type OutputResource = Resource<GeneratedImage | undefined>;
type View = { unpin?: () => void };
type Placement = {
  retired?: boolean;
  resource?: OutputResource;
  retain?: (image: GeneratedImage) => RetainedImage | undefined;
  listeners: Set<() => void>;
  release: () => void;
};
const placementsByContent = new WeakMap<object, Placement>();
export function imagePlacement(content: object) { return placementsByContent.get(content); }
export function hasRetainedPlacement(content: { contentId: string }) {
  const placement = imagePlacement(content);
  return !!placement?.resource?.retained;
}

function notify(placements?: Set<Placement>) {
  placements?.forEach(p => p.listeners.forEach(listener => listener()));
}

function releasePlacement(content: object, placement: Placement) {
  return () => {
    if (placementsByContent.get(content) === placement) placementsByContent.delete(content);
    placement.release();
  };
}
const waitingForRead = new Set<() => void>();
let reads = 0;
const concurrentReads = 2;
const same = (a: GeneratedImage, b: GeneratedImage) => a.imageId === b.imageId && a.sha256 === b.sha256
  && a.byteLength === b.byteLength && a.width === b.width && a.height === b.height
  && a.sourceSequence === b.sourceSequence && a.outputIndex === b.outputIndex && a.source === b.source && a.mimeType === b.mimeType;

function createResource<T extends GeneratedImage | undefined>(imageId: string, image: T, use: () => PreviewUse, changed: () => void): Resource<T> {
  const item: Resource<T> = {
    imageId, image, state: 'idle', changed,
    get url() { return this.preview.url; },
    preview: new Preview(use, () => {
      if (item.state === 'ready') item.state = 'evicted';
      item.changed();
    }),
  };
  return item;
}

export function rejectRendering(item: OutputResource, url: string) {
  if (item.url !== url) return;
  item.preview.release();
  item.state = 'failed';
  item.detail = msg('runtime.images.renderFailed');
  item.changed();
}

export class RunnerImages {
  private discovery: State = 'loading';
  private diagnostic: HubText = msg('runtime.images.waiting');
  warning?: HubText;
  private readonly resources = new Map<string, Resource>();
  private readonly placements = new Map<string, Set<Placement>>();
  private readonly visible = new Map<string, Set<View>>();
  private readonly retainedVisible = new Map<OutputResource, number>();
  private readonly history = new Map<string, { item: OutputResource; listeners: Set<() => void>; uses: number }>();
  readonly collection = new RunnerImageCollection(this.resources, (id, retained, image) => this.retain(id, retained, image));
  private inventory = false;
  private retainedInventory = false;
  private invalidation?: string;
  private epoch = 0;
  private retainedSupported = false;
  private scheduled = false;
  private id?: string;
  private stopped = false;
  private active = false;
  private supported = false;
  private ready = false;
  private blocked = false;
  private operation?: 'list' | 'history' | OutputResource;
  private listing?: { promise: Promise<void>; finish: () => void };
  private dirty = true;
  constructor(private readonly released: () => void) {}
  start(id: string) { this.id = id; }

  private clear(retainPlaced = false) {
    waitingForRead.delete(this.tick);
    for (const [id, item] of this.resources) {
      const placements = this.placements.get(id);
      if (retainPlaced && placements?.size) this.detach(item, placements);
      else item.preview.release();
    }
    if (retainPlaced) {
      for (const placements of this.placements.values()) this.detach(undefined, placements);
      this.placements.clear();
      this.visible.clear();
    }
    this.resources.clear();
    this.collection.changed();
    this.warning = undefined;
    trimPreviews();
  }

  private detach(item: Resource | undefined, placements: Set<Placement>) {
    if (item) {
      this.placements.delete(item.image.imageId);
      item.preview.live = item.retained ? () => 'inactive' : undefined;
      item.changed = () => notify(placements);
      if (item.preview.size) {
        if (!item.url) item.preview.touch();
        // Transfer already-intersecting occurrences before trimming. Hidden
        // retained pages must not keep their old connection alive.
        if (this.active) this.visible.get(item.image.imageId)?.forEach(view => {
          view.unpin = item.preview.pin();
        });
        item.state = 'ready';
        item.detail = undefined;
      } else {
        item.state = item.retained ? 'evicted' : 'unavailable';
        item.detail = item.retained ? undefined : msg('runtime.images.connectionUnavailable');
      }
    }
    for (const placement of placements) {
      placement.retired = true;
      placement.resource = item;
      placement.release = () => {
        placements.delete(placement);
        if (!placements.size && item) {
          item.retained = undefined;
          item.preview.release();
        }
      };
    }
    notify(placements);
  }

  renewCoverage() {
    this.ready = false;
    this.cancelListing();
    this.dirty = true;
  }

  invalidate(retainPlaced = false) {
    this.epoch++;
    this.invalidation = undefined;
    this.collection.reset(this.retainedInventory);
    this.cancelListing();
    this.dirty = true;
    this.clear(retainPlaced);
    this.placements.forEach(notify);
  }

  private cancelListing() {
    this.listing?.finish();
    this.listing = undefined;
  }

  syncPages(pages: ImagePage[]) {
    if (this.stopped) return;
    this.collection.sync(pages);
    if (this.collection.pending) this.schedule();
  }

  inventoryChanged(revision: unknown) {
    if (this.stopped || typeof revision !== 'string') return;
    this.invalidation = revision;
    this.dirty = true;
    this.schedule();
  }

  receive(payload: Record<string, unknown>) {
    if (this.stopped || !this.ready || !this.supported || !Array.isArray(payload.images)) return;
    this.cancelListing();
    this.applyInventory(payload as Inventory);
    this.tick();
  }

  get discovering() { return !!this.listing; }
  get busy() { return !!this.operation; }
  get canRefresh() { return this.ready && this.supported && !this.discovering; }
  get state() { return this.discovery; }
  get detail() { return this.diagnostic; }

  place(content: Content, retain?: (image: GeneratedImage, node?: number) => RetainedImage | undefined) {
    if (content.kind === 'generated_image') return this.register(content, retain);
    if (!content.images) return;
    const releases = Array.from(content.images, ([node, image]) =>
      this.register(image, retain && (metadata => retain(metadata, node))));
    return () => releases.forEach(drop => drop());
  }

  private register(content: { contentId: string }, retain?: Placement['retain']) {
    const id = content.contentId;
    const placements = this.placements.get(id) ?? new Set<Placement>();
    const placement: Placement = { retain, listeners: new Set(), release: () => {
      placements.delete(placement);
      if (!placements.size) {
        this.placements.delete(id);
        if (!this.visible.has(id)) this.resource(id)?.preview.revoke();
      }
      this.schedule();
    } };
    placementsByContent.set(content, placement);
    placements.add(placement);
    this.placements.set(id, placements);
    this.retainSource(this.resource(id), placement);
    if (this.stopped) {
      this.placements.delete(id);
      this.detach(undefined, placements);
      return releasePlacement(content, placement);
    }
    this.schedule();
    return releasePlacement(content, placement);
  }

  private retainSource(item: Resource | undefined, placement: Placement) {
    if (item?.image.source === 'codex.imageGeneration' && placement.retain) {
      const retained = placement.retain(item.image);
      item.retained ??= retained;
      placement.resource = item;
      placement.retain = undefined;
    }
  }

  // Page pruning can occur during projection. Publish after that pass.
  private schedule() {
    if (this.scheduled) return;
    this.scheduled = true;
    queueMicrotask(() => {
      this.scheduled = false;
      if (!this.stopped) { trimPreviews(); this.tick(); }
    });
  }

  private create(image: GeneratedImage): Resource {
    const id = image.imageId;
    return createResource(id, image, () => {
      if (!this.active) return 'inactive';
      return this.visible.has(id) ? 'required' : 'offscreen';
    }, () => {
      this.collection.changed();
      notify(this.placements.get(id));
    });
  }

  resource(id: string) { return this.resources.get(id); }

  originalFor(item: OutputResource): GeneratedOriginal | undefined {
    const original = item.original;
    if (!original || this.resource(item.imageId) === item) return original;
    // A retained Blob can outlive its original terminal. Confirm actions
    // through the current connection with the original page and execution.
    if (item.retained && this.id) return {
      path: original.path, generated: { id: this.id, expected: original.generated.expected, retained: item.retained },
    };
    return original;
  }
  private retain(id: string, retained: RetainedImage, image?: GeneratedImage) {
    const key = JSON.stringify([pageKey(retained.page), retained.executionId, id]);
    let group = this.history.get(key);
    if (!group || image && group.item.image && !same(image, group.item.image)) {
      const listeners = new Set<() => void>();
      const item = createResource<GeneratedImage | undefined>(id, image, () => 'inactive', () => {
        listeners.forEach(listener => listener());
        this.collection.changed();
      });
      item.retained = retained;
      group = { item, listeners, uses: 0 };
      this.history.set(key, group);
    }
    group.item.image ??= image;
    const lease = group;
    lease.uses++;
    return { resource: lease.item, listeners: lease.listeners, release: () => {
      if (--lease.uses) return;
      if (this.history.get(key) === lease) this.history.delete(key);
      lease.item.retained = undefined;
      lease.item.preview.release();
    } };
  }

  placeHistory(entries: { content: { contentId: string }; image?: GeneratedImage; retained: RetainedImage }[]) {
    const releases = entries.map(({ content, image, retained }) => {
      const lease = this.retain(content.contentId, retained, image);
      const placement = { retired: true, resource: lease.resource, listeners: lease.listeners, release: lease.release };
      placementsByContent.set(content, placement);
      return releasePlacement(content, placement);
    });
    return () => releases.forEach(release => release());
  }
  private canLoad(placement: Placement) {
    return this.ready && this.supported && !this.blocked && !this.stopped
      && (!placement.retired || placement.resource?.retained && this.canReadRetained);
  }

  async exportImage(content: { contentId: string }, signal: AbortSignal) {
    const placement = imagePlacement(content);
    if (!placement || signal.aborted) return;
    const id = content.contentId;
    const current = () => placement.retired ? placement.resource : this.resource(id);
    const resident = current()?.preview.data;
    if (resident) return resident;
    const hide = this.show(id, placement);
    let check!: () => void;
    try {
      return await new Promise<Blob | undefined>(resolve => {
        check = () => {
          const item = current();
          if (signal.aborted || placement !== imagePlacement(content)) return resolve(undefined);
          if (item?.preview.data) return resolve(item.preview.data);
          if (!this.active || !this.canLoad(placement) || (!item && !this.discovering)
            || item?.state === 'failed' || item?.state === 'unavailable') resolve(undefined);
        };
        placement.listeners.add(check);
        signal.addEventListener('abort', check);
        check();
      });
    } finally {
      signal.removeEventListener('abort', check);
      placement.listeners.delete(check);
      hide?.();
    }
  }

  showGallery(item: OutputResource) {
    if (this.resource(item.imageId) === item) return this.show(item.imageId);
    if (item.retained) return this.showRetained(item);
  }

  private showRetained(item: OutputResource) {
    const hadUrl = !!item.url;
    const unpin = item.preview.pin();
    if (!hadUrl && item.url) item.changed();
    if (!item.retained) return unpin;
    this.retainedVisible.set(item, (this.retainedVisible.get(item) ?? 0) + 1);
    this.tick();
    return () => {
      const count = this.retainedVisible.get(item);
      if (count === 1) this.retainedVisible.delete(item);
      else if (count) this.retainedVisible.set(item, count - 1);
      unpin();
    };
  }

  show(id: string, placement?: Placement) {
    if (placement?.retired) return placement.resource && this.showRetained(placement.resource);
    const views = this.visible.get(id) ?? new Set<View>();
    const view: View = {};
    views.add(view);
    this.visible.set(id, views);
    const item = this.resource(id);
    if (item?.preview.touch()) item.changed();
    this.tick();
    return () => {
      views.delete(view);
      if (!views.size && this.visible.get(id) === views) {
        this.visible.delete(id);
        if (placement && !this.placements.has(id)) item?.preview.revoke();
      }
      if (view.unpin) view.unpin();
      else trimPreviews();
    };
  }
  mount() {
    this.active = true;
    this.tick();
    return () => {
      this.active = false;
      trimPreviews();
      waitingForRead.delete(this.tick);
      if (this.operation !== 'list') this.cancelListing();
    };
  }
  get canReadRetained() { return this.ready && this.retainedSupported; }

  observe(supported: boolean, ready: boolean, blocked: boolean, retainedSupported = false,
    inventory = false, retainedInventory = false) {
    if (this.inventory !== inventory) {
      this.inventory = inventory;
      this.dirty = true;
    }
    if (this.retainedInventory !== retainedInventory) {
      this.retainedInventory = retainedInventory;
      this.collection.reset(retainedInventory);
    }
    const retainedBefore = this.canReadRetained;
    this.supported = supported; this.ready = ready; this.blocked = blocked;
    this.retainedSupported = retainedSupported;
    if (retainedBefore !== this.canReadRetained) this.retainedVisible.forEach((_, item) => item.changed());
    if (!ready || !supported) {
      if (!inventory && (this.resources.size || !this.dirty)) this.invalidate();
      const state = !ready ? 'unavailable' : 'unsupported';
      if (this.discovery === state) return;
      this.discovery = state;
      this.diagnostic = !ready ? msg('runtime.images.connectionUnavailable') : msg('runtime.images.unsupported');
      this.placements.forEach(notify);
      return;
    }
    this.tick();
  }

  private readonly tick = () => {
    waitingForRead.delete(this.tick);
    if (this.stopped || !this.active && !this.inventory || !this.id || !this.ready || !this.supported || this.blocked || this.operation) return;
    if (this.listing || this.dirty) {
      this.operation = 'list';
      void this.discover(this.id, this.listing ?? this.requestList()).finally(this.complete);
      return;
    }
    if (this.active) for (const id of this.visible.keys()) {
      const item = this.resources.get(id);
      if (item?.state === 'ready' && !item.url) {
        item.preview.touch();
        item.changed();
      }
      if (item?.state !== 'idle' && item?.state !== 'evicted') continue;
      if (reads >= concurrentReads) {
        waitingForRead.add(this.tick);
        return;
      }
      this.operation = item;
      reads++;
      void this.load(this.id, item).finally(this.complete);
      return;
    }
    if (this.active && this.retainedSupported) for (const item of this.retainedVisible.keys()) {
      if (!item.retained || item.state !== 'idle' && item.state !== 'evicted') continue;
      if (reads >= concurrentReads) {
        waitingForRead.add(this.tick);
        return;
      }
      this.operation = item;
      reads++;
      void this.load(this.id, item, item.retained).finally(this.complete);
      return;
    }
    const page = this.collection.pending;
    if (page && this.retainedInventory) {
      this.operation = 'history';
      const epoch = this.epoch;
      void invoke<Discovery>('runner_images_inventory', { id: this.id, page: page.selector })
        .catch(() => undefined).then(result => {
          if (epoch === this.epoch) this.collection.settle(page, result);
        }).finally(this.complete);
    }
  };

  private readonly complete = () => {
    const read = typeof this.operation === 'object';
    this.operation = undefined;
    if (read) {
      reads--;
      for (const resume of [...waitingForRead]) {
        if (reads >= concurrentReads) break;
        resume();
      }
    }
    this.tick();
    // Only availability matters to deferred work and configuration requests.
    if (!this.stopped && !this.operation) this.released();
  };

  retry(id: string, placement?: Placement) {
    const item = placement?.retired ? placement.resource : this.resource(id);
    if (!item) { void this.refresh(); return; }
    this.retryResource(item);
  }

  retryResource(item: OutputResource) {
    if (item.state !== 'reading' && this.operation !== item) {
      if (this.resource(item.imageId) === item && !this.discovering) this.discovery = 'available';
      item.state = 'idle';
      item.detail = undefined;
      item.changed();
      this.tick();
    }
  }

  refresh() {
    if (!this.active || !this.id || !this.ready || !this.supported || this.stopped) return Promise.resolve();
    const request = this.listing ?? this.requestList();
    this.tick();
    return request.promise;
  }

  private requestList() {
    let finish!: () => void;
    const promise = new Promise<void>(resolve => { finish = resolve; });
    return this.listing = { promise, finish };
  }

  private async discover(id: string, request: NonNullable<RunnerImages['listing']>) {
    this.dirty = false;
    this.discovery = 'loading';
    this.diagnostic = msg('runtime.images.discovering');
    try {
      if (this.inventory) {
        this.invalidation = undefined;
        const result = await invoke<Discovery>('runner_images_inventory', { id });
        if (this.listing !== request || this.invalidation && result.revision !== this.invalidation) return;
        const owners = new Map(result.images.map(row => [row.image.imageId, row.page && pageKey(row.page)]));
        this.applyInventory({ images: result.images.map(row => row.image), incomplete: result.incomplete ?? null }, owners);
      } else {
        const inventory = await invoke<Inventory>('runner_images_list', { id });
        if (this.listing !== request) return;
        this.applyInventory(inventory);
      }
    } catch (reason) {
      if (this.listing === request) {
        this.discovery = (reason as { state?: string })?.state === 'unavailable' ? 'unavailable' : 'failed';
        this.diagnostic = this.failureDetail(reason);
      }
    } finally {
      if (this.listing === request) {
        this.cancelListing();
        this.placements.forEach(notify);
      }
    }
  }
  private applyInventory(inventory: Inventory, owners?: Map<string, string | null>) {
    this.dirty = false;
    const items = inventory.images;
    this.warning = inventory.incomplete ? msg('runtime.images.incomplete', { diagnostic: inventory.incomplete.detail }) : undefined;
    const old = new Map(this.resources);
    this.resources.clear();
    for (const image of items) {
      const item = old.get(image.imageId);
      if (item && same(item.image, image)) {
        this.resources.set(image.imageId, item);
        old.delete(image.imageId);
      } else {
        this.resources.set(image.imageId, this.create(image));
      }
    }
    for (const item of old.values()) item.preview.release();
    for (const image of items) {
      const item = this.resources.get(image.imageId)!;
      item.owner = owners?.get(image.imageId) ?? undefined;
      this.placements.get(image.imageId)?.forEach(placement => this.retainSource(item, placement));
    }
    trimPreviews();
    this.discovery = items.length ? 'available' : inventory.incomplete ? 'unavailable' : 'empty';
    this.diagnostic = msg(items.length ? 'runtime.images.previews' : 'runtime.images.empty');
    this.collection.changed();
    if (!this.listing) this.placements.forEach(notify);
  }

  private async load(id: string, item: OutputResource, retained?: RetainedImage) {
    const selected = item.image;
    const imageId = item.imageId;
    const epoch = this.epoch;
    const current = () => epoch === this.epoch && this.id === id && (retained
      ? item.retained === retained && this.retainedVisible.has(item) : this.resource(imageId) === item);
    item.state = 'reading';
    item.detail = msg('runtime.images.retrieving');
    if (retained) item.changed();
    try {
      const verified = await invoke<ArrayBuffer | Verified>('runner_image_read', {
        id, imageId, expected: selected, includePath: true, ...(retained && { retained }),
      });
      if (!current() || item.state !== 'reading') return;
      // Native binary delivery compares the full identity before returning bytes.
      // A structured reply still carries its own metadata for us to compare.
      const image = verified instanceof ArrayBuffer ? selected : verified.image;
      let bytes = verified instanceof ArrayBuffer ? new Uint8Array(verified) : new Uint8Array(verified.bytes);
      let path = verified instanceof ArrayBuffer ? undefined : verified.originalPath;
      if (verified instanceof ArrayBuffer && image && bytes[image.byteLength] === 0) {
        path = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(image.byteLength + 1));
        bytes = bytes.subarray(0, image.byteLength);
      }
      if (!image || image.imageId !== imageId || bytes.byteLength !== image.byteLength
        || selected && !same(image, selected) || !['image/png', 'image/gif'].includes(image.mimeType))
        throw { state: 'failed', detail: msg('runtime.images.mismatch') };
      item.image = image;
      item.original = path ? { path, generated: { id, expected: image, retained } } : undefined;
      item.detail = undefined;
      if (!item.preview.pinned || !item.url) {
        item.preview.publish(new Blob([bytes], { type: image.mimeType }));
      }
      item.state = item.url ? 'ready' : 'evicted';
      if (!retained && !this.placements.has(imageId) && !this.visible.has(imageId))
        item.preview.revoke();
    } catch (reason) {
      if (current() && item.state === 'reading') {
        const code = (reason as { code?: string })?.code;
        if (code === 'GENERATED_IMAGE_UNAVAILABLE' || code === 'GENERATED_IMAGE_FILE_CHANGED'
          || code === 'GENERATED_IMAGE_FILE_MISSING') item.preview.release();
        item.state = (reason as { state?: string })?.state === 'unavailable' ? 'unavailable' : 'failed';
        item.detail = this.failureDetail(reason);
      }
    } finally {
      if (retained && item.state === 'reading') { item.state = 'evicted'; item.detail = undefined; }
      if (current()) item.changed();
    }
  }

  private failureDetail(reason: unknown) {
    switch ((reason as { code?: string })?.code) {
      case 'GENERATED_IMAGE_FILE_MISSING': return msg('runtime.images.fileMissing');
      case 'GENERATED_IMAGE_FILE_CHANGED': return msg('runtime.images.fileChanged');
      case 'GENERATED_IMAGE_FILE_UNAVAILABLE': return msg('runtime.images.fileUnavailable');
    }
    return (reason as { detail?: HubText })?.detail ??
      msg('runtime.images.failedWithDiagnostic', { diagnostic: errorText(reason) });
  }

  stop(ownerEnded = false) {
    this.invalidate(true);
    this.collection.sync([]);
    this.stopped = true; this.ready = false; this.active = false;
    this.discovery = 'unavailable';
    this.diagnostic = msg(ownerEnded ? 'runtime.images.ownerEnded' : 'runtime.images.connectionUnavailable');
  }
}
