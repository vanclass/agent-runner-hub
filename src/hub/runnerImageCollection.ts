import type { PageSelector } from './runnerPageStream';
import type { GeneratedImage, OutputResource, Resource, RetainedImage } from './runnerImages';

export type InventoryRow = { image: GeneratedImage; executionId: string; page: PageSelector | null };
export type Discovery = { images: InventoryRow[]; revision: string; incomplete?: { detail: string } };
export type ImagePage = { identity: object; number: number; selector?: PageSelector; completed: boolean };
export type Lease = { resource: OutputResource; release: () => void };
type Sample = ImagePage & {
  key?: string;
  status: 'pending' | 'available' | 'partial' | 'unavailable' | 'unsupported';
  entries: Lease[];
};
export function pageKey(page: PageSelector) {
  return JSON.stringify(page, Object.keys(page).sort());
}

// Common IDs anchor the two ordered inventories. Preserve live-only outputs
// before a shared image and use the live resource for that image.
function generationOrder(entries: Lease[], live: Resource[]) {
  const positions = new Map(live.map((item, index) => [item.imageId, index]));
  const ordered: OutputResource[] = [];
  let cursor = 0;
  for (const { resource } of entries) {
    const position = positions.get(resource.imageId);
    if (position === undefined) ordered.push(resource);
    else while (cursor <= position) ordered.push(live[cursor++]);
  }
  return ordered.concat(live.slice(cursor));
}

// Membership is a join against current page occurrences. A live row can precede
// its page binding, or outlive it, without belonging to any other page.
export class RunnerImageCollection {
  private pages: Sample[] = [];
  private listeners = new Set<() => void>();
  private revision = 0;
  private supported = false;

  constructor(private readonly live: ReadonlyMap<string, Resource>,
    private readonly retain: (id: string, retained: RetainedImage, image?: GeneratedImage) => Lease) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  snapshot = () => this.revision;
  changed() {
    this.revision++;
    this.listeners.forEach(listener => listener());
  }

  sync(pages: ImagePage[]) {
    const old = new Map(this.pages.map(page => [page.identity, page]));
    let changed = pages.length !== old.size;
    this.pages = pages.map(page => {
      const prior = old.get(page.identity);
      const key = page.selector && pageKey(page.selector);
      if (prior && prior.key === key && prior.completed === page.completed) {
        old.delete(page.identity);
        changed ||= prior.number !== page.number;
        prior.number = page.number;
        return prior;
      }
      changed = true;
      const entries = prior && prior.key === key ? prior.entries : [];
      if (prior && entries === prior.entries) old.delete(page.identity);
      return { ...page, key, entries, status: key && this.supported ? 'pending' : 'unsupported' };
    });
    old.forEach(page => page.entries.forEach(entry => entry.release()));
    if (changed) this.changed();
  }

  reset(supported: boolean) {
    this.supported = supported;
    for (const page of this.pages) page.status = supported && page.key ? 'pending' : 'unsupported';
    this.changed();
  }

  get pending() { return this.pages.find(page => page.status === 'pending'); }

  settle(page: Sample, result?: Discovery) {
    if (!this.pages.includes(page)) return;
    if (!result) page.status = 'unavailable';
    else {
      const entries = result.images.map(({ image, executionId }) =>
        this.retain(image.imageId, { page: page.selector!, executionId }, image));
      page.entries.forEach(entry => entry.release());
      page.entries = entries;
      page.status = result.incomplete ? 'partial' : 'available';
    }
    this.changed();
  }

  get value() {
    const unattributed: Resource[] = [];
    const live = new Map<string, Resource[]>();
    for (const item of this.live.values()) {
      if (!item.owner) { unattributed.push(item); continue; }
      const group = live.get(item.owner) ?? [];
      group.push(item);
      live.set(item.owner, group);
    }
    const groups = this.pages.map(({ identity, number, key, selector, entries, status }) => {
      const items = generationOrder(entries, key ? live.get(key) ?? [] : []);
      return { identity, number, selector, status, items, count: items.length };
    });
    const items = [...groups.flatMap(group => group.items), ...unattributed];
    return { groups, unattributed, items, count: items.length };
  }
}
