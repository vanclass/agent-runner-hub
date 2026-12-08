import { useId, useRef, type ReactNode } from 'react';
import { HubModal } from './HubModal';

export function ConfirmationDialog({ title, description, describedBy, cancelLabel, confirmLabel, invoker, onCancel, onConfirm, onPresentationError }: {
  title: string; description: ReactNode; describedBy: string; cancelLabel: string; confirmLabel: string;
  invoker?: HTMLElement; onCancel: () => void; onConfirm: () => void;
  onPresentationError?: (error: unknown) => void;
}) {
  const titleId = useId();
  const cancel = useRef<HTMLButtonElement>(null);
  return <HubModal className="tab-close-dialog" aria-labelledby={titleId} aria-describedby={describedBy}
    onDismiss={onCancel} invoker={invoker} onPresentationError={onPresentationError}
    initialFocus={() => cancel.current?.focus()}>
    <h2 id={titleId}>{title}</h2>
    {description}
    <div className="tab-close-actions">
      <button ref={cancel} type="button" onClick={onCancel}>{cancelLabel}</button>
      <button className="tab-close-confirm" type="button" onClick={onConfirm}>{confirmLabel}</button>
    </div>
  </HubModal>;
}
