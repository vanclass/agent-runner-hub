import type { RunnerPageStream } from './runnerPageStream';
import type { LiveLines } from './liveLines';
import { address, type Anchor, type Content } from './runnerContent';
import type { RangeValidity, SourceRange } from './runnerReplayRows';
import { parseDocument } from './markdownDocument';
import { hasRetainedPlacement } from './runnerImages';

type Guard = { validity: RangeValidity; end: number };
type Receipt = {
  anchor: Anchor; source: SourceRange; key: string; start: number; end: number;
  guards: Guard[]; boundary?: string; content?: Content; epoch?: number; frozen?: Block; release?: () => void;
  readMarkdown?: Block['readMarkdown'];
};

function invalid(item: Receipt) {
  return item.guards.some(guard => !guard.validity.valid);
}
type Link = { boundary: string; stream: string };
export type PageSnapshot = { first: number; lines: string[] };
type Snapshot = { first: number; lines: string[] | LiveLines };
type ParsedMarkdown = ReturnType<typeof parseDocument>;
export type Block = { start: number; end: number; content: Content; fallback?: string[];
  readMarkdown?: () => ParsedMarkdown };
export const sgr = /\x1b\[[\d;]*m/g;

// Cap retained trees and use source length as a cheap bound on retained input.
const parsedMessageLimit = 32;
const parsedSourceLimit = 256 * 1024;

// Body geometry is verified only inside the complete committed publication. Runner's
// completed presenter removes inline delimiters but keeps fenced code literal.
function body(lines: string[] | LiveLines, start: number, end: number, content: Content): Block | undefined {
  if (start < 0) return;
  // Supplemental blocks keep the whole witnessed publication as readable text.
  if (content.kind === 'generated_image' || content.rich)
    return end <= lines.length ? { start: end, end, content } : undefined;
  if (content.kind !== 'agent_message' || !content.text) return;
  // A cursor retreat can omit trailing blank rows from the snapshot. The
  // committed range still bounds the match and every body line must exist.
  end = Math.min(end, lines.length);
  const plain = (i: number) => lines.at(i)!.replace(sgr, '');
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
  private readonly guarded = new Set<Receipt>();
  private resolved = 0;
  private confirmed?: Block[];
  private checkedSnapshot?: WeakRef<Snapshot>;
  private checking = new Map<Receipt, Block>();
  private readonly markdown = new Map<Content, ParsedMarkdown>();
  private markdownChars = 0;
  private earliest = Infinity;
  scrollTop?: number;

  private forgetMarkdown(content: Content) {
    if (this.markdown.delete(content)) this.markdownChars -= content.text.length;
  }

  private readMarkdown(item: Receipt, content: Content) {
    // A presentation still holding an old block cannot add it back after retirement.
    if (this.receipts.get(item.key) !== item || item.content !== content) return parseDocument(content.text);
    const hit = this.markdown.get(content);
    if (hit !== undefined) {
      this.markdown.delete(content);
      this.markdown.set(content, hit);
      return hit;
    }
    const parsed = parseDocument(content.text);
    if (content.text.length > parsedSourceLimit) return parsed;
    this.markdown.set(content, parsed);
    this.markdownChars += content.text.length;
    while (this.markdown.size > parsedMessageLimit || this.markdownChars > parsedSourceLimit)
      this.forgetMarkdown(this.markdown.keys().next().value!);
    return parsed;
  }

  private drop(key: string) {
    const item = this.receipts.get(key);
    if (!item) return;
    if (item.content) {
      this.forgetMarkdown(item.content);
      this.resolved--;
      this.confirmed = undefined;
    }
    this.guarded.delete(item);
    this.checking.delete(item);
    this.receipts.delete(key);
    item.release?.();
  }

  witness(anchor: Anchor, end: number, count: number, validity: RangeValidity, source: SourceRange) {
    const key = address(anchor);
    const record: Receipt = { key, anchor, source, start: end - count, end, guards: [{ validity, end }] };
    this.drop(key);
    this.receipts.set(key, record);
    this.guarded.add(record);
    this.earliest = Math.min(this.earliest, record.start);
    if (this.receipts.size > 2048) this.drop(this.receipts.keys().next().value!);
    return (boundary: string) => this.commit(record, boundary);
  }

  // Only the ordered commit callback can advance coverage. Keep the final
  // address for semantic delivery, but retain every still-mutable row guard.
  private commit(item: Receipt, boundary: string) {
    const previous = this.partial && this.receipts.get(this.partial);
    this.partial = undefined;
    if (previous) this.drop(previous.key);
    if (this.receipts.get(item.key) !== item) return false;
    const { source, anchor } = item;
    const prefix = previous && previous.boundary === boundary &&
      previous.anchor.stream_id === anchor.stream_id && previous.anchor.writer_id === anchor.writer_id &&
      previous.source.key === source.key && previous.source.acceptance === source.acceptance
      ? previous : undefined;
    if (invalid(item) || source.start !== (prefix?.source.end ?? 0) ||
      prefix && (invalid(prefix) || prefix.end !== item.start)) {
      this.drop(item.key);
      return false;
    }
    if (prefix) {
      item.start = prefix.start;
      this.earliest = Math.min(this.earliest, item.start);
      prefix.guards.push(...item.guards);
      item.guards = prefix.guards;
    }
    item.boundary = boundary;
    if (!source.final) this.partial = item.key;
    return source.final;
  }

  seal(through = Infinity, first = 0) {
    // Guards remain authoritative even for a visually identical rewrite.
    for (const record of this.guarded) {
      if (invalid(record)) this.drop(record.key);
      else {
        if (record.guards[0]?.end <= through)
          record.guards = record.guards.filter(guard => guard.end > through);
        if (!record.guards.length) this.guarded.delete(record);
      }
    }
    if (first > this.earliest) {
      this.earliest = Infinity;
      for (const item of this.receipts.values()) {
        if (item.start < first) this.drop(item.key);
        else this.earliest = Math.min(this.earliest, item.start);
      }
    }
  }

  removeLines(start: number, count: number) {
    const end = start + count;
    for (const item of this.receipts.values()) {
      if (item.end <= start) continue;
      if (item.start < end) this.drop(item.key);
      else {
        item.start -= count;
        item.end -= count;
        for (const guard of item.guards) guard.end -= count;
        item.frozen = undefined;
      }
    }
    this.confirmed = undefined;
    this.earliest = Math.min(this.earliest, start);
  }

  retireExecutions() {
    for (const { content } of this.receipts.values()) {
      if (content?.origin?.kind === 'execution') content.origin.lifetime.abort();
    }
  }

  disconnect() {
    this.partial = undefined;
    for (const item of this.receipts.values()) {
      if (!item.content) this.drop(item.key);
      else {
        item.epoch = undefined;
        if (item.content.images && !Array.from(item.content.images.values()).some(hasRetainedPlacement)) {
          this.forgetMarkdown(item.content);
          item.release?.();
          item.release = undefined;
          item.content = { ...item.content, images: undefined, blockOrdinaryImages: true };
          item.readMarkdown = undefined;
          item.frozen = undefined;
          this.checking.delete(item);
          this.confirmed = undefined;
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
        this.resolved++;
        this.confirmed = undefined;
        item.epoch = reader.content.epoch;
        item.release = retain?.(content);
      }
    }
  }

  get active() {
    return this.resolved > 0;
  }

  project(snapshot: Snapshot) {
    const { first, lines } = snapshot;
    this.seal(0, first);
    if (!this.active) return;
    if (this.confirmed) {
      // A published snapshot is immutable. Guard/receipt invalidation above
      // still runs before reusing its checked geometry and fallback strings.
      if (this.checkedSnapshot?.deref() === snapshot)
        return { lines, blocks: this.confirmed, first, owner: this };
      // Recheck just the placements still crossing the screen boundary.
      // An unchanged publication keeps the entire placement index stable.
      for (const [item, block] of this.checking) {
        const current = body(lines, item.start - first, item.end - first, block.content);
        if (!current || current.start + first !== block.start || current.end + first !== block.end ||
          block.fallback?.some((line, i) => line !== lines.at(block.start - first + i))) {
          this.confirmed = undefined;
          break;
        }
        if (!item.guards.length) {
          item.frozen = block;
          this.checking.delete(item);
        }
      }
      if (this.confirmed) {
        this.checkedSnapshot = this.checking.size ? new WeakRef(snapshot) : undefined;
        return { lines, blocks: this.confirmed, first, owner: this };
      }
    }
    const blocks: Block[] = [];
    this.checking.clear();
    for (const item of this.receipts.values()) {
      if (invalid(item) || item.start < first) {
        this.drop(item.key);
        continue;
      }
      if (!item.content) continue;
      // Sealed lines can only move when the ring drops a prefix. Keep the
      // absolute cut, never a second copy of the resolved transcript.
      let block = item.frozen;
      if (!block) {
        block = body(lines, item.start - first, item.end - first, item.content);
        if (block) {
          // Keep references only to the covered strings, never the snapshot.
          if (!Array.isArray(lines) && block.end > block.start) {
            const start = block.start;
            block.fallback = Array.from({ length: block.end - start }, (_, i) => lines.at(start + i));
          }
          block.start += first;
          block.end += first;
          const { content } = block;
          if (content.kind === 'agent_message')
            block.readMarkdown = item.readMarkdown ??= () => this.readMarkdown(item, content);
        }
      }
      if (!block || block.start < (blocks.at(-1)?.end ?? 0)) {
        this.drop(item.key);
        continue;
      }
      if (!item.guards.length) item.frozen = block;
      else this.checking.set(item, block);
      blocks.push(block);
    }
    if (blocks.length) {
      this.confirmed = blocks;
      this.checkedSnapshot = this.checking.size ? new WeakRef(snapshot) : undefined;
      return { lines, blocks, first, owner: this };
    }
  }
}
