import { t } from './i18n';
import { createContext, useContext, useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { FocusedViewer } from './FocusedViewer';
import { ImageViewport } from './ImageViewport';
import { rejectRendering, type GeneratedImage, type OutputResource, type RunnerImages } from './runnerImages';
import './runnerImages.css';

export const OutputImages = createContext<RunnerImages | undefined>(undefined);

export function imageWidth(image: GeneratedImage) {
  return `min(${image.width}px, calc(var(--image-limit) * ${image.width} / ${image.height}))`;
}

export function ImageButton({ item, url }: {
  item: OutputResource; url: string;
}) {
  const { image } = item;
  const images = useContext(OutputImages);
  const [enlarged, setEnlarged] = useState<Element | null>(null);
  useLayoutEffect(() => enlarged ? item.preview.pin() : undefined, [enlarged, item]);
  if (!image) return null;
  return <>
    <button className="output-image-open" type="button" style={{ width: imageWidth(image) }}
      aria-label={t('images.enlarge')} onClick={event => setEnlarged(event.currentTarget.closest('.hub') ?? document.body)}>
      <img src={url} width={image.width} height={image.height} alt={t('images.verified')} draggable={false}
        loading="lazy" onError={() => rejectRendering(item, url)} />
      <span aria-hidden="true" />
    </button>
    {enlarged && createPortal(<FocusedViewer image
      original={{ byteLength: image.byteLength, ...images?.originalFor(item) }} className="generated-image-dialog" onDismiss={() => setEnlarged(null)}>
      <ImageViewport key={url} url={url} metadata={image}
        name={t('images.verifiedEnlarged')} />
    </FocusedViewer>, enlarged)}
  </>;
}
