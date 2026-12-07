import { useEffect, useRef, type KeyboardEventHandler, type ReactNode } from 'react';
import { t } from './i18n';
import { useDialogBackdropDismiss } from './useDialogBackdropDismiss';

export function HubDialog({ className, title, description, headingVisual, required = false, dismissible = true,
  showCloseButton = true, initialFocus, children, onClose, onKeyDown }: {
  className: string; title: string; description?: string; headingVisual?: ReactNode;
  required?: boolean; dismissible?: boolean; children: ReactNode; onClose: () => void;
  showCloseButton?: boolean; initialFocus?: () => void;
  onKeyDown?: KeyboardEventHandler<HTMLDialogElement>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useDialogBackdropDismiss(dialog, onClose, !required && dismissible);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    if (initialFocus) initialFocus();
    else element.querySelector<HTMLElement>(required ? 'input' : '.settings-close')?.focus();
    return () => { element.close(); };
  }, [initialFocus, required]);

  const heading = <>
    <h1 id="hub-dialog-title">{title}</h1>
    {description && <p id="hub-dialog-description">{description}</p>}
  </>;
  return <dialog ref={dialog} className={`hub-dialog ${className}`} aria-labelledby="hub-dialog-title"
    aria-describedby={description ? 'hub-dialog-description' : undefined}
    onCancel={event => { event.preventDefault(); if (!required && dismissible) onClose(); }}
    onKeyDown={event => {
      onKeyDown?.(event);
      if (event.defaultPrevented) return;
      if (required && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); return; }
      if (event.key !== 'Tab') return;
      const controls = [...event.currentTarget.querySelectorAll<HTMLElement>('input:not(:disabled), button:not(:disabled), select:not(:disabled)')]
        .filter(control => control.getClientRects().length > 0);
      const first = controls[0], last = controls.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }}>
    {required && <div className="installation-brand"><span className="brand-mark" aria-hidden="true">A</span><strong>AgentRunnerHub</strong></div>}
    {!required && showCloseButton && <button type="button" className="settings-close" aria-label={t('menu.close')} disabled={!dismissible} onClick={onClose}>×</button>}
    {headingVisual ? <header className="hub-dialog-heading">{headingVisual}<div>{heading}</div></header> : heading}
    {children}
  </dialog>;
}
