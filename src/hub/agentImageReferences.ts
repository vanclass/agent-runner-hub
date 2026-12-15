import { Marked, type Token } from 'marked';

type Span = { start_offset: number; end_offset: number; image_id: string };
export type InlineImage = { contentId: string; raw: string };
export type AgentImages = ReadonlyMap<number, InlineImage>;

export function collectReferences(previous: Span[] = [], input: unknown, start: number, end: number) {
  if (!Array.isArray(input)) return previous;
  for (const ref of input) {
    if (previous.length === 128) break;
    if (Number.isSafeInteger(ref?.start_offset) && Number.isSafeInteger(ref.end_offset)
      && start <= ref.start_offset && ref.start_offset < end && ref.start_offset < ref.end_offset
      && typeof ref.image_id === 'string' && /^[a-f0-9]{32}$/.test(ref.image_id))
      previous.push({ start_offset: ref.start_offset, end_offset: ref.end_offset, image_id: ref.image_id });
  }
  return previous;
}

export const markdown = new Marked({ gfm: true });
export function imageNodes(tokens: Token[]) {
  const nodes: Token[] = [];
  markdown.walkTokens(tokens, token => { if (token.type === 'image') nodes.push(token); });
  return nodes;
}

// Match only the producer's simple, absolute local syntax. Never resolve a path.
const syntax = /^!\[[^\[\]`\r\n]*\]\((?:<([^<>`\r\n]+)>|((?:[^()\s<>`]|\([^()\s<>`]*\))+))\)$/;
const absolute = /^(?:\/(?!\/)|(?:\\\\\?\\)?[a-zA-Z]:[\\/])/;

// Marked exposes raw nodes without source coordinates. Tag destinations in a
// second parse so identical expressions (even in code) remain distinguishable.
// Only the original tree is rendered. Reject any disagreement between parses.
export function resolveImages(source: string, spans: Span[]): AgentImages | undefined {
  if (!spans.length) return;
  const points = Array.from(source);
  const valid = spans.filter(ref => ref.end_offset <= points.length);
  let tag = '\uE000';
  while (source.includes(tag)) tag += tag;
  const images = new Map<string, InlineImage>();
  for (const ref of valid) {
    const { start_offset: start, end_offset: end } = ref;
    if (valid.some(other => other !== ref && other.start_offset < end && start < other.end_offset)) continue;
    const raw = points.slice(start, end).join('');
    const match = syntax.exec(raw);
    if (!match || !absolute.test(match[1] ?? match[2])) continue;
    const offset = start + Array.from(raw.slice(0, raw.indexOf('](') + 2)).length + (match[1] ? 1 : 0);
    const marker = tag + start + tag;
    points[offset] = marker + points[offset];
    images.set(points.slice(start, end).join(''), { raw, contentId: ref.image_id });
  }
  if (!images.size) return;
  try {
    const parse = (text: string) => imageNodes(markdown.lexer(text.replace(/^\uFEFF/, '')));
    const nodes = parse(source);
    const tagged = parse(points.join(''));
    if (nodes.length !== tagged.length) return;
    const result = new Map<number, InlineImage>();
    for (const [index, node] of nodes.entries()) {
      const raw = tagged[index].raw;
      const image = images.get(raw);
      if ((image?.raw ?? raw) !== node.raw) return;
      if (image) result.set(index, image);
    }
    if (result.size) return result;
  } catch {
    // An optional association cannot invalidate the message.
  }
}
