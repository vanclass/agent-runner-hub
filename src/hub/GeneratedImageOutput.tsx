import { useContext, useLayoutEffect, useReducer, useRef } from 'react';
import type { Content } from './runnerContent';
import { t, tr, useHubTranslation } from './i18n';
import { ImageButton, imageWidth, OutputImages } from './RunnerImagePreviews';
import { imagePlacement } from './runnerImages';

export function GeneratedImageOutput({ content, inline }: { content: Pick<Content, 'contentId'>; inline?: boolean }) {
  useHubTranslation();
  const images = useContext(OutputImages);
  const id = content.contentId;
  const placement = imagePlacement(content);
  const retired = placement?.retired;
  const item = retired ? placement.resource : images?.resource(id);
  const node = useRef<HTMLElement>(null);
  const [, redraw] = useReducer(value => value + 1, 0);
  useLayoutEffect(() => {
    if (!placement) return;
    placement.listeners.add(redraw);
    return () => { placement.listeners.delete(redraw); };
  }, [placement]);
  useLayoutEffect(() => {
    if (!images || !placement || !node.current) return;
    let hide: (() => void) | undefined;
    let disposed = false;
    const observer = new IntersectionObserver(entries => {
      if (disposed) return;
      const entry = entries[entries.length - 1];
      if (entry.isIntersecting) {
        hide ??= images.show(id, placement);
      } else {
        hide?.();
        hide = undefined;
      }
    });
    observer.observe(node.current);
    return () => { disposed = true; observer.disconnect(); hide?.(); };
  }, [images, placement, id, retired]);
  if (!images || !placement) return null;
  const Status = inline ? 'span' : 'figure';

  const retry = item ? ['failed', 'unavailable'].includes(item.state) : !images.discovering;
  const restorable = retired && !!item?.retained && images.canReadRetained;
  const message = retired && item?.state === 'evicted' && !item.retained ? t('images.evicted') + ' · ' + t('runtime.images.ownerEnded')
    : retired && item?.retained && !images.canReadRetained && !item.detail ? t('runtime.images.retainedUnavailable')
    : retired && !item ? t('runtime.images.connectionUnavailable')
    : item?.detail ? tr(item.detail)
    : item ? t('runtime.images.verifying')
    : images.state === 'failed' || images.state === 'unsupported' || images.state === 'unavailable'
      ? tr(images.detail) : inline && !images.discovering ? t('images.missing') : t('images.waiting');
  const image = item?.image;
  return <Status ref={node} className="output-image">
    {item?.url ? <ImageButton key={item.url} inline item={item} url={item.url} /> :
      <span role="status" className={image && !retry && !retired ? 'output-image-pending' : undefined}
        style={image && !retry && !retired ? { width: imageWidth(image), aspectRatio: image.width + '/' + image.height } : undefined}>
        {message}
        {(!retired || restorable) && retry && (item || images.canRefresh) &&
          <button type="button" onClick={() => images.retry(id, placement)}>{t('images.retry')}</button>}
      </span>}
    {!inline && image && <figcaption>{image.width} × {image.height} · {image.mimeType.slice(6).toUpperCase()} · {image.byteLength.toLocaleString()} B</figcaption>}
  </Status>;
}
