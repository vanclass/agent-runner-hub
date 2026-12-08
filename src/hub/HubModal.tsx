import { useLayoutEffect, useRef, type ComponentPropsWithoutRef, type KeyboardEvent } from 'react';
import { useDialogBackdropDismiss } from './useDialogBackdropDismiss';

type Props = Omit<ComponentPropsWithoutRef<'dialog'>, 'open' | 'onCancel' | 'onClose'> & {
  onDismiss: () => void;
  dismissible?: boolean;
  dismissOnBackdrop?: boolean;
  initialFocus?: (dialog: HTMLDialogElement) => void;
  invoker?: HTMLElement;
  onPresentationError?: (error: unknown) => void;
};

function keepTabInModal(event: KeyboardEvent<HTMLDialogElement>) {
  const dialog = event.currentTarget;
  const controls = [...dialog.querySelectorAll<HTMLElement>(
    'a[href], button, input, select, textarea, summary, [tabindex]',
  )].filter(control => control.tabIndex >= 0 && !control.matches(':disabled')
    && control.getClientRects().length > 0 && getComputedStyle(control).visibility === 'visible');
  const active = dialog.ownerDocument.activeElement;
  const tabbable = controls.filter(control => {
    if (!(control instanceof HTMLInputElement) || control.type !== 'radio' || !control.name || control === active) return true;
    const group = controls.filter(other => other instanceof HTMLInputElement && other.type === 'radio'
      && other.name === control.name && other.form === control.form);
    return control === (group.find(radio => (radio as HTMLInputElement).checked) ?? group[0]);
  });
  const edge = event.shiftKey ? tabbable[0] : tabbable.at(-1);
  if (!tabbable.includes(active as HTMLElement) || active === edge) {
    event.preventDefault();
    (event.shiftKey ? tabbable.at(-1) : tabbable[0])?.focus();
  }
}

export function HubModal({
  onDismiss, dismissible = true, dismissOnBackdrop = true, initialFocus, invoker, onPresentationError,
  onKeyDown, ...props
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  useDialogBackdropDismiss(dialog, onDismiss, dismissible && dismissOnBackdrop);
  useLayoutEffect(() => {
    const element = dialog.current!;
    const document = element.ownerDocument;
    const opener = document.activeElement;
    try {
      element.showModal();
      initialFocus?.(element);
    } catch (error) {
      element.close();
      if (!onPresentationError) throw error;
      onPresentationError(error);
    }
    return () => {
      element.close();
      if (invoker?.isConnected) invoker.focus({ preventScroll: true });
      else if (document.activeElement === document.body && opener instanceof HTMLElement && opener.isConnected)
        opener.focus({ preventScroll: true });
    };
    // Presentation and the original focus target belong to this mounted instance.
  }, []);

  return <dialog {...props} ref={dialog} onCancel={event => {
    if (event.target !== event.currentTarget) return;
    event.preventDefault();
    if (dismissible) onDismiss();
  }} onKeyDown={event => {
    if ((event.target as HTMLElement).closest('dialog') !== event.currentTarget) return;
    onKeyDown?.(event);
    if (event.defaultPrevented) return;
    if (!dismissible && event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
    } else if (event.key === 'Tab') keepTabInModal(event);
  }} />;
}
