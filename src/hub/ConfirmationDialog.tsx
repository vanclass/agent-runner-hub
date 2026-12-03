import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';

export function ConfirmationDialog({ title, description, describedBy, cancelLabel, confirmLabel, invoker, onCancel, onConfirm, onPresentationError }: {
  title: string; description: ReactNode; describedBy: string; cancelLabel: string; confirmLabel: string;
  invoker?: HTMLElement; onCancel: () => void; onConfirm: () => void;
  onPresentationError?: (error: unknown) => void;
}) {
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const modal = dialog.current!;
    try {
      modal.showModal();
      cancel.current?.focus();
    } catch (error) {
      modal.close();
      if (!onPresentationError) throw error;
      onPresentationError(error);
    }
    return () => { modal.close(); if (invoker?.isConnected) invoker.focus(); };
  }, [invoker, onPresentationError]);

  return <dialog ref={dialog} className="tab-close-dialog" aria-labelledby={titleId} aria-describedby={describedBy}
    onCancel={event => { event.preventDefault(); onCancel(); }}>
    <h2 id={titleId}>{title}</h2>
    {description}
    <div className="tab-close-actions">
      <button ref={cancel} type="button" onClick={onCancel}>{cancelLabel}</button>
      <button className="tab-close-confirm" type="button" onClick={onConfirm}>{confirmLabel}</button>
    </div>
  </dialog>;
}
