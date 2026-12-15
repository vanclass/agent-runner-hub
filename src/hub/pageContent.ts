import type { RunnerPageStream } from './runnerPageStream';
import { address, type Anchor, type Content } from './runnerContent';
import type { RangeValidity, SourceRange } from './runnerReplayRows';

type Guard = { validity: RangeValidity; end: number };
type Receipt = {
  anchor: Anchor; source: SourceRange; key: string; start: number; end: number;
  guards: Guard[]; boundary?: string; content?: Content; epoch?: number; frozen?: Block; release?: () => void;
};

function invalid(item: Receipt) {
  return item.guards.some(guard => !guard.validity.valid);
}
type Link = { boundary: string; stream: string };
export type PageSnapshot = { first: number; lines: string[] };
export type Block = { start: number; end: number; content: Content };
export const sgr = /\x1b\[[\d;]*m/g;

// Body geometry is verified only inside the complete committed publication. Runner's
// completed presenter removes inline delimiters but keeps fenced code literal.
function body(lines: string[], start: number, end: number, content: Content): Block | undefined {
  if (start < 0 || end > lines.length) return;
  // Supplemental blocks keep the whole witnessed publication as readable text.
  if (content.kind === 'generated_image' || content.rich) return { start: end, end, content };
  if (content.kind !== 'agent_message' || !content.text) return;
  const plain = (i: number) => lines[i].replace(sgr, '');
  const expected = content.text.replaceAll('\r\n', '\n').split('\n');
  while (start < end && !plain(start)) start++;
  if (start < end && /^─{60}$/.test(plain(start))) {
    start++;
    while (start < end && !plain(start)) start++;
  }
  if (start + expected.length > end) return;
  let fence = '';
  for (let i = 0; i < expected.length; i++) {
    const line = expected[i];
    const delimiter = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (delimiter && !fence) fence = delimiter;
    else if (delimiter && delimiter.startsWith(fence) && line.trim() === delimiter) fence = '';
    const actual = plain(start + i);
    if (line !== actual && (fence || line.replace(/(?<!`)(`{1,2})(?!`)(.+?)(?<!`)\1(?!`)/g, '$2') !== actual))
      return;
  }
  return { start, end: start + expected.length, content };
}

export class PageContent {
  private readonly receipts = new Map<string, Receipt>();
  private partial?: string;
  scrollTop?: number;

  private drop(key: string) {
    this.receipts.get(key)?.release?.();
    this.receipts.delete(key);
  }

  witness(anchor: Anchor, end: number, count: number, validity: RangeValidity, source: SourceRange) {
    const key = address(anchor);
    const record: Receipt = { key, anchor, source, start: end - count, end, guards: [{ validity, end }] };
    this.drop(key);
    this.receipts.set(key, record);
    if (this.receipts.size > 2048) this.drop(this.receipts.keys().next().value!);
    return (boundary: string) => this.commit(record, boundary);
  }

  // Only the ordered commit callback can advance coverage. Keep the final
  // address for semantic delivery, but retain every still-mutable row guard.
  private commit(item: Receipt, boundary: string) {
    const previous = this.partial && this.receipts.get(this.partial);
    this.partial = undefined;
    if (previous) this.receipts.delete(previous.key);
    if (this.receipts.get(item.key) !== item) return false;
    const { source, anchor } = item;
    const prefix = previous && previous.boundary === boundary &&
      previous.anchor.stream_id === anchor.stream_id && previous.anchor.writer_id === anchor.writer_id &&
      previous.source.key === source.key && previous.source.acceptance === source.acceptance
      ? previous : undefined;
    if (invalid(item) || source.start !== (prefix?.source.end ?? 0) ||
      prefix && (invalid(prefix) || prefix.end !== item.start)) {
      this.receipts.delete(item.key);
      return false;
    }
    if (prefix) {
      item.start = prefix.start;
      prefix.guards.push(...item.guards);
      item.guards = prefix.guards;
    }
    item.boundary = boundary;
    if (!source.final) this.partial = item.key;
    return source.final;
  }

  seal(through = Infinity) {
    for (const record of this.receipts.values()) {
      if (invalid(record)) this.drop(record.key);
      else if (record.guards.length) record.guards = record.guards.filter(guard => guard.end > through);
    }
  }

  disconnect() {
    this.partial = undefined;
    for (const item of this.receipts.values()) {
      if (!item.content) this.drop(item.key);
      else {
        item.epoch = undefined;
        if (item.content.images) {
          item.release?.();
          item.release = undefined;
          item.content = { ...item.content, images: undefined };
        }
      }
    }
  }

  clear(reader?: RunnerPageStream, currentStreamOnly = false) {
    for (const record of this.receipts.values()) {
      // A gap in the successor cannot revoke a prior stream's verified placement.
      if (currentStreamOnly && record.content && record.epoch === undefined) continue;
      reader?.content.drop(record.key);
      this.drop(record.key);
    }
    this.partial = undefined;
  }

  resolve(reader: RunnerPageStream, links: Link[], retain?: (content: Content) => (() => void) | undefined) {
    for (const item of this.receipts.values()) {
      if (invalid(item) || item.epoch !== undefined && item.epoch !== reader.content.epoch) {
        this.drop(item.key);
        continue;
      }
      if (item.content || !item.boundary || !item.source.final) continue;
      const binding = reader.bindings.get(item.boundary);
      if (!binding || !links.some(link => link.boundary === item.boundary && link.stream === reader.stream)) continue;
      const content = reader.content.take(item.key);
      if (content && content.sequence > binding.after &&
        Object.entries(binding.page).every(([name, value]) => item.source.page[name] === value)) {
        item.content = content;
        item.epoch = reader.content.epoch;
        item.release = retain?.(content);
      }
    }
  }

  get active() {
    for (const item of this.receipts.values()) if (item.content) return true;
    return false;
  }

  project({ first, lines }: PageSnapshot) {
    const blocks: Block[] = [];
    for (const item of this.receipts.values()) {
      if (invalid(item) || item.start < first) {
        this.drop(item.key);
        continue;
      }
      if (!item.content) continue;
      // Sealed lines can only move when the ring drops a prefix. Keep the
      // absolute cut, never a second copy of the resolved transcript.
      const block = item.frozen
        ? { start: item.frozen.start - first, end: item.frozen.end - first, content: item.content }
        : body(lines, item.start - first, item.end - first, item.content);
      if (!block || block.start < (blocks.at(-1)?.end ?? 0)) {
        this.drop(item.key);
        continue;
      }
      if (!item.guards.length && !item.frozen)
        item.frozen = { ...block, start: block.start + first, end: block.end + first };
      blocks.push(block);
    }
    if (blocks.length) return { lines, blocks, first, owner: this };
  }
}
