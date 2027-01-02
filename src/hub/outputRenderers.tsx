import { Fragment, memo, useMemo, type ComponentType } from 'react';
import { MessageFooter } from './MessageFooter';
import { GeneratedImageOutput } from './GeneratedImageOutput';
import { richRenderers } from './RichOutput';
import { parseDocument, renderParsedDocument } from './markdownDocument';
import { t } from './i18n';
import type { Content } from './runnerContent';
import { historySource, type HistoryPage } from './runnerPageHistory';
import type { HistoryImages } from './runnerPageImages';
import { TerminalLine } from './TerminalLine';
import type { Block } from './pageContent';
import { agentImageKey, agentReference, ordinaryImageReference, plainAgentPath } from './agentReferences';
import type { Message } from './messageExport';
import { AgentReferenceView } from './AgentReferenceView';
import { previewFormat } from './previewCatalog';

type Props = { content: Content; copy: (text: string) => void; fallback: React.ReactNode;
  readMarkdown?: Block['readMarkdown'] };

function agentDocument(message: Message, copy: Props['copy'], reconstructed = false) {
  const { source, readMarkdown, images, blockOrdinaryImages, protectedImages } = message;
  const tokens = readMarkdown ? readMarkdown() : parseDocument(source);
  const document = renderParsedDocument(tokens, text =>
    <button type="button" className="code-copy" aria-label={t('preview.copy')} title={t('preview.copy')}
      onClick={() => copy(text)}>⧉</button>, images,
    image => <GeneratedImageOutput content={image} inline />, {
      link(href, label, raw) {
        const reference = agentReference(href, raw, message.origin);
        return reference ? <AgentReferenceView reference={reference} copy={copy}>{label}</AgentReferenceView> : <span>{label}</span>;
      },
      text(value) {
        const path = plainAgentPath(value);
        if (!path) return value;
        const { start, end, reference } = path;
        return <>{value.slice(0, start)}
          <AgentReferenceView reference={reference} copy={copy}>{value.slice(start, end)}</AgentReferenceView>
          {value.slice(end)}
        </>;
      },
      imageKey: agentImageKey,
      image: blockOrdinaryImages ? undefined : (href, label, raw, protectedKeys) => {
        const reference = ordinaryImageReference(href, raw, protectedKeys, protectedImages, message.origin);
        return reference?.kind === 'local' && previewFormat(reference.target)?.category === 'image'
          ? <AgentReferenceView reference={reference} copy={copy} inline>{label}</AgentReferenceView>
          : reference && reference.kind !== 'web'
            ? <AgentReferenceView reference={reference} copy={copy}>{raw}</AgentReferenceView> : <span>{raw}</span>;
      },
    });
  if (!document && reconstructed) return;
  return <article className="preview-markdown output-message">
    {document ?? <pre>{source}</pre>}
    <MessageFooter message={message} />
  </article>;
}

const AgentMessage = memo(function AgentMessage({ content, copy, fallback, readMarkdown }: Props) {
  return useMemo(() => agentDocument({ source: content.text, origin: content.origin, images: content.images, readMarkdown,
    blockOrdinaryImages: content.blockOrdinaryImages }, copy),
    [content, copy, readMarkdown]) ?? fallback;
});

export function historyOutput(history: HistoryPage, copy: Props['copy'], suffix: string, images?: HistoryImages, long = false) {
  const output: React.ReactNode[] = [];
  let cursor = 0;
  let nextFigure = 0;
  const figures = images?.figures ?? [];
  function ordinary(end: number, tail = '') {
    if (cursor >= end && !tail) return;
    // TerminalLine expects absolute, reset-prefixed styles. History SGR
    // comes exclusively from the sanitized assembly, never user input.
    const line = (history.text.slice(cursor, end) + tail).replace(/\x1b\[(?!0m)/g, '\x1b[0;');
    output.push(<TerminalLine key={'row' + cursor} line={line} theme={{}} />);
    cursor = end;
  }
  function figuresThrough(end: number) {
    while (nextFigure < figures.length && figures[nextFigure].at <= end) {
      const { at, content } = figures[nextFigure];
      if (at > cursor) ordinary(at);
      output.push(<GeneratedImageOutput key={'figure' + nextFigure++} content={content} />);
    }
  }
  for (const message of history.messages ?? []) {
    const source = historySource(history, message);
    const document = source?.trim() && agentDocument({ source, origin: message.markdown?.origin, images: images?.inline.get(message.start),
      blockOrdinaryImages: images?.unmatchedInline, protectedImages: images?.protectedImages.get(message.start) },
      copy, !message.markdown);
    if (!document) continue;
    const start = message.start;
    figuresThrough(start);
    ordinary(start);
    output.push(<Fragment key={start}>{document}</Fragment>);
    cursor = message.end;
  }
  if (!long && !output.length && !figures.length) return;
  figuresThrough(history.text.length);
  ordinary(history.text.length, suffix);
  return output;
}

export const outputRenderers: ReadonlyMap<string, ComponentType<Props>> = new Map<string, ComponentType<Props>>([
  ['agent_message', AgentMessage],
  ['generated_image', GeneratedImageOutput],
  ...richRenderers,
]);
