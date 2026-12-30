import { useContext, useEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { invoke } from '@tauri-apps/api/core';
import { writeText } from '@tauri-apps/plugin-clipboard-manager';
import { ImageDialog } from './FocusedViewer';
import { ImagePanels, type ImageMetadata, type Panel } from './ImagePanels';
import { HubContextMenu, type ContextMenuAnchor, type ContextMenuItem } from './HubContextMenu';
import { t, type MessageKey } from './i18n';
import { resetRotation, rotate, zoomBy, type Frame, type View } from './imageGeometry';
import { outputImage, type ImageSource } from './imageOutput';

import type { SelectionCommands } from './useImageSelection';

export function ImageMenu({ host, source, frame, turns, change, center, selection, metadata, gallery, scale }: {
  metadata?: ImageMetadata; gallery?: boolean; scale?: number;
  selection: SelectionCommands;
  host: RefObject<HTMLDivElement>; source: ImageSource; frame?: Frame; turns: number;
  change: (update: (current: View) => View) => void; center: (zoom: View['zoom']) => void;
}) {
  const viewer = useContext(ImageDialog)!;
  const [anchor, setAnchor] = useState<ContextMenuAnchor & { inside: boolean }>();
  const { region, hidden } = selection;
  const [panel, setPanel] = useState<Panel>();
  function dismissPanel() {
    dialog?.querySelector<HTMLButtonElement>('[data-image-panel][aria-expanded=true]')?.focus({ preventScroll: true });
    setPanel(undefined);
  }
  const [available, setAvailable] = useState(false);
  const [notice, setNotice] = useState<{ key: MessageKey; error?: boolean }>();
  const pending = useRef(false);
  const { path } = source;
  const dialog = host.current?.closest('dialog');
  useEffect(() => {
    if (!anchor || anchor.inside || !path) return;
    let active = true;
    invoke('image_source', { path, reveal: false }).then(() => {
      if (active) setAvailable(true);
    }, () => setAvailable(false));
    return () => { active = false; };
  }, [anchor, path]);
  useEffect(() => {
    if (!notice || pending.current) return;
    // 알림 표시 시간을 늘리면 더 오래 보이고 줄이면 더 빨리 사라진다.
    const duration = notice.error ? 5000 : 1800;
    const timer = setTimeout(() => setNotice(undefined), duration);
    return () => clearTimeout(timer);
  }, [notice]);

  async function perform(action: 'copy' | 'save' | 'open' | 'reveal' | 'path', crop = false) {
    if (pending.current) return;
    pending.current = true;
    try {
      if (action === 'copy' || action === 'save') {
        setNotice({ key: action === 'copy' ? 'imageMenu.copying' : 'imageMenu.saving' });
        await outputImage(source, turns, action, crop ? region : undefined);
        setNotice(action === 'copy' ? { key: 'imageMenu.copied' } : undefined);
      } else if (path) {
        if (action === 'path') {
          await writeText(path);
          setNotice({ key: 'imageMenu.pathCopied' });
        } else if (action === 'open') {
          await invoke('agent_reference_open', { reference: { kind: 'local', target: path } });
        } else await invoke('image_source', { path, reveal: true });
      }
    } catch (error) {
      const key = action === 'save' ? error === 'original' ? 'imageMenu.original'
        : error === 'extension' ? 'imageMenu.extension' : 'imageMenu.saveFailed'
        : action === 'copy' || action === 'path' ? 'imageMenu.copyFailed' : 'imageMenu.sourceFailed';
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
    open: () => perform('open'), reveal: () => perform('reveal'), path: () => perform('path'),
    clockwise: () => frame && change(view => rotate(frame, view, 1)),
    counterclockwise: () => frame && change(view => rotate(frame, view, -1)),
    reset: () => frame && change(view => resetRotation(frame, view)),
    zoomIn: () => zoom(1.2), zoomOut: () => zoom(1 / 1.2),
    fit: () => center('fit'), actual: () => center(1),
    help: () => setPanel('help'), info: () => setPanel('info'),
    fullscreen: viewer.toggle, close: viewer.close,
  };
  type Command = keyof typeof actions;
  function item(id: Command, secondaryText?: string): ContextMenuItem {
    const label = region && id === 'copy' ? 'copyFull' : region && id === 'save' ? 'saveFull' : id;
    return { id, label: t(`imageMenu.${label}`), secondaryText, select: actions[id] };
  }
  useEffect(() => {
    const element = host.current!;
    const modal = element.closest('dialog')!;
    function show(x: number, y: number) {
      setAvailable(false);
      const rect = element.getBoundingClientRect();
      setAnchor({ x, y, invoker: modal, inside: selection.contains({ x: x - rect.left, y: y - rect.top }) });
    }
    function context(event: MouseEvent) {
      event.preventDefault();
      event.stopPropagation();
      if (!(event.target as Element).closest('[role=menu], .image-tools')) show(event.clientX, event.clientY);
    }
    function key(event: KeyboardEvent) {
      if (event.altKey || event.metaKey || event.isComposing || (event.target as Element).closest('dialog') !== modal) return;
      const key = event.key.toLowerCase();
      if (event.key === 'Escape' && !anchor && (event.repeat || panel || selection.escape())) {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat && panel) dismissPanel();
        return;
      }
      if (panel && !anchor && event.key === 'Tab') {
        event.preventDefault();
        event.stopPropagation();
        const controls = [...modal.querySelectorAll<HTMLElement>('.image-tools button, .image-panel')];
        const index = controls.indexOf(document.activeElement as HTMLElement);
        controls[(index + (event.shiftKey ? -1 : 1) + controls.length) % controls.length]?.focus();
        return;
      }
      if (panel && !anchor && event.ctrlKey && key === 'c') {
        event.stopPropagation();
        return;
      }
      if (panel && !anchor && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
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
    {dialog && createPortal(<ImagePanels panel={panel} dismiss={dismissPanel} open={setPanel}
      gallery={gallery} metadata={metadata} path={path} image={frame?.image} turns={turns}
      scale={scale} region={region} />, dialog.querySelector('header') ?? dialog)}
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
          [item('copy', region ? undefined : 'Ctrl+C'), item('save', 'Ctrl+S')],
          [item('selectRegion'), item('selectAll', 'Ctrl+A'),
            ...(region ? [item(hidden ? 'show' : 'hide', 'Ctrl+H')] : [])],
          available && path ? [...(/\.svg$/i.test(path) ? [] : [item('open')]), item('reveal'), item('path')] : [],
          [item('clockwise', 'R'), item('counterclockwise', 'Shift+R'), item('reset')],
          [item('zoomIn', 'Ctrl++'), item('zoomOut', 'Ctrl+−'), item('fit', 'Ctrl+0'), item('actual', 'Ctrl+1')],
          [item('info', 'I'), item('help', 'F1'), item('fullscreen', 'F11'), item('close', region ? undefined : 'Escape')],
        ]} />
    </>}
  </>;
}
