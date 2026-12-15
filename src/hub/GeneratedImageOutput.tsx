import { useContext, useEffect } from 'react';
import type { Content } from './runnerContent';
import { t, tr, useHubTranslation } from './i18n';
import { ImageButton, OutputImages } from './RunnerImagePreviews';
import { retainedPreview } from './runnerImages';

export function GeneratedImageOutput({ content, inline }: { content: Pick<Content, 'contentId'>; inline?: boolean }) {
  useHubTranslation();
  const images = useContext(OutputImages)?.images;
  const id = content.contentId;
  const retained = retainedPreview(content);
  useEffect(() => retained ? undefined : images?.show(id), [images, id, retained]);
  if (!images) return null;
  const item = retained ?? images.resource(id);
  if (item?.url) {
    const { image, url } = item;
    const button = <ImageButton key={url} inline images={images} image={image} url={url} />;
    if (inline) return <span className="output-image">{button}</span>;
    return <figure className="output-image">
      {button}
      <figcaption>{image.width} × {image.height} · {image.mimeType.slice(6).toUpperCase()} · {image.byteLength.toLocaleString()} B</figcaption>
    </figure>;
  }

  const retry = item ? ['failed', 'unavailable', 'evicted'].includes(item.state) : !images.discovering;
  const message = item?.state === 'evicted' ? t('images.evicted')
    : item?.detail ? tr(item.detail)
    : item ? t('runtime.images.verifying')
    : images.state === 'failed' || images.state === 'unsupported' || images.state === 'unavailable'
      ? tr(images.detail) : inline && !images.discovering ? t('images.missing') : t('images.waiting');
  const Status = inline ? 'span' : 'div';
  return <Status className="output-image" role="status">
    {message}
    {!retained && retry && (item || images.canRefresh) &&
      <button type="button" onClick={() => images.retry(id)}>{t('images.retry')}</button>}
  </Status>;
}
