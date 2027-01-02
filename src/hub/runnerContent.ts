import { sameContext, type ReferenceContext } from './referenceContext';
import { parseRich, type RichContent } from './richContent';
import { collectReferences, resolveImages, type AgentImages } from './agentImageReferences';

export type Anchor = Readonly<{ stream_id: string; writer_id: string; batch: number; index: number }>;

export type ContentFragment = {
  image_references?: unknown;
  kind: string; execution_id: string; turn_id: string; content_id: string;
  anchor: Anchor; sequence: number; start_offset: number; end_offset: number; final_fragment: boolean; text: string;
};
export type Content = Readonly<{
  id: string; contentId: string; kind: string; sequence: number; text: string; rich?: RichContent;
  executionId?: string;
  origin?: ReferenceContext;
  images?: AgentImages;
  blockOrdinaryImages?: boolean;
}>;
type Pending = { value: Content; offset: number; last: number; complete: boolean;
  rejectedReferences?: boolean;
  references?: ReturnType<typeof collectReferences> };

export function address({ stream_id, writer_id, batch, index }: Anchor) {
  return JSON.stringify([stream_id, writer_id, batch, index]);
}

const identity = (id: unknown) => typeof id === 'string' && !!id;
const recordLimit = 64 * 1024;
const windowLimit = 512 * 1024;

// Only unresolved candidates belong to the subscription. A page takes its
// payload once, after both the work link and the physical receipt settle.
export class RunnerContent {
  private pending = new Map<string, Pending>();
  private identities = new Map<string, string>();
  private size = 0;
  epoch = 0;

  clear() {
    this.pending.clear();
    this.identities.clear();
    this.size = 0;
    this.epoch++;
  }

  accept(event: ContentFragment, origin?: ReferenceContext) {
    const { anchor, sequence, kind, execution_id, turn_id, content_id, text, start_offset, end_offset } = event;
    if (!anchor || ![anchor.stream_id, anchor.writer_id, kind, execution_id, turn_id, content_id].every(identity)
      || !Number.isSafeInteger(anchor.batch) || anchor.batch < 1 || !Number.isSafeInteger(anchor.index)
      || anchor.index < 0 || typeof text !== 'string' || !Number.isSafeInteger(sequence)
      || !Number.isSafeInteger(start_offset) || start_offset < 0 || end_offset > recordLimit
      || typeof event.final_fragment !== 'boolean' || /[\uD800-\uDFFF]/u.test(text)
      || start_offset + Array.from(text).length !== end_offset) return;
    const key = address(anchor);
    const id = JSON.stringify([execution_id, turn_id, kind, content_id]);
    const prior = this.pending.get(key);
    if (prior && !start_offset && prior.value.id === id && !sameContext(prior.value.origin, origin))
      prior.value = { ...prior.value, origin: undefined };
    if (prior && sequence <= prior.last) return;
    if (prior && prior.value.id === id && start_offset < prior.offset && end_offset <= prior.offset
      && Array.from(prior.value.text).slice(start_offset, end_offset).join('') === text
      && event.final_fragment === (prior.complete && end_offset === prior.offset)) return;
    if (prior?.complete || prior && prior.value.id !== id) {
      this.drop(key);
      return;
    }
    if ((prior?.offset ?? 0) !== start_offset || !prior && this.identities.has(id)) return;
    this.identities.set(id, key);
    this.size += text.length;
    const previousReferences = prior?.references?.length ?? 0;
    const references = kind === 'agent_message'
      ? collectReferences(prior?.references, event.image_references, start_offset, end_offset) : undefined;
    const rejectedReferences = kind === 'agent_message' && event.image_references !== undefined &&
      (!Array.isArray(event.image_references) || event.image_references.length !== (references?.length ?? 0) - previousReferences);
    this.pending.set(key, { references, rejectedReferences: prior?.rejectedReferences || rejectedReferences,
      value: { id, contentId: content_id, kind, sequence: prior?.value.sequence ?? sequence,
      origin: prior ? prior.value.origin : kind === 'agent_message' ? origin : undefined,
      executionId: execution_id, text: (prior?.value.text ?? '') + text },
    offset: end_offset, last: sequence, complete: event.final_fragment });
    while (this.size > windowLimit || this.pending.size > 2048) this.drop(this.pending.keys().next().value!);
    if (this.identities.size > 2048) this.identities.delete(this.identities.keys().next().value!);
  }

  take(key: string) {
    const item = this.pending.get(key);
    if (!item?.complete) return;
    this.drop(key);
    const { value } = item;
    if (value.kind === 'agent_message') {
      const images = resolveImages(value.text, item.references ?? []);
      return { ...value, images, blockOrdinaryImages: item.rejectedReferences ||
        (images?.size ?? 0) !== (item.references?.length ?? 0) };
    }
    if (value.kind === 'generated_image') return value;
    const rich = parseRich(value.kind, value.text);
    if (rich) return { ...value, rich };
  }

  drop(key: string) {
    this.size -= this.pending.get(key)?.value.text.length ?? 0;
    this.pending.delete(key);
  }
}
