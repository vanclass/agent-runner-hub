import { useMemo } from 'react';
import { t } from './i18n';
import { renderDocument } from './markdownDocument';

export function MarkdownPreview({ text }: { text: string }) {
  const content = useMemo(() => renderDocument(text), [text]);
  return <section className="preview-markdown" aria-label={t('preview.markdownView')} tabIndex={0}>
    <article>{content ?? <p role="status">{t('preview.markdownUnavailable')}</p>}</article>
  </section>;
}
