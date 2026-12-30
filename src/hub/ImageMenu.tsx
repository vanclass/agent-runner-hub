import { useContext, useEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { invoke } from '@tauri-apps/api/core';
import { writeText } from '@tauri-apps/plugin-clipboard-manager';
import { ImageDialog } from './FocusedViewer';
import { HubContextMenu, type ContextMenuAnchor, type ContextMenuItem } from './HubContextMenu';
import { t, type MessageKey } from './i18n';
import { resetRotation, rotate, zoomBy, type Frame, type View } from './imageGeometry';
import { outputImage, type ImageSource } from './imageOutput';

export function ImageMenu({ host, source, frame, turns, change, center }: {
  host: RefObject<HTMLDivElement>; source: ImageSource; frame?: Frame; turns: number;
  change: (update: (current: View) => View) => void; center: (zoom: View['zoom']) => void;
}) {
  const viewer = useContext(ImageDialog)!;
  const [anchor, setAnchor] = useState<ContextMenuAnchor>();
  const [available, setAvailable] = useState(false);
  const [notice, setNotice] = useState<{ key: MessageKey; error?: boolean }>();
  const pending = useRef(false);
  const { path } = source;
  const dialog = host.current?.closest('dialog');
  useEffect(() => {
    if (!anchor || !path) return;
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

  async function perform(action: 'copy' | 'save' | 'open' | 'reveal' | 'path') {
    if (pending.current) return;
    pending.current = true;
    try {
      if (action === 'copy' || action === 'save') {
        setNotice({ key: action === 'copy' ? 'imageMenu.copying' : 'imageMenu.saving' });
        await outputImage(source, turns, action);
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
    open: () => perform('open'), reveal: () => perform('reveal'), path: () => perform('path'),
    clockwise: () => frame && change(view => rotate(frame, view, 1)),
    counterclockwise: () => frame && change(view => rotate(frame, view, -1)),
    reset: () => frame && change(view => resetRotation(frame, view)),
    zoomIn: () => zoom(1.2), zoomOut: () => zoom(1 / 1.2),
    fit: () => center('fit'), actual: () => center(1),
    fullscreen: viewer.toggle, close: viewer.close,
  };
  type Command = keyof typeof actions;
  function item(id: Command, secondaryText?: string): ContextMenuItem {
    return { id, label: t(`imageMenu.${id}`), secondaryText, select: actions[id] };
  }
  useEffect(() => {
    const element = host.current!;
    const modal = element.closest('dialog')!;
    function show(x: number, y: number) {
      setAvailable(false);
      setAnchor({ x, y, invoker: modal });
    }
    function context(event: MouseEvent) {
      event.preventDefault();
      event.stopPropagation();
      if (!(event.target as Element).closest('[role=menu]')) show(event.clientX, event.clientY);
    }
    function key(event: KeyboardEvent) {
      if (event.altKey || event.metaKey || event.isComposing || (event.target as Element).closest('dialog') !== modal) return;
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
          case 'c': if (!event.shiftKey) command = 'copy'; break;
          case 's': if (!event.shiftKey) command = 'save'; break;
          case '0': command = 'fit'; break;
          case '1': command = 'actual'; break;
          case '=': case '+': command = 'zoomIn'; break;
          case '_': case '-': command = 'zoomOut'; break;
        }
      } else if (event.key.toLowerCase() === 'r') {
        command = event.shiftKey ? 'counterclockwise' : 'clockwise';
      } else if (anchor && event.key === 'F11' && !event.shiftKey) command = 'fullscreen';
      if (!command) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat && ['copy', 'save', 'fullscreen'].includes(command)) return;
      if (anchor) { setAnchor(undefined); modal.focus({ preventScroll: true }); }
      actions[command]();
    }
    function protectFocus(event: PointerEvent) {
      if (anchor && (event.target as Element).matches('.image-menu-shield')) event.preventDefault();
    }
    window.addEventListener('pointerdown', protectFocus, true);
    modal.addEventListener('contextmenu', context);
    modal.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('pointerdown', protectFocus, true);
      modal.removeEventListener('contextmenu', context);
      modal.removeEventListener('keydown', key);
    };
  });

  return <>
    {notice && <output role={notice.error ? 'alert' : 'status'} className="image-notice">{t(notice.key)}</output>}
    {anchor && dialog && <>
      {createPortal(<div className="image-menu-shield" />, dialog)}
      <HubContextMenu modal={dialog} anchor={anchor} label={t('imageMenu.actions')}
        onDismiss={() => { setAnchor(undefined); dialog.focus({ preventScroll: true }); }}
        groups={[
          [item('copy', 'Ctrl+C'), item('save', 'Ctrl+S')],
          available && path ? [...(/\.svg$/i.test(path) ? [] : [item('open')]), item('reveal'), item('path')] : [],
          [item('clockwise', 'R'), item('counterclockwise', 'Shift+R'), item('reset')],
          [item('zoomIn', 'Ctrl++'), item('zoomOut', 'Ctrl+−'), item('fit', 'Ctrl+0'), item('actual', 'Ctrl+1')],
          [item('fullscreen', 'F11'), item('close', 'Escape')],
        ]} />
    </>}
  </>;
}
