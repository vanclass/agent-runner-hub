import { type KeyboardEventHandler, type ReactNode } from 'react';
import { t } from './i18n';
import { HubModal } from './HubModal';

export function HubDialog({ className, title, description, headingVisual, required = false, dismissible = true,
  presented = true, showCloseButton = true, dismissOnBackdrop, initialFocus, children, onClose, onKeyDown, modeless }: {
  modeless?: boolean;
  className: string; title: string; description?: string; headingVisual?: ReactNode;
  required?: boolean; dismissible?: boolean; children: ReactNode; onClose: () => void;
  presented?: boolean; showCloseButton?: boolean; dismissOnBackdrop?: boolean; initialFocus?: (dialog: HTMLDialogElement) => void;
  onKeyDown?: KeyboardEventHandler<HTMLDialogElement>;
}) {
  const heading = <>
    <h1 id={presented ? 'hub-dialog-title' : undefined} tabIndex={-1}>{title}</h1>
    {description && <p id="hub-dialog-description">{description}</p>}
  </>;
  return <HubModal presented={presented} modeless={modeless} className={`hub-dialog ${className}`} aria-labelledby="hub-dialog-title"
    aria-describedby={description ? 'hub-dialog-description' : undefined}
    dismissible={!required && dismissible} dismissOnBackdrop={dismissOnBackdrop} onDismiss={onClose} onKeyDown={onKeyDown}
    initialFocus={initialFocus ?? (dialog => dialog.querySelector<HTMLElement>(
      required ? 'input' : showCloseButton ? '.settings-close' : 'h1',
    )?.focus())}>
    {required && <div className="installation-brand"><span className="brand-mark" aria-hidden="true">A</span><strong>AgentRunnerHub</strong></div>}
    {!required && showCloseButton && <button type="button" className="settings-close" aria-label={t('menu.close')} disabled={!dismissible} onClick={onClose}>×</button>}
    {headingVisual ? <header className="hub-dialog-heading">{headingVisual}<div>{heading}</div></header> : heading}
    {children}
  </HubModal>;
}
