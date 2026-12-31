import { useLayoutEffect, useRef, type ComponentPropsWithoutRef, type KeyboardEvent } from 'react';
import { useDialogBackdropDismiss } from './useDialogBackdropDismiss';

type Props = Omit<ComponentPropsWithoutRef<'dialog'>, 'open' | 'onCancel' | 'onClose'> & {
  onDismiss: () => void;
  presented?: boolean;
  modeless?: boolean;
  dismissible?: boolean;
  dismissOnBackdrop?: boolean;
  dismissOnClose?: boolean;
  initialFocus?: (dialog: HTMLDialogElement) => void;
  invoker?: HTMLElement;
  onPresentationError?: (error: unknown) => void;
};

function submitOnEnter(event: KeyboardEvent<HTMLDialogElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const dialog = event.currentTarget;
  const primary = dialog.querySelector<HTMLButtonElement>('button[data-hub-primary]');
  if (!primary) return;
  const target = event.target as HTMLElement;
  const control = target.closest('button, a[href], select, textarea, summary, [role="combobox"], [data-hub-own-enter]');
  if (target.isContentEditable || (control && control !== primary)
    || target.matches('input[type="button"], input[type="submit"], input[type="reset"], input[type="file"], input[type="color"]')) return;
  event.preventDefault();
  if (!event.repeat && !primary.matches(':disabled, [aria-disabled="true"]')) primary.click();
}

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
  onKeyDown, presented = true, dismissOnClose = false, modeless = false, ...props
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  useDialogBackdropDismiss(dialog, onDismiss, presented && dismissible && dismissOnBackdrop);
  useLayoutEffect(() => {
    if (!presented) return;
    const element = dialog.current!;
    const document = element.ownerDocument;
    const opener = document.activeElement;
    try {
      if (modeless) element.show();
      else element.showModal();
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
  }, [presented, modeless]);

  return <dialog {...props} hidden={!presented || props.hidden} ref={dialog} onClose={event => {
    if (dismissOnClose && dismissible && presented && event.target === event.currentTarget && !event.currentTarget.open)
      onDismiss();
  }} onCancel={event => {
    if (event.target !== event.currentTarget) return;
    event.preventDefault();
    if (dismissible) onDismiss();
  }} onKeyDown={event => {
    if ((event.target as HTMLElement).closest('dialog') !== event.currentTarget) return;
    if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)) return;
    onKeyDown?.(event);
    if (event.defaultPrevented) return;
    if (modeless && dismissible && event.key === 'Escape') {
      event.preventDefault();
      onDismiss();
    } else if (!dismissible && event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
    } else if (event.key === 'Tab') keepTabInModal(event);
    else if (event.key === 'Enter') submitOnEnter(event);
  }} />;
}
