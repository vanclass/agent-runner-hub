import { lazy, Suspense } from 'react';
import { FocusedViewer } from './FocusedViewer';
import { ImageViewport } from './ImageViewport';
import { TextPreview } from './TextPreview';
import { ArchivePreview } from './ArchivePreview';
import { t } from './i18n';
import type { LocalPreview } from './localPreviews';
import { previewFormat } from './previewCatalog';

const PdfPreview = lazy(() => import('./PdfPreview')
  .then(({ PdfPreview }) => ({ default: PdfPreview }))
  .catch(() => ({ default: () => <PreviewStatus unavailable /> })));

export function LocalPreviewViewer({ name, content, onDismiss, origin }: {
  origin?: import('./referenceContext').ReferenceContext;
  name?: string; content: LocalPreview; onDismiss: () => void;
}) {
  const text = content.kind === 'text';
  const format = text && name ? previewFormat(name) : undefined;
  const pdf = content.kind === 'pdf';
  const archive = content.kind === 'archive';
  return <FocusedViewer image={content.kind === 'image'} name={name} text={text ? content.text : undefined}
    original={content.kind === 'image' || 'path' in content ? { ...content, origin } : undefined} onDismiss={onDismiss}
    className={pdf ? 'focused-pdf-dialog' : text ? 'focused-text-dialog' : archive ? 'focused-archive-dialog' : undefined}>
    {content.kind === 'image' && <ImageViewport key={content.url} url={content.url} metadata={content}
      path={content.path} digest={content.digest} />}
    {content.kind === 'text' && <TextPreview text={content.text}
      syntax={format?.syntax} structuredMode={format?.structuredMode} />}
    {content.kind === 'pdf' && <Suspense fallback={<PreviewStatus />}>
      <PdfPreview bytes={content.bytes}
        loading={<PreviewStatus />} unavailable={<PreviewStatus unavailable />} />
    </Suspense>}
    {content.kind === 'archive' && <ArchivePreview entries={content.entries} />}
    {content.kind === 'loading' && <PreviewStatus />}
    {content.kind === 'unavailable' && <PreviewStatus unavailable />}
  </FocusedViewer>;
}

function PreviewStatus({ unavailable = false }: { unavailable?: boolean }) {
  return <p role="status">{unavailable ? `${t('preview.unavailable')} ${t('preview.escape')}` : t('preview.loading')}</p>;
}
