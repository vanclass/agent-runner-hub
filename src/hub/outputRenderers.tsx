import { Fragment, memo, useMemo, type ComponentType } from 'react';
import { GeneratedImageOutput } from './GeneratedImageOutput';
import { richRenderers } from './RichOutput';
import { parseDocument, renderParsedDocument } from './markdownDocument';
import { t } from './i18n';
import type { Content } from './runnerContent';
import type { HistoryMessage, HistoryPage } from './runnerPageHistory';
import { TerminalLine } from './TerminalLine';
import { sgr, type Block } from './pageContent';

type Props = { content: Content; copy: (text: string) => void; fallback: React.ReactNode;
  readMarkdown?: Block['readMarkdown'] };

function agentDocument(source: string, copy: Props['copy'], images?: Content['images'],
  tokens = parseDocument(source)) {
  const document = renderParsedDocument(tokens, text =>
    <button type="button" className="code-copy" aria-label={t('preview.copy')} title={t('preview.copy')}
      onClick={() => copy(text)}>⧉</button>, images,
    image => <GeneratedImageOutput content={image} inline />);
  return document && <article className="preview-markdown output-message">
    {images && <button type="button" className="code-copy" title={t('preview.copy')}
      aria-label={t('preview.copy')} onClick={() => copy(source)}>⧉</button>}
    {document}
  </article>;
}

const AgentMessage = memo(function AgentMessage({ content, copy, fallback, readMarkdown }: Props) {
  return useMemo(() => agentDocument(content.text, copy, content.images, readMarkdown?.()),
    [content, copy, readMarkdown]) ?? fallback;
});

// Only offsets recorded for the presenter's inline style can supply
// missing delimiters. Coalesced slices may contain several Hub SGR runs.
function historySource({ text }: HistoryPage, message: HistoryMessage) {
  let cursor = message.start, source = '';
  for (const span of message.code ?? []) {
    const value = text.slice(span.start, span.end).replace(sgr, '');
    if (!value || /[\r\n]|``/.test(value)) return;
    const delimiter = value.includes('`') ? '``' : '`';
    const pad = value.trim() && (/^`|`$/.test(value) || value.startsWith(' ') && value.endsWith(' ')) ? ' ' : '';
    source += text.slice(cursor, span.start) + delimiter + pad + value + pad + delimiter;
    cursor = span.end;
  }
  source += text.slice(cursor, message.end);
  if (message.framed) {
    if (!source.startsWith('\r\n\r\n') || !source.endsWith('\r\n')) return;
    source = source.slice(4, -2);
  }
  return source.replaceAll('\r\n', '\n');
}

export function historyOutput(history: HistoryPage, copy: Props['copy'], suffix: string) {
  const output: React.ReactNode[] = [];
  let cursor = 0;
  function ordinary(end: number, tail = '') {
    if (cursor >= end && !tail) return;
    // TerminalLine expects absolute, reset-prefixed styles. History SGR
    // comes exclusively from the sanitized assembly, never user input.
    const line = (history.text.slice(cursor, end) + tail).replace(/\x1b\[(?!0m)/g, '\x1b[0;');
    output.push(<TerminalLine key={'row' + cursor} line={line} theme={{}} />);
  }
  for (const message of history.messages ?? []) {
    const source = historySource(history, message);
    const document = source?.trim() && agentDocument(source, copy);
    if (!document) continue;
    const start = message.start + (message.framed ? 4 : 0);
    ordinary(start ? start - 2 : 0);
    output.push(<Fragment key={start}>{document}</Fragment>);
    cursor = message.end + (message.framed ? 0 : 2);
  }
  if (!output.length) return;
  ordinary(history.text.length, suffix);
  return output;
}

export const outputRenderers: ReadonlyMap<string, ComponentType<Props>> = new Map<string, ComponentType<Props>>([
  ['agent_message', AgentMessage],
  ['generated_image', GeneratedImageOutput],
  ...richRenderers,
]);
