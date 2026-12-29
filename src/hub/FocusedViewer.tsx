import { type ReactNode } from 'react';
import { t } from './i18n';
import { HubModal } from './HubModal';
import './focusedViewer.css';

export function FocusedViewer({ name, onKeyDown, children, onDismiss, className, showTitle = true }: {
  name?: string; children: ReactNode; onDismiss: () => void; showTitle?: boolean;
  className?: string; onKeyDown?: React.KeyboardEventHandler<HTMLDialogElement>;
}) {
  return <HubModal className={className ? 'focused-viewer ' + className : 'focused-viewer'}
    aria-label={name || t('preview.focus')} onKeyDown={onKeyDown} onDismiss={onDismiss}>
    {name && showTitle && <header><strong>{name}</strong></header>}
    {children}
  </HubModal>;
}
