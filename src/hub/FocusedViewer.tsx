import { createContext, type ReactNode } from 'react';
import { t } from './i18n';
import { HubModal } from './HubModal';
import './focusedViewer.css';
import { useImageFullscreen } from './useImageFullscreen';

export const ImageDialog = createContext<{ toggle: () => void; close: () => void } | null>(null);

export function FocusedViewer({ name, onKeyDown, children, onDismiss, className, showTitle = true, image = false }: {
  image?: boolean;
  name?: string; children: ReactNode; onDismiss: () => void; showTitle?: boolean;
  className?: string; onKeyDown?: React.KeyboardEventHandler<HTMLDialogElement>;
}) {
  const fullscreen = useImageFullscreen(image);
  return <HubModal className={className ? 'focused-viewer ' + className : 'focused-viewer'}
    data-image-fullscreen={fullscreen.active || undefined}
    dismissOnClose={image}
    aria-label={name || t('preview.focus')} onKeyDown={event => {
      if (!fullscreen.handle(event)) onKeyDown?.(event);
    }} onDismiss={onDismiss}>
    {fullscreen.failed && <div role="alert">{t('images.fullscreenFailed')}</div>}
    {name && showTitle && <header><strong>{name}</strong></header>}
    {image ? <ImageDialog.Provider value={{ toggle: fullscreen.toggle, close: onDismiss }}>
      {children}
    </ImageDialog.Provider> : children}
  </HubModal>;
}
