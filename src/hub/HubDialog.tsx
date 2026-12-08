import { type KeyboardEventHandler, type ReactNode } from 'react';
import { t } from './i18n';
import { HubModal } from './HubModal';

export function HubDialog({ className, title, description, headingVisual, required = false, dismissible = true,
  showCloseButton = true, initialFocus, children, onClose, onKeyDown }: {
  className: string; title: string; description?: string; headingVisual?: ReactNode;
  required?: boolean; dismissible?: boolean; children: ReactNode; onClose: () => void;
  showCloseButton?: boolean; initialFocus?: () => void;
  onKeyDown?: KeyboardEventHandler<HTMLDialogElement>;
}) {
  const heading = <>
    <h1 id="hub-dialog-title">{title}</h1>
    {description && <p id="hub-dialog-description">{description}</p>}
  </>;
  return <HubModal className={`hub-dialog ${className}`} aria-labelledby="hub-dialog-title"
    aria-describedby={description ? 'hub-dialog-description' : undefined}
    dismissible={!required && dismissible} onDismiss={onClose} onKeyDown={onKeyDown}
    initialFocus={initialFocus ?? (dialog => dialog.querySelector<HTMLElement>(required ? 'input' : '.settings-close')?.focus())}>
    {required && <div className="installation-brand"><span className="brand-mark" aria-hidden="true">A</span><strong>AgentRunnerHub</strong></div>}
    {!required && showCloseButton && <button type="button" className="settings-close" aria-label={t('menu.close')} disabled={!dismissible} onClick={onClose}>×</button>}
    {headingVisual ? <header className="hub-dialog-heading">{headingVisual}<div>{heading}</div></header> : heading}
    {children}
  </HubModal>;
}
