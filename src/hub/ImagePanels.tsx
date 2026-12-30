import { useLayoutEffect, useRef, useState } from 'react';
import { writeText } from '@tauri-apps/plugin-clipboard-manager';
import { orientedSize, type Frame, type Region } from './imageGeometry';
import { attachmentName, previewFormat } from './previewCatalog';
import { t, type MessageKey } from './i18n';
import './imagePanels.css';

export type Panel = 'help' | 'info';
export type ImageMetadata = { mimeType?: string; byteLength?: number; width?: number; height?: number };
type Details = {
  metadata?: ImageMetadata; path?: string; image?: Frame['image'];
  turns: number; scale?: number; region?: Region;
};

function Shortcuts({ gallery }: { gallery?: boolean }) {
  function group(title: MessageKey, rows: [string, MessageKey][]) {
    return <section>
      <h4>{t(title)}</h4>
      <dl>{rows.map(([keys, label]) => <div key={keys}>
        <dt><kbd>{keys}</kbd></dt><dd>{t(label)}</dd>
      </div>)}</dl>
    </section>;
  }
  return <>
    {group('imageHelp.basic', [
      ['Ctrl+C', 'imageHelp.copy'], ['Ctrl+S', 'imageMenu.saveFull'],
      ['Ctrl+Shift+S', 'imageHelp.export'], [t('imageHelp.menu'), 'imageMenu.actions'],
      ['F1', 'imageMenu.help'], ['I', 'imageMenu.info'], ['Esc', 'imageHelp.escape'],
    ])}
    {group('imageHelp.selection', [
      ['Ctrl+A', 'imageMenu.selectAll'], ['Ctrl+H', 'imageHelp.hide'],
      [t('imageHelp.shiftDrag'), 'imageMenu.selectRegion'], [t('imageHelp.inside'), 'imageHelp.move'],
      [t('imageHelp.edges'), 'imageHelp.resize'], [t('imageHelp.outside'), 'imageMenu.deselect'],
    ])}
    {group('imageHelp.view', [
      [t('imageHelp.drag'), 'imageHelp.pan'], [t('imageHelp.wheel'), 'imageHelp.zoom'],
      [t('imageHelp.double'), 'imageHelp.toggle'], [t('imageHelp.middle'), 'imageMenu.fit'],
      ['Ctrl++', 'imageMenu.zoomIn'], ['Ctrl+−', 'imageMenu.zoomOut'],
      ['Ctrl+0', 'imageMenu.fit'], ['Ctrl+1', 'imageMenu.actual'], ['F11', 'imageMenu.fullscreen'],
      ...(gallery ? [['← / →', 'imageHelp.navigate'] as [string, MessageKey]] : []),
    ])}
    {group('imageHelp.rotation', [['R', 'imageMenu.clockwise'], ['Shift+R', 'imageMenu.counterclockwise']])}
  </>;
}

function aspect(w: number, h: number) {
  let a = w, b = h;
  while (b) [a, b] = [b, a % b];
  return `${w / a}:${h / a}`;
}

function Information({ metadata, image, path, turns, scale, region }: Details) {
  const [result, setResult] = useState<MessageKey>();
  const format = path ? previewFormat(path) : undefined;
  const mime = format?.mime ?? metadata?.mimeType;
  const type = mime?.split('/')[1]?.toUpperCase().replace('X-ICON', 'ICO').replace('SVG+XML', 'SVG');
  const size = metadata?.width && metadata.height ? { width: metadata.width, height: metadata.height } : image;
  const pixels = ({ width, height }: Frame['image']) => `${width} × ${height} px`;
  const rasterized = type === 'SVG' || type === 'ICO';
  function row(label: MessageKey, value?: string, copy?: MessageKey) {
    if (!value) return null;
    return <div><dt>{t(label)}</dt><dd><bdi>{value}</bdi>
      {copy && <button type="button" title={t(copy)} aria-label={t(copy)}
        onClick={() => writeText(value).then(() => setResult('imageInfo.copied'),
          () => setResult('imageMenu.copyFailed'))}>
        <svg aria-hidden="true" viewBox="0 0 24 24"><rect x="8" y="8" width="13" height="13" rx="2" />
          <path d="M15 5V3H3v12h2" /></svg>
      </button>}
    </dd></div>;
  }
  return <>
    <dl className="image-details">
      {path && row('imageInfo.filename', attachmentName(path), 'imageInfo.copyName')}
      {size && row(rasterized ? 'imageInfo.previewSize' : 'imageInfo.size', pixels(size))}
      {size && row(rasterized ? 'imageInfo.previewRatio' : 'imageInfo.ratio', aspect(size.width, size.height))}
      {row('imageInfo.format', type)}
      {format?.previewMime && row('imageInfo.preview', 'PNG')}
      {metadata?.byteLength != null && row('imageInfo.fileSize', t('imageInfo.bytes', { count: metadata.byteLength }))}
      {type && row('imageInfo.alpha', t(type === 'JPEG' ? 'imageInfo.no' :
        type === 'BMP' ? 'imageInfo.variant' : 'imageInfo.yes'))}
      {scale && row('imageInfo.zoom', Number((scale * 100).toFixed(2)) + '%')}
      {row('imageHelp.rotation', turns * 90 + '°')}
      {region && row('imageHelp.selection', pixels(orientedSize(region, turns)))}
      {row('imageInfo.path', path, 'imageMenu.path')}
    </dl>
    {result && <div role="status">{t(result)}</div>}
  </>;
}

export function ImagePanels({ panel, dismiss, open, gallery, ...details }: Details & {
  panel?: Panel; dismiss: () => void; open: (next: Panel) => void; gallery?: boolean;
}) {
  const content = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { content.current?.focus({ preventScroll: true }); }, [panel]);
  return <div className="image-tools" onDoubleClick={event => event.stopPropagation()}
    onAuxClick={event => event.stopPropagation()}>
    {panel && <div className="image-panel-shield" onPointerDown={event => {
      event.preventDefault();
      if (event.button === 0) dismiss();
    }} />}
    {(['help', 'info'] as const).map(id => {
      const name = t(`imageMenu.${id}`);
      return <button type="button" key={id} data-image-panel={id} aria-label={name}
        title={name + (id === 'help' ? ' (F1)' : ' (I)')} aria-expanded={panel === id}
        onClick={() => panel === id ? dismiss() : open(id)}>
        <svg viewBox="0 0 24 24" aria-hidden="true">{id === 'help' ? <>
          <rect x="1.5" y="5" width="21" height="14" rx="2" />
          <path d="M5 9h.2M8.5 9h.2M12 9h.2M15.5 9h.2M19 9h.2M5 12h.2M8.5 12h.2M12 12h.2M15.5 12h.2M19 12h.2M8 15h8" />
        </> : <><circle cx="12" cy="12" r="9.5" /><path d="M12 7.5v.2M11 11h1v5h1" /></>}</svg>
      </button>;
    })}
    {panel && <div key={panel} ref={content} tabIndex={-1} role="region" aria-label={t(`imageMenu.${panel}`)}
      className="image-panel">
      <h3>{t(`imageMenu.${panel}`)}</h3>
      {panel === 'help' ? <Shortcuts gallery={gallery} /> : <Information {...details} />}
    </div>}
  </div>;
}
