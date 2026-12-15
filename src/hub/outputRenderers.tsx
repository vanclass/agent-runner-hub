import { memo, useMemo, type ComponentType } from 'react';
import { GeneratedImageOutput } from './GeneratedImageOutput';
import { richRenderers } from './RichOutput';
import { renderDocument } from './markdownDocument';
import { t } from './i18n';
import type { Content } from './runnerContent';

type Props = { content: Content; copy: (text: string) => void; fallback: React.ReactNode };

const AgentMessage = memo(function AgentMessage({ content, copy, fallback }: Props) {
  const document = useMemo(() => renderDocument(content.text, text =>
    <button type="button" className="code-copy" aria-label={t('preview.copy')} title={t('preview.copy')}
      onClick={() => copy(text)}>⧉</button>, content.images,
    image => <GeneratedImageOutput content={image} inline />), [content, copy]);
  return document ? <article className="preview-markdown output-message">
    {content.images && <button type="button" className="code-copy" title={t('preview.copy')}
      aria-label={t('preview.copy')} onClick={() => copy(content.text)}>⧉</button>}
    {document}
  </article> : fallback;
});

export const outputRenderers: ReadonlyMap<string, ComponentType<Props>> = new Map<string, ComponentType<Props>>([
  ['agent_message', AgentMessage],
  ['generated_image', GeneratedImageOutput],
  ...richRenderers,
]);
