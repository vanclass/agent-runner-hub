import { useContext, useEffect, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { PreviewContext, PreviewFooter } from './FocusedViewer';
import { Information, type ImageMetadata } from './ImagePanels';
import { HubContextMenu, type ContextMenuAnchor, type ContextMenuChild } from './HubContextMenu';
import { t, type MessageKey } from './i18n';
import { resetRotation, rotate, zoomBy, type Frame, type View } from './imageGeometry';
import { outputImage, type ImageSource } from './imageOutput';

import type { SelectionCommands } from './useImageSelection';

const icons = {
  copy: 'M7 4h14v13H7z M7 14l5-5 4 4 2-2 3 3 M16 8h.1 M3 8v13h14',
  save: 'M10 3H3v16h9 M3 16l6-6 4 4 M7 7h.1 M18 4v16 M14 16l4 4 4-4',
  copySelection: 'M9 9h12v12H9z M3 6V3h3 M10 3h4v2 M3 10v4h2',
  exportSelection: 'M12 3H3v18h18v-9 M11 13L21 3 M15 3h6v6',
  selectRegion: 'M3 8V3h5 M16 3h5v5 M3 16v5h5 M12 12l9 3-4 2-2 4z',
  selectAll: 'M3 7V3h4 M11 3h2 M17 3h4v4 M21 11v2 M21 17v4h-4 M13 21h-2 M7 21H3v-4 M3 13v-2 M8 8h8v8H8z',
  deselect: 'M3 8V3h5 M16 3h5v5 M3 16v5h5 M16 21h5v-5 M9 9l6 6 M15 9l-6 6',
  hide: 'M3 3l18 18 M9 5.5Q16 3 22 12l-3 4 M6 7l-4 5q6 9 14 6 M10 10a3 3 0 0 0 4 4',
  show: 'M2 12Q12-2 22 12Q12 26 2 12Z M9 12a3 3 0 1 0 6 0a3 3 0 1 0-6 0',
  clockwise: 'M21 4v6h-6 M21 10a9 9 0 1 0-2 8',
  counterclockwise: 'M3 4v6h6 M3 10a9 9 0 1 1 2 8',
  reset: 'M3 4v6h6 M3 10a9 9 0 1 1 2 8 M10 10h5v5h-5z',
  zoomIn: 'M3 10a7 7 0 1 0 14 0a7 7 0 1 0-14 0 M15 15l6 6 M7 10h6 M10 7v6',
  zoomOut: 'M3 10a7 7 0 1 0 14 0a7 7 0 1 0-14 0 M15 15l6 6 M7 10h6',
  fit: 'M3 5h18v14H3z M7 9h10v6H7z',
  actual: 'M3 10l3-2v9 M16 10l3-2v9 M12 10v.1 M12 15v.1',
  help: 'M3 6h18v13H3z M7 10h.1 M12 10h.1 M17 10h.1 M8 15h8',
  fullscreen: 'M3 9V3h6 M15 3h6v6 M21 15v6h-6 M9 21H3v-6',
  close: 'M5 5l14 14 M19 5L5 19',
};

function icon(id: keyof typeof icons) {
  return <svg viewBox="0 0 24 24" stroke="currentColor" fill="none" strokeWidth="1.8"
    strokeLinecap="round" strokeLinejoin="round"><path d={icons[id]} /></svg>;
}

export function ImageMenu({ host, source, frame, turns, change, center, selection, metadata, scale }: {
  metadata?: ImageMetadata; scale?: number;
  selection: SelectionCommands;
  host: RefObject<HTMLDivElement>; source: ImageSource; frame?: Frame; turns: number;
  change: (update: (current: View) => View) => void; center: (zoom: View['zoom']) => void;
}) {
  const viewer = useContext(PreviewContext)!;
  const { panel, setPanel, dismissPanel, file, notice, pending, notify: setNotice, properties } = viewer;
  const [anchor, setAnchor] = useState<ContextMenuAnchor & { inside: boolean }>();
  const { region, hidden } = selection;
  const dialog = host.current?.closest('dialog');

  async function perform(action: 'copy' | 'save', crop = false) {
    if (pending.current) return;
    pending.current = true;
    try {
      setNotice({ key: action === 'copy' ? 'imageMenu.copying' : 'imageMenu.saving' });
      await outputImage(source, turns, action, crop ? region : undefined);
      setNotice(action === 'copy' ? { key: 'imageMenu.copied' } : undefined);
    } catch (error) {
      const key = action === 'save' ? error === 'original' ? 'imageMenu.original'
        : error === 'extension' ? 'imageMenu.extension' : 'imageMenu.saveFailed'
        : 'imageMenu.copyFailed';
      setNotice({ key, error: true });
    } finally { pending.current = false; }
  }

  function zoom(factor: number) {
    if (frame) change(view => zoomBy(frame, view, factor, { x: frame.width / 2, y: frame.height / 2 }));
  }
  const actions = {
    copy: () => perform('copy'), save: () => perform('save'),
    copySelection: () => perform('copy', true), exportSelection: () => perform('save', true),
    selectRegion: selection.selectRegion, selectAll: selection.selectAll, deselect: selection.clear,
    hide: selection.toggle, show: selection.toggle,
    clockwise: () => frame && change(view => rotate(frame, view, 1)),
    counterclockwise: () => frame && change(view => rotate(frame, view, -1)),
    reset: () => frame && change(view => resetRotation(frame, view)),
    zoomIn: () => zoom(1.2), zoomOut: () => zoom(1 / 1.2),
    fit: () => center('fit'), actual: () => center(1),
    help: () => setPanel('help'), info: () => setPanel('info'),
    fullscreen: viewer.toggle, close: viewer.close,
  };
  type Command = keyof typeof actions;
  function item(id: Exclude<Command, 'info'>, secondaryText?: string): ContextMenuChild {
    const label = region && id === 'copy' ? 'copyFull' : region && id === 'save' ? 'saveFull' : id;
    return { id, label: t(`imageMenu.${label}`), icon: icon(id), secondaryText, select: actions[id] };
  }
  useEffect(() => {
    const element = host.current!;
    const modal = element.closest('dialog')!;
    function show(x: number, y: number) {
      const rect = element.getBoundingClientRect();
      const inside = selection.contains({ x: x - rect.left, y: y - rect.top });
      if (!inside) file.inspect();
      setAnchor({ x, y, invoker: modal, inside });
    }
    function context(event: MouseEvent) {
      if (!element.contains(event.target as Node)) return;
      event.preventDefault();
      event.stopPropagation();
      show(event.clientX, event.clientY);
    }
    function key(event: KeyboardEvent) {
      if (event.altKey || event.metaKey || event.isComposing || (event.target as Element).closest('dialog') !== modal) return;
      if (!anchor && (event.target as Element).closest('.hub-context-menu')) return;
      const key = event.key.toLowerCase();
      if (event.key === 'Escape' && !anchor && (event.repeat || panel || selection.escape())) {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat && panel) dismissPanel();
        return;
      }
      if (panel && !anchor && event.ctrlKey && key === 'c') {
        event.stopPropagation();
        return;
      }
      if (panel === 'help' && !anchor && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
        event.stopPropagation();
        return;
      }
      if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
        event.preventDefault();
        event.stopPropagation();
        const rect = element.getBoundingClientRect();
        show(rect.left + rect.width / 2, rect.top + rect.height / 2);
        return;
      }
      let command: Command | undefined;
      if (event.ctrlKey) {
        switch (event.key.toLowerCase()) {
          case 'c': if (!event.shiftKey) command = region ? 'copySelection' : 'copy'; break;
          case 's': command = !event.shiftKey ? 'save' : region ? 'exportSelection' : undefined; break;
          case 'a': if (!event.shiftKey) command = 'selectAll'; break;
          case 'h': if (region && !event.shiftKey) command = hidden ? 'show' : 'hide'; break;
          case '0': command = 'fit'; break;
          case '1': command = 'actual'; break;
          case '=': case '+': command = 'zoomIn'; break;
          case '_': case '-': command = 'zoomOut'; break;
        }
      } else if (!event.shiftKey && (key === 'i' || event.key === 'F1')) {
        command = key === 'i' ? 'info' : 'help';
      } else if (key === 'r') {
        command = event.shiftKey ? 'counterclockwise' : 'clockwise';
      } else if (anchor && event.key === 'F11' && !event.shiftKey) command = 'fullscreen';
      if (!command) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat && ['copy', 'save', 'copySelection', 'exportSelection', 'hide', 'show', 'fullscreen'].includes(command)) return;
      if (command === 'info' || command === 'help') {
        if (event.repeat) return;
        if (!anchor && command === panel) return dismissPanel();
      }
      if (anchor) { setAnchor(undefined); modal.focus({ preventScroll: true }); }
      actions[command]();
    }
    function protectFocus(event: PointerEvent) {
      if (anchor && (event.target as Element).matches('.image-menu-shield')) event.preventDefault();
    }
    window.addEventListener('pointerdown', protectFocus, true);
    modal.addEventListener('contextmenu', context);
    // Resolve image layers before React bubbles keys from portals to the gallery or fullscreen handler.
    modal.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('pointerdown', protectFocus, true);
      modal.removeEventListener('contextmenu', context);
      modal.removeEventListener('keydown', key, true);
    };
  });

  return <>
    {notice && <output role={notice.error ? 'alert' : 'status'} className="image-notice">{t(notice.key)}</output>}
    <PreviewFooter>
      {frame && <span className="preview-resolution">{metadata?.width ?? frame.image.width} × {metadata?.height ?? frame.image.height}</span>}
      {scale && <span className="preview-transform"><span>{Number((scale * 100).toFixed(2))}%</span> <span>{turns * 90}°</span></span>}
    </PreviewFooter>
    {properties && createPortal(<Information metadata={metadata} file={file} image={frame?.image}
      turns={turns} scale={scale} region={region} />, properties)}
    {anchor && dialog && <>
      {createPortal(<div className="image-menu-shield" />, dialog)}
      <HubContextMenu modal={dialog} anchor={anchor} label={t('imageMenu.actions')}
        onDismiss={() => {
          setAnchor(undefined);
          (dialog.querySelector<HTMLElement>('.image-panel') ?? dialog).focus({ preventScroll: true });
        }}
        groups={anchor.inside && region ? [
          [item('copySelection', 'Ctrl+C'), item('exportSelection', 'Ctrl+Shift+S'),
            item('deselect', 'Escape'), item('selectAll', 'Ctrl+A')],
          [item('copy'), item('save', 'Ctrl+S')],
        ] : [
          [file.item('open'), file.item('reveal')],
          [file.item('copyFile'), file.item('path'),
            { ...file.item('saveAs'), label: t('imageMenu.saveOriginal') }, file.item('info')],
          [item('copy', region ? undefined : 'Ctrl+C'), item('save', 'Ctrl+S')],
          [item('selectRegion'), item('selectAll', 'Ctrl+A'),
            ...(region ? [item(hidden ? 'show' : 'hide', 'Ctrl+H')] : []),
            { id: 'rotate', label: t('imageMenu.rotate'), icon: icon('clockwise'), children: [
              item('clockwise', 'R'), item('counterclockwise', 'Shift+R'), item('reset'),
            ] },
            { id: 'zoom', label: t('imageMenu.zoom'), icon: icon('zoomIn'), children: [
              item('zoomIn', 'Ctrl++'), item('zoomOut', 'Ctrl+−'), item('fit', 'Ctrl+0'), item('actual', 'Ctrl+1'),
            ] }],
          [item('help', 'F1'), item('fullscreen', 'F11'),
            item('close', region || selection.armed || panel ? undefined : 'Escape')],
        ]} />
    </>}
  </>;
}
