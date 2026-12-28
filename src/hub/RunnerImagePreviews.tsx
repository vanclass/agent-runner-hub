import { i18n, useHubTranslation, t, tr } from './i18n';
import { createContext, useLayoutEffect, useMemo, useReducer, useState } from 'react';
import { createPortal } from 'react-dom';
import { FocusedViewer } from './FocusedViewer';
import { ImageViewport } from './ImageViewport';
import { rejectRendering, type GeneratedImage, type OutputResource, type RunnerImages } from './runnerImages';
import './runnerImages.css';

export function RunnerImagePreviews({ images, inline }: { images: RunnerImages; inline: boolean }) {
  useHubTranslation();
  const preview = images.preview;
  const [, redraw] = useReducer(value => value + 1, 0);
  useLayoutEffect(() => images.mount(redraw), [images]);
  const pending = !preview && images.state === 'loading' ? images.selected?.image : undefined;
  const items = images.items;
  const options = useMemo(() => items.map((image, index) =>
    <option key={image.imageId} value={image.imageId}>{t('images.number', { index: index + 1 })} · {image.width} × {image.height}</option>
  ), [items, i18n.language]);
  if (!items.length && (images.placed || inline && images.state === 'empty'))
    return images.warning ? <p role="status" className="generated-image-warning">{tr(images.warning)}</p> : null;
  return <section className="generated-images" aria-label={t('images.label')} data-state={images.state}
    data-incomplete={!!images.warning}>
    <div className="generated-images-toolbar">
      <strong>{t('images.label')}</strong>
      <span role="status" className="generated-image-status">{images.state === 'loading' ? t('images.loading') : ''}{tr(images.detail)}</span>
      {!!items.length && <select aria-label={t('images.select')} value={images.selectedId}
        onChange={event => images.select(event.target.value)}>
        {options}
      </select>}
      <button type="button" disabled={!images.canRefresh || images.state === 'loading'}
        onClick={() => void images.refresh(true)}>{t('images.refresh')}</button>
    </div>
    {images.warning && <p role="status" className="generated-image-warning">{tr(images.warning)}</p>}
    {pending && <div className="generated-image-space" aria-hidden="true">
      <span style={{ width: pending.width, aspectRatio: pending.width + '/' + pending.height }} />
    </div>}
    {preview?.url && <ImageButton key={preview.url} item={preview} url={preview.url} />}
  </section>;
}

export const OutputImages = createContext<RunnerImages | undefined>(undefined);

export function imageWidth(image: GeneratedImage) {
  return `min(${image.width}px, calc(var(--image-limit) * ${image.width} / ${image.height}))`;
}

export function ImageButton({ item, url, inline }: {
  item: OutputResource; url: string; inline?: boolean;
}) {
  const { image } = item;
  const [enlarged, setEnlarged] = useState<Element | null>(null);
  useLayoutEffect(() => enlarged ? item.preview.pin() : undefined, [enlarged, item]);
  if (!image) return null;
  return <>
    <button className={inline ? 'output-image-open' : 'generated-image-preview'} type="button"
      style={inline ? { width: imageWidth(image) } : undefined}
      aria-label={t('images.enlarge')} onClick={event => setEnlarged(event.currentTarget.closest('.hub') ?? document.body)}>
      <img src={url} width={inline ? image.width : undefined} height={inline ? image.height : undefined}
        alt={t('images.verified')} draggable={false}
        loading={inline ? 'lazy' : 'eager'} onError={() => rejectRendering(item, url)} />
      {inline ? <span aria-hidden="true" /> :
        <span>{image.width} × {image.height} · {t('images.enlargeAction')}</span>}
    </button>
    {enlarged && createPortal(<FocusedViewer className="generated-image-dialog" onDismiss={() => setEnlarged(null)}>
      <ImageViewport url={url} name={t('images.verifiedEnlarged')} />
    </FocusedViewer>, enlarged)}
  </>;
}
