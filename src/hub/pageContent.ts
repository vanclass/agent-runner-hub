import type { IMarker } from '@xterm/xterm';
import type { RunnerPageStream } from './runnerPageStream';
import { address, type Anchor, type Content } from './runnerContent';

type Receipt = { page: Record<string, string>; key: string; start: number; end: number; guard?: IMarker; boundary?: string;
  content?: Content; epoch?: number; frozen?: Block };
type Link = { boundary: string; stream: string };
export type PageSnapshot = { first: number; lines: string[] };
export type Block = { start: number; end: number; content: Content };
export const sgr = /\x1b\[[\d;]*m/g;

// Body geometry is verified only inside the exact committed range. Runner's
// completed presenter removes inline delimiters but keeps fenced code literal.
function body(lines: string[], start: number, end: number, content: Content): Block | undefined {
  if (content.kind !== 'agent_message' || !content.text || start < 0 || end > lines.length) return;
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
  scrollTop?: number;

  witness(anchor: Anchor, end: number, count: number, guard: IMarker, page: Record<string, string>) {
    const key = address(anchor);
    const record: Receipt = { key, page, start: end - count, end, guard };
    this.receipts.set(key, record);
    if (this.receipts.size > 2048) this.receipts.delete(this.receipts.keys().next().value!);
    return (boundary: string) => { record.boundary = boundary; };
  }

  seal(through = Infinity) {
    for (const record of this.receipts.values()) {
      if (record.guard?.isDisposed) this.receipts.delete(record.key);
      else if (record.end <= through) record.guard = undefined;
    }
  }

  clear(reader?: RunnerPageStream) {
    for (const key of this.receipts.keys()) reader?.content.drop(key);
    this.receipts.clear();
  }

  resolve(reader: RunnerPageStream, links: Link[]) {
    for (const item of this.receipts.values()) {
      if (item.guard?.isDisposed || item.epoch !== undefined && item.epoch !== reader.content.epoch) {
        this.receipts.delete(item.key);
        continue;
      }
      if (item.content || !item.boundary) continue;
      const binding = reader.bindings.get(item.boundary);
      if (!binding || !links.some(link => link.boundary === item.boundary && link.stream === reader.stream)) continue;
      const content = reader.content.take(item.key);
      if (content && content.sequence > binding.after &&
        Object.entries(binding.page).every(([name, value]) => item.page[name] === value)) {
        item.content = content;
        item.epoch = reader.content.epoch;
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
      if (item.guard?.isDisposed || item.start < first) {
        this.receipts.delete(item.key);
        continue;
      }
      if (!item.content) continue;
      // Sealed lines can only move when the ring drops a prefix. Keep the
      // absolute cut, never a second copy of the resolved transcript.
      const block = item.frozen
        ? { start: item.frozen.start - first, end: item.frozen.end - first, content: item.content }
        : body(lines, item.start - first, item.end - first, item.content);
      if (!block || block.start < (blocks.at(-1)?.end ?? 0)) {
        this.receipts.delete(item.key);
        continue;
      }
      if (!item.guard && !item.frozen)
        item.frozen = { ...block, start: block.start + first, end: block.end + first };
      blocks.push(block);
    }
    if (blocks.length) return { lines, blocks, first, owner: this };
  }
}
