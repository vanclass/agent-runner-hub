import { type ReactNode } from 'react';
import { t } from './i18n';
import { HubModal } from './HubModal';
import './focusedViewer.css';

export function FocusedViewer({ name, children, onDismiss, dismissOnBackdrop = false, className, showTitle = true }: {
  name?: string; children: ReactNode; onDismiss: () => void; showTitle?: boolean;
  dismissOnBackdrop?: boolean; className?: string;
}) {
  return <HubModal className={className ? 'focused-viewer ' + className : 'focused-viewer'}
    aria-label={name || t('preview.focus')} onDismiss={onDismiss} dismissOnBackdrop={dismissOnBackdrop}>
    {name && showTitle && <header><strong>{name}</strong></header>}
    {children}
  </HubModal>;
}
