import type { Content } from './runnerContent';
import type { GeneratedImage, RetainedImage } from './runnerImages';
import { selector, type PageSelector } from './runnerPageStream';
import { historySource, type HistoryPage } from './runnerPageHistory';
import { imageNodes, markdown, type InlineImage } from './agentImageReferences';

export type PageImage = {
  image: GeneratedImage;
  executionId: string;
  contentId: string;
  inline?: { digest: string; node: number };
};
export type RetainedPageImages = { page: PageSelector; placements: PageImage[] };
type Binding = { content: { contentId: string }; image: GeneratedImage; retained: RetainedImage };
export type HistoryImages = { bindings: Binding[]; inline: Map<number, Map<number, InlineImage>>;
  figures: Binding['content'][]; unmatchedInline?: boolean };

const digestPattern = /^[a-f0-9]{64}$/;
const imageId = /^[a-f0-9]{32}$/;
const matches = (value: unknown, pattern: RegExp): value is string => typeof value === 'string' && pattern.test(value);
const positive = (value: number) => Number.isSafeInteger(value) && value > 0;
const identity = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 256;
async function messageDigest(text: string) {
  const bytes = new TextEncoder().encode(text.replaceAll('\r\n', '\n'));
  const result = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(result), byte => byte.toString(16).padStart(2, '0')).join('');
}

export function captureImages(page: PageSelector, content: Content, save: (placement: PageImage) => void) {
  const { executionId, contentId } = content;
  if (!identity(executionId) || !identity(contentId) || page.invocation_id && page.invocation_id !== executionId
    || content.kind !== 'generated_image' && !content.images) return;
  // Hash only image-bearing messages. The workspace keeps the identity and
  // node index without copying the Markdown's original filesystem paths.
  let digest: Promise<string> | undefined;
  return (image: GeneratedImage, node?: number): RetainedImage => {
    const placement = { image, executionId, contentId };
    if (node === undefined) save(placement);
    else {
      digest ??= messageDigest(content.text);
      void digest.then(hash => save({ ...placement, inline: { digest: hash, node } })).catch(() => {});
    }
    return { page, executionId };
  };
}

export function retainedPageImages(input: unknown): RetainedPageImages[] | undefined {
  if (!Array.isArray(input)) return;
  const pages: RetainedPageImages[] = [];
  for (const raw of input) {
    const page = selector(raw?.page);
    if (!page || !Array.isArray(raw.placements)) continue;
    const placements: PageImage[] = [];
    for (const row of raw.placements) {
      const image: GeneratedImage | undefined = row?.image;
      if (!image || image.source !== 'codex.imageGeneration' || !matches(image.imageId, imageId)
        || !matches(image.sha256, digestPattern) || !['image/png', 'image/gif'].includes(image.mimeType)
        || !positive(image.byteLength) || !positive(image.sourceSequence) || image.outputIndex !== 0
        || !positive(image.width) || !positive(image.height) || !identity(row.executionId) || !identity(row.contentId)
        || page.invocation_id && page.invocation_id !== row.executionId) continue;
      const inline = row.inline;
      if (inline ? !matches(inline.digest, digestPattern) || !Number.isSafeInteger(inline.node) || inline.node < 0
        : row.contentId !== image.imageId) continue;
      const { imageId: id, source, mimeType, byteLength, sha256, width, height, sourceSequence, outputIndex } = image;
      placements.push({ image: { imageId: id, source, mimeType, byteLength, sha256, width, height, sourceSequence, outputIndex },
        executionId: row.executionId, contentId: row.contentId, ...(inline && { inline: { digest: inline.digest, node: inline.node } }) });
    }
    if (placements.length) pages.push({ page, placements });
  }
  return pages.length ? pages : undefined;
}

export async function projectHistoryImages(page: PageSelector, history: HistoryPage, placements: PageImage[]): Promise<HistoryImages> {
  const output: HistoryImages = { bindings: [], inline: new Map(), figures: [] };
  const wanted = new Set(placements.flatMap(row => row.inline ? [row.inline.digest] : []));
  const matched = new Map<string, { start: number; source: string } | null>();
  if (wanted.size && !history.incomplete) for (const message of history.messages ?? []) {
    const source = historySource(history, message);
    if (!source?.includes('![')) continue;
    const digest = await messageDigest(source).catch(() => undefined);
    if (digest && wanted.has(digest)) matched.set(digest, matched.has(digest) ? null : { start: message.start, source });
  }

  const groups = new Map<string, PageImage[]>();
  for (const row of placements) {
    if (!row.inline) continue;
    const group = groups.get(row.inline.digest) ?? [];
    group.push(row);
    groups.set(row.inline.digest, group);
  }
  const inline = new Set<PageImage>();
  const bind = (row: PageImage, content: Binding['content']) =>
    output.bindings.push({ content, image: row.image, retained: { executionId: row.executionId, page } });
  for (const [digest, rows] of groups) {
    const message = matched.get(digest);
    // An identical message in a different execution cannot claim these slots.
    if (!message || new Set(rows.map(row => JSON.stringify([row.executionId, row.contentId]))).size !== 1) continue;
    const nodes = imageNodes(markdown.lexer(message.source.replace(/^\uFEFF/, '')));
    const images = new Map<number, InlineImage>();
    for (const row of rows) {
      const index = row.inline!.node;
      if (!nodes[index] || rows.some(other => other.inline!.node === index && other.image.imageId !== row.image.imageId)) continue;
      if (!images.has(index)) {
        const content = { contentId: row.image.imageId, raw: nodes[index].raw };
        bind(row, content);
        images.set(index, content);
      }
      inline.add(row);
    }
    if (images.size) output.inline.set(message.start, images);
  }

  const figures = new Set<string>();
  for (const row of placements) {
    if (inline.has(row)) continue;
    if (row.inline) output.unmatchedInline = true;
    // Ordinary history omits image completion rows. Preserve their figure
    // separately and keep an unmatched inline image available for inspection.
    const key = JSON.stringify([row.executionId, row.image.imageId]);
    if (figures.has(key)) continue;
    figures.add(key);
    const content = { contentId: row.image.imageId };
    bind(row, content);
    output.figures.push(content);
  }
  return output;
}
