import { invoke } from '@tauri-apps/api/core';
import { Fragment } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { agentImageKey, agentReference, ordinaryImageReference } from './agentReferences';
import { exportReferenceImage } from './agentReferenceImages';
import { markdown, type AgentImages, type InlineImage } from './agentImageReferences';
import { parseDocument, renderParsedDocument } from './markdownDocument';
import { previewFormat } from './previewCatalog';
import type { RunnerImages } from './runnerImages';
import style from './messageDocument.css?inline';

export type Message = {
  origin?: import('./referenceContext').ReferenceContext;
  source: string;
  readMarkdown?: () => ReturnType<typeof parseDocument>;
  images?: AgentImages;
  blockOrdinaryImages?: boolean;
  protectedImages?: ReadonlySet<string>;
};
export type Format = 'copy' | 'html' | 'md';
type Slot = { raw: string; label: string; generated?: InlineImage; path?: string };

function formatted(message: Message) {
  const { source, images, protectedImages, blockOrdinaryImages } = message;
  const slots: Slot[] = [];
  // Only this renderer emits wbr. Literal HTML in Agent text is escaped by React.
  function place(slot: Slot) {
    slots.push(slot);
    return <wbr />;
  }
  let tokens = message.readMarkdown ? message.readMarkdown() : parseDocument(source);
  if (!tokens) {
    try { tokens = markdown.lexer(source.replace(/^\uFEFF/, '')); } catch { /* Raw fallback below. */ }
  }
  const body = renderParsedDocument(tokens, undefined, images,
    (generated, label) => place({ generated, label, raw: generated.raw }), {
      standalone: true,
      text: value => !value.includes('\n') ? value : value.split('\n').map((line, i) =>
        <Fragment key={i}>{i > 0 && <br />}{line}</Fragment>),
      link(href, label, raw) {
        const ref = agentReference(href, raw);
        if (ref?.kind === 'local') {
          const path = ref.target.replaceAll('\\', '/').split('/').map(encodeURIComponent).join('/')
            .replace(/^([a-z])%3A/i, (_, drive) => drive + ':');
          return <a href={'file://' + (path.startsWith('/') ? '' : '/') + path}>{label}</a>;
        }
        // URL parsers trim leading spaces before interpreting a scheme.
        if (href !== href.trim() || /[\x00-\x1f]/.test(href)) return <span>{label}</span>;
        return ref || /^(?:#|mailto:)/i.test(href) ? <a href={href}>{label}</a> : <span>{label}</span>;
      },
      imageKey: agentImageKey,
      unavailable: raw => place({ raw, label: '' }),
      image(href, label, raw, keys) {
        const ref = blockOrdinaryImages ? undefined : ordinaryImageReference(href, raw, keys, protectedImages);
        const path = ref?.kind === 'local' && previewFormat(ref.target)?.category === 'image'
          ? ref.target : undefined;
        return place({ raw, label, path });
      },
    });
  if (!body) return { parts: [renderToStaticMarkup(<pre>{source}</pre>)], slots: [], raw: true };
  const marker = renderToStaticMarkup(<wbr />);
  return { parts: renderToStaticMarkup(<article>{body}</article>).split(marker), slots, raw: false };
}

function titleOf(source: string) {
  const first = source.trimStart().slice(0, 130).split(/\r?\n/, 1)[0].replace(/^#+\s*/, '');
  return Array.from(first).slice(0, 64).join('').trim() || 'Agent';
}

export async function exportMessage(message: Message, format: Format, images: Pick<RunnerImages, 'exportImage'> | undefined,
  signal: AbortSignal) {
  const title = titleOf(message.source);
  const stem = title.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '');
  const id = await invoke<number | null>('message_begin', {
    format, name: 'Agent - ' + stem + '.' + format, markdown: format === 'copy' ? message.source : undefined,
  });
  if (id === null) return 'cancelled';
  const encoder = new TextEncoder();
  const write = (data: string | ArrayBuffer) => {
    signal.throwIfAborted();
    const headers = new Headers({ 'x-message': String(id) });
    if (typeof data !== 'string') headers.set('x-image', '1');
    return invoke('message_append', typeof data === 'string' ? encoder.encode(data) : data, { headers });
  };
  let commit = false, partial = false, raw = false;
  try {
    signal.throwIfAborted();
    if (format === 'md') await write(message.source);
    else {
      const doc = formatted(message);
      raw = doc.raw;
      let text = format === 'html' ? '<!doctype html><html><head><meta charset="utf-8">' +
        '<meta name="viewport" content="width=device-width, initial-scale=1">' +
        renderToStaticMarkup(<title>{title}</title>) + '<style>' + style + '</style></head><body>' : '';
      text += doc.parts[0];
      for (const [index, slot] of doc.slots.entries()) {
        signal.throwIfAborted();
        const blob = slot.generated ? await images?.exportImage(slot.generated, signal)
          : slot.path ? await exportReferenceImage(slot.path, signal) : undefined;
        if (blob) {
          const tag = renderToStaticMarkup(<img alt={slot.label} src={'data:' + blob.type + ';base64,'} />);
          const end = tag.lastIndexOf('"');
          await write(text + tag.slice(0, end));
          await write(await blob.arrayBuffer());
          text = tag.slice(end);
        } else {
          partial = true;
          text += renderToStaticMarkup(<span>{slot.raw}</span>);
        }
        text += doc.parts[index + 1];
      }
      await write(text + (format === 'html' ? '</body></html>' : ''));
    }
    signal.throwIfAborted();
    commit = true;
  } finally {
    await invoke('message_finish', { id, commit });
  }
  return raw ? 'raw' : partial ? 'partial' : 'done';
}
