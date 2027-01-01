import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { HubModal } from './HubModal';
import { FocusedViewer } from './FocusedViewer';
import { ImageViewport } from './ImageViewport';
import { t, tr, useHubTranslation } from './i18n';
import { rejectRendering, type OutputResource, type RunnerImages } from './runnerImages';
import './runnerGallery.css';

type Source = Pick<RunnerImages, 'showGallery' | 'retryResource' | 'warning' | 'canReadRetained' | 'resource' | 'originalFor'>;
type Inventory = RunnerImages['collection']['value'];

export function RunnerGallery({ images }: { images: RunnerImages }) {
  useHubTranslation();
  useLayoutEffect(() => images.mount(), [images]);
  const { collection } = images;
  useSyncExternalStore(collection.subscribe, collection.snapshot);
  const inventory = collection.value;
  const [host, setHost] = useState<Element | null>(null);
  if (!inventory.count && host) setHost(null);
  if (!inventory.count) return null;
  const label = t('images.total', { total: inventory.count });
  return <>
    <button type="button" className="gallery-entry" title={label} aria-label={label}
      onClick={event => setHost(event.currentTarget.closest('.hub') ?? document.body)}>
      <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
        <rect x="2" y="3" width="16" height="14" rx="2" />
        <circle cx="7" cy="8" r="1.4" />
        <path d="m3 15 4-4 3 3 4-5 4 5" />
      </svg>
      <span>{inventory.count}</span>
    </button>
    {host && createPortal(<Gallery images={images} inventory={inventory} close={() => setHost(null)} />, host)}
  </>;
}

function Gallery({ images, inventory, close }: { images: Source; inventory: Inventory; close: () => void }) {
  const [filter, select] = useState<object>();
  const [current, view] = useState<OutputResource>();
  const group = inventory.groups.find(page => page.identity === filter);
  const { items, count } = group ?? inventory;
  const index = current ? items.indexOf(current) : -1;
  const grid = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDetailsElement>(null);
  if (filter && !group) select(undefined);
  if (current && index < 0) view(undefined);
  useLayoutEffect(() => { grid.current!.scrollTop = 0; }, [filter]);
  useLayoutEffect(() => current ? images.showGallery(current) : undefined, [current, images]);

  const numbers = new Map<OutputResource, number>();
  if (!group) for (const page of inventory.groups)
    for (const item of page.items) numbers.set(item, page.number);
  const title = (page?: Inventory['groups'][number]) => page ? page.number + 'P' : t('images.all');
  const option = (page?: Inventory['groups'][number]) =>
    <button type="button" key={page?.number ?? 'all'} aria-pressed={group === page} onClick={() => {
      select(page?.identity);
      menu.current!.open = false;
      menu.current!.querySelector('summary')!.focus();
    }}>
      {title(page)} <span>{page?.count ?? inventory.count}</span>
    </button>;
  const move = (delta: number) => {
    const next = items[index + delta];
    if (next) view(next);
  };

  return <>
    <HubModal className="image-gallery" aria-label={t('images.label')} onDismiss={close}
      onKeyDown={event => {
        if (event.key === 'Escape' && menu.current?.open) {
          event.preventDefault();
          menu.current.open = false;
          menu.current.querySelector('summary')!.focus();
        }
      }}>
      <header>
        <strong>{t('images.label')} <span>{count}</span></strong>
        <details ref={menu} onBlur={event => {
          if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
        }}>
          <summary aria-label={t('images.filter')}>{title(group)}</summary>
          <div>{option()}{inventory.groups.map(option)}</div>
        </details>
        <button type="button" aria-label={t('images.close')} onClick={close}>×</button>
      </header>
      <div ref={grid} className="gallery-grid">
        {items.map(item => <Thumbnail key={item.imageId} item={item} page={numbers.get(item)}
          images={images} open={() => view(item)} />)}
        {!count && <p role="status">{group?.status === 'available' ? t('images.empty')
          : group?.status === 'pending' ? t('runtime.images.discovering') : t('images.unavailable')}</p>}
        {images.warning && !group && <p role="status">{tr(images.warning)}</p>}
      </div>
    </HubModal>
    {current && index >= 0 && <FocusedViewer image className="generated-image-dialog" onDismiss={() => view(undefined)}
      onKeyDown={event => {
        if ((event.target as Element).closest('[role=menu], .image-tools .image-panel')) return;
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault();
          // The focused panel button belongs to the outgoing image.
          if ((event.target as Element).closest('.image-tools')) event.currentTarget.focus({ preventScroll: true });
          move(event.key === 'ArrowLeft' ? -1 : 1);
        }
      }}>
      {current.url ? <ImageViewport key={current.imageId + current.url} url={current.url}
        metadata={current.image} original={images.originalFor(current)} gallery name={t('images.verifiedEnlarged')} />
        : <div className="focused-image-viewport"><Pending images={images} item={current} /></div>}
      <div className="gallery-navigation">
        <button type="button" aria-disabled={!index} aria-label={t('images.previous')} onClick={() => move(-1)}>‹</button>
        <span aria-live="polite">{index + 1} / {count}</span>
        <button type="button" aria-disabled={index === count - 1} aria-label={t('images.next')} onClick={() => move(1)}>›</button>
      </div>
    </FocusedViewer>}
  </>;
}

function Thumbnail({ images, item, page, open }: {
  images: Source; item: OutputResource; page?: number; open: () => void;
}) {
  const tile = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useLayoutEffect(() => {
    const observer = new IntersectionObserver(entries => setVisible(entries[entries.length - 1].isIntersecting));
    observer.observe(tile.current!);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => visible ? images.showGallery(item) : undefined, [images, item, visible]);
  const url = visible && item.url;
  return <div ref={tile} className="gallery-tile" data-image-id={item.imageId}>
    {url ? <button type="button" aria-label={t('images.enlarge')} onClick={open}>
      <img src={url} alt={t('images.verified')} draggable={false} onError={() => rejectRendering(item, url)} />
    </button> : visible && <Pending images={images} item={item} />}
    {page !== undefined && <small>{page}P</small>}
  </div>;
}

function Pending({ item, images }: { item: OutputResource; images: Source }) {
  if (item.retained && images.resource(item.imageId) !== item && !images.canReadRetained)
    return <span>{t('runtime.images.retainedUnavailable')}</span>;
  return <span role="status">{item.detail ? tr(item.detail) : t('runtime.images.verifying')}
    {(item.state === 'failed' || item.state === 'unavailable') &&
      <button type="button" onClick={() => images.retryResource(item)}>{t('images.retry')}</button>}
  </span>;
}
