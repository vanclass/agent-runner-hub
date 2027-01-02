import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { t, useHubTranslation, type MessageKey } from './i18n';
import { attachmentName } from './previewCatalog';
import { AttachmentIcon } from './AttachmentIcon';
import { OriginalDetails, useOriginalFile, type OriginalFile } from './OriginalFile';
import { Shortcuts } from './ImagePanels';
import { HubModal } from './HubModal';
import { usePreviewMenu } from './PreviewMenu';
import './focusedViewer.css';
import { useImageFullscreen } from './useImageFullscreen';

type Panel = 'info' | 'help';
type Notice = { key: MessageKey; error?: boolean };
type PreviewControls = {
  title: string;
  toggle: () => void; close: () => void;
  panel?: Panel; setPanel: (panel: Panel) => void; dismissPanel: () => void;
  file: ReturnType<typeof useOriginalFile>;
  notice?: Notice; pending: React.MutableRefObject<boolean>; notify: (notice?: Notice) => void;
  properties: HTMLElement | null; footer: HTMLElement | null;
};
export const PreviewContext = createContext<PreviewControls | null>(null);

export function PreviewProperty({ label, value }: { label: MessageKey; value: ReactNode }) {
  const { properties } = useContext(PreviewContext)!;
  return properties && createPortal(<div><dt>{t(label)}</dt><dd>{value}</dd></div>, properties);
}

export function PreviewFooter({ children }: { children: ReactNode }) {
  const { footer } = useContext(PreviewContext)!;
  return footer && createPortal(children, footer);
}

export function FocusedViewer({ name, onKeyDown, children, onDismiss, className, showTitle = true,
  image = false, original = {}, navigation, text }: {
  text?: string;
  image?: boolean; original?: OriginalFile; navigation?: ReactNode;
  name?: string; children: ReactNode; onDismiss: () => void; showTitle?: boolean;
  className?: string; onKeyDown?: React.KeyboardEventHandler<HTMLDialogElement>;
}) {
  useHubTranslation();
  const fullscreen = useImageFullscreen(image);
  const [panel, setPanel] = useState<Panel>();
  const [properties, setProperties] = useState<HTMLElement | null>(null);
  const [footer, setFooter] = useState<HTMLElement | null>(null);
  const [notice, setNotice] = useState<Notice>();
  const pending = useRef(false);
  const header = useRef<HTMLElement>(null);
  const region = useRef<HTMLElement>(null);
  const file = useOriginalFile(original, panel === 'info' ? 'details' : undefined, setNotice, () => setPanel('info'), pending);
  const title = file.path ? attachmentName(file.path) : name || t(image ? 'images.preview' : 'preview.focus');
  const context = usePreviewMenu(file, title, text, setNotice);
  useLayoutEffect(() => { region.current?.focus({ preventScroll: true }); }, [panel]);
  const detailsKey = original.generated?.expected.imageId ?? file.path;
  useLayoutEffect(() => {
    setNotice(undefined);
    const panelNode = region.current;
    if (!panelNode || panel !== 'info') return;
    panelNode.scrollTop = 0;
    if (document.activeElement === document.body) panelNode.focus({ preventScroll: true });
  }, [detailsKey, file.path]);
  useLayoutEffect(() => {
    if (!notice || pending.current) return;
    // 알림 표시 시간을 늘리면 더 오래 보이고 줄이면 더 빨리 사라진다.
    const duration = notice.error ? 5000 : 1800;
    const timer = setTimeout(() => setNotice(undefined), duration);
    return () => clearTimeout(timer);
  }, [notice]);
  function dismissPanel() {
    header.current?.querySelector<HTMLButtonElement>('[aria-expanded=true]')?.focus({ preventScroll: true });
    setPanel(undefined);
  }
  function panelButton(id: Panel) {
    const label = t(id === 'help' ? 'imageMenu.help' : 'originalFile.info');
    return <button type="button" data-image-panel={id} aria-expanded={panel === id}
      title={label + (image ? id === 'help' ? ' (F1)' : ' (I)' : '')} aria-label={label}
      onClick={() => panel === id ? dismissPanel() : setPanel(id)}>
      {id === 'info' ? file.item('info').icon : <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="1.5" y="5" width="21" height="14" rx="2" />
        <path d="M5 9h.2M8.5 9h.2M12 9h.2M15.5 9h.2M19 9h.2M5 12h.2M8.5 12h.2M12 12h.2M15.5 12h.2M19 12h.2M8 15h8" />
      </svg>}
    </button>;
  }
  function fileButton(id: 'copyFile' | 'reveal') {
    const action = file.item(id, true);
    return <button type="button" aria-label={action.label} disabled={action.disabled}
      onPointerEnter={() => file.inspect()} onFocus={() => file.inspect()}
      title={[action.label, action.disabledReason].filter(Boolean).join(' · ')}
      onClick={'select' in action ? action.select : undefined}>{action.icon}</button>;
  }
  return <HubModal className={className ? 'focused-viewer ' + className : 'focused-viewer'}
    data-image-fullscreen={fullscreen.active || undefined}
    dismissOnClose={image} onContextMenu={showTitle ? context.open : undefined}
    data-preview={showTitle || undefined} aria-label={title} onKeyDown={event => {
      if (panel === 'help' && event.key === 'Tab') {
        const help = header.current?.querySelector<HTMLButtonElement>('[data-image-panel=help]');
        if (event.shiftKey ? event.target === help : event.target === region.current) {
          event.preventDefault();
          (event.shiftKey ? region.current : help)?.focus({ preventScroll: true });
          return;
        }
      }
      if (event.key === 'Escape' && panel) {
        event.preventDefault();
        if (!event.repeat) dismissPanel();
        return;
      }
      if (!fullscreen.handle(event)) onKeyDown?.(event);
    }} onDismiss={panel ? dismissPanel : onDismiss}>
    {fullscreen.failed && <div role="alert">{t('images.fullscreenFailed')}</div>}
    {!showTitle ? children : <PreviewContext.Provider value={{
      toggle: fullscreen.toggle, close: onDismiss, panel, setPanel, dismissPanel,
      title, file, notice, pending, notify: setNotice, properties, footer,
    }}>
      <header ref={header} className="preview-header">
        <AttachmentIcon item={{ path: title }} image={image} />
        <strong title={title}>{title}</strong>
        {image && panelButton('help')}
        {fileButton('copyFile')}
        {fileButton('reveal')}
        {panelButton('info')}
        <span className="preview-divider" />
        <button type="button" aria-label={t('menu.close')} title={t('menu.close')} onClick={onDismiss}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M6 18 18 6" /></svg>
        </button>
      </header>
      <div className="preview-body">
        <div className="preview-content">
          {children}
          {!image && notice && <output role={notice.error ? 'alert' : 'status'} className="image-notice">{t(notice.key)}</output>}
        </div>
        {panel && <aside key={panel} ref={region} tabIndex={0} role="region" className="image-panel"
          aria-label={t(panel === 'help' ? 'imageMenu.help' : 'originalFile.info')}>
          <h3>{t(panel === 'help' ? 'imageMenu.help' : 'originalFile.info')}</h3>
          {panel === 'help' ? <Shortcuts gallery={!!navigation} /> : <dl className="image-details">
            <OriginalDetails key={detailsKey} file={file} />
            <div className="preview-properties" ref={setProperties} />
          </dl>}
        </aside>}
      </div>
      <footer ref={setFooter} className={image ? 'preview-status' : 'preview-footer'}>{navigation}</footer>
      {context.menu}
    </PreviewContext.Provider>}
  </HubModal>;
}
