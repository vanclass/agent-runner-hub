import { useHubTranslation, t, tr } from './i18n';
import { createContext, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { FocusedViewer } from './FocusedViewer';
import { ImageViewport } from './ImageViewport';
import type { GeneratedImage, RunnerImages } from './runnerImages';
import './runnerImages.css';

export function RunnerImagePreviews({ images, inline }: { images: RunnerImages; inline: boolean }) {
  useHubTranslation();
  const preview = images.preview;
  useEffect(() => images.mount(), [images]);
  const items = images.items;
  if (!items.length && (images.placed || inline && images.state === 'empty'))
    return images.warning ? <p role="status" className="generated-image-warning">{tr(images.warning)}</p> : null;
  return <section className="generated-images" aria-label={t('images.label')} data-state={images.state}
    data-incomplete={!!images.warning}>
    <div className="generated-images-toolbar">
      <strong>{t('images.label')}</strong>
      <span role="status" className="generated-image-status">{images.state === 'loading' ? t('images.loading') : ''}{tr(images.detail)}</span>
      {!!items.length && <select aria-label={t('images.select')} value={images.selectedId}
        onChange={event => images.select(event.target.value)}>
        {items.map((image, index) => <option key={image.imageId} value={image.imageId}>{t('images.number', { index: index + 1 })} · {image.width} × {image.height}</option>)}
      </select>}
      <button type="button" disabled={!images.canRefresh || images.state === 'loading'}
        onClick={() => void images.refresh(true)}>{t('images.refresh')}</button>
    </div>
    {images.warning && <p role="status" className="generated-image-warning">{tr(images.warning)}</p>}
    {preview?.url && <ImageButton key={preview.url} images={images} url={preview.url} image={preview.image} />}
  </section>;
}

// A fresh snapshot wakes image consumers inside memoized Markdown trees.
export const OutputImages = createContext<{ images: RunnerImages } | undefined>(undefined);

export function ImageButton({ images, image, url, inline }: {
  images: RunnerImages; image: GeneratedImage; url: string; inline?: boolean;
}) {
  const [enlarged, setEnlarged] = useState<Element | null>(null);
  useEffect(() => enlarged ? images.focus(image.imageId, url) : undefined, [enlarged, images, image, url]);
  return <>
    <button className={inline ? 'output-image-open' : 'generated-image-preview'} type="button"
      style={inline ? { width: `min(${image.width}px, calc(var(--image-limit) * ${image.width} / ${image.height}))` } : undefined}
      aria-label={t('images.enlarge')} onClick={event => setEnlarged(event.currentTarget.closest('.hub') ?? document.body)}>
      <img src={url} width={inline ? image.width : undefined} height={inline ? image.height : undefined}
        alt={t('images.verified')} draggable={false}
        onError={() => images.rejectRendering(image.imageId, url)} />
      {inline ? <span aria-hidden="true" /> :
        <span>{image.width} × {image.height} · {t('images.enlargeAction')}</span>}
    </button>
    {enlarged && createPortal(<FocusedViewer className="generated-image-dialog" onDismiss={() => setEnlarged(null)}>
      <ImageViewport url={url} name={t('images.verifiedEnlarged')} />
    </FocusedViewer>, enlarged)}
  </>;
}
