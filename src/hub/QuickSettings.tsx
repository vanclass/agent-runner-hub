import { useCallback, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type KeyboardEvent, type ReactNode } from 'react';
import { t } from './i18n';
import './runnerQuickSettings.css';

const fieldLabels = {
  provider: 'quick.provider',
  account: 'fields.account',
  model: 'fields.model',
  reasoning: 'config.reasoning',
  mode: 'fields.runMode',
  root: 'config.root',
  target: 'fields.target',
} as const;

export function quickFieldLabel(field: keyof typeof fieldLabels) {
  return t(fieldLabels[field]);
}

export function useQuickPopover<Field extends string>(onClose?: () => void) {
  const [open, setOpen] = useState<{ field: Field; anchor: HTMLButtonElement }>();
  const active = useRef<typeof open>();
  const close = useCallback((restoreFocus = false) => {
    const previous = active.current;
    active.current = undefined;
    setOpen(undefined);
    onClose?.();
    if (restoreFocus) previous?.anchor.focus();
  }, [onClose]);

  function toggle(field: Field, anchor: HTMLButtonElement) {
    const wasOpen = active.current?.field === field;
    close(wasOpen);
    if (wasOpen) return false;
    const next = { field, anchor };
    active.current = next;
    setOpen(next);
    return true;
  }

  return { open, close, toggle };
}

export function QuickSettingsBar({ compact = false, busy, children, popover, feedback }: {
  compact?: boolean; busy?: boolean; children: ReactNode; popover?: ReactNode; feedback?: ReactNode;
}) {
  return <section className="runner-quick-settings" aria-label={t('quick.label')} aria-busy={busy}>
    <div className="quick-scroll">
      <div className={compact ? 'quick-grid quick-grid-compact' : 'quick-grid'}>{children}</div>
    </div>
    {popover}
    {feedback}
  </section>;
}

export function QuickButton({ children, onActivate, unavailable, ...props }: {
  children: ReactNode; onActivate: (button: HTMLButtonElement) => void; unavailable?: boolean;
} & Pick<ButtonHTMLAttributes<HTMLButtonElement>,
  'name' | 'title' | 'className' | 'aria-label' | 'aria-pressed' | 'aria-expanded' | 'aria-haspopup'> & { 'data-supported'?: boolean }) {
  return <button {...props} type="button" aria-disabled={!!unavailable}
    onClick={event => { if (!unavailable) onActivate(event.currentTarget); }}>{children}</button>;
}

export function QuickTrigger({ name, label, value, labelWhenUnset, open, unavailable, reason, onActivate }: {
  name: string; label: string; value?: string; open: boolean;
  labelWhenUnset?: boolean; unavailable?: boolean; reason?: string; onActivate: (button: HTMLButtonElement) => void;
}) {
  const shown = value || t('quick.unset');
  const accessibleName = t('quick.value', { field: label, value: shown });
  return <QuickButton name={name} aria-label={accessibleName} aria-expanded={open} unavailable={unavailable}
    aria-haspopup="dialog" title={reason ? accessibleName + ' · ' + reason : accessibleName} onActivate={onActivate}>
    {!value && labelWhenUnset ? accessibleName : shown}
  </QuickButton>;
}

export function QuickOption({ label, value, graphic, selected, unavailable, reason, description, action, marker, onSelect }: {
  label: string; value?: string; graphic?: ReactNode; selected: boolean; unavailable?: boolean;
  reason?: string; description?: string; action?: boolean; marker?: { icon: ReactNode; label: string }; onSelect: () => void;
}) {
  const disabled = !!reason || !!unavailable;
  return <button type="button" className="quick-option" value={value} aria-current={selected}
    aria-disabled={disabled} tabIndex={disabled ? -1 : undefined} aria-label={action ? label : undefined}
    aria-description={description} title={reason || description || label} onClick={() => { if (!disabled) onSelect(); }}>
    <span aria-hidden="true">{selected ? '✓' : marker?.icon}</span>
    <span>{graphic}<span className="quick-option-label">{label}</span>
      {(reason || description) && <small>{reason || description}</small>}</span>
    {marker && <span className="quick-reserved">{marker.label}</span>}
  </button>;
}

export function QuickPopover({ anchor, label, onDismiss, children }: {
  anchor: HTMLButtonElement; label: string;
  onDismiss: (restoreFocus: boolean) => void; children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const focused = useRef<HTMLElement>();

  useLayoutEffect(() => {
    if (focused.current && !focused.current.isConnected && document.activeElement === document.body) {
      panel.current?.focus({ preventScroll: true });
    }
  });

  useLayoutEffect(() => {
    const popup = panel.current;
    const settings = anchor.closest('.runner-quick-settings');
    if (!popup || !settings) return;
    const place = () => {
      const { left, top, bottom } = anchor.getBoundingClientRect();
      const viewportHeight = window.innerHeight;
      const below = (top + bottom) / 2 < viewportHeight / 2;
      const edge = 8, gap = 5;
      const offset = Math.max(edge, below ? bottom + gap : viewportHeight - top + gap);
      popup.style.left = Math.max(edge, Math.min(left, window.innerWidth - popup.offsetWidth - edge)) + 'px';
      popup.style.top = below ? offset + 'px' : '';
      popup.style.bottom = below ? '' : offset + 'px';
      popup.style.maxHeight = Math.max(0, viewportHeight - offset - edge) + 'px';
    };
    const dismiss = (event: PointerEvent) => {
      if (document.querySelector('dialog[open]')) return;
      if (event.target instanceof Node && !popup.contains(event.target) && !anchor.contains(event.target)) onDismiss(false);
    };
    place();
    popup.focus({ preventScroll: true });
    const resize = new ResizeObserver(place);
    resize.observe(settings);
    for (let sibling = settings.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
      resize.observe(sibling);
    }
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    document.addEventListener('pointerdown', dismiss);
    return () => {
      resize.disconnect();
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      document.removeEventListener('pointerdown', dismiss);
    };
  }, [anchor, onDismiss]);

  function handleKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onDismiss(true);
      return;
    }
    const popup = event.currentTarget;
    const target = event.target;
    if (!(target instanceof HTMLElement) || (target !== popup && !target.matches('.quick-option'))) return;
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;

    const options = Array.from(popup.querySelectorAll<HTMLButtonElement>('.quick-option[aria-disabled="false"]'));
    if (!options.length) return;
    event.preventDefault();
    const index = options.indexOf(target as HTMLButtonElement);
    if (event.key === 'Home') options[0].focus();
    else if (event.key === 'End') options.at(-1)?.focus();
    else if (event.key === 'ArrowDown') options[(index + 1) % options.length].focus();
    else options[index <= 0 ? options.length - 1 : index - 1].focus();
  }

  return <div className="quick-popover" role="dialog" aria-label={label} tabIndex={-1} ref={panel}
    onFocusCapture={event => { focused.current = event.target; }} onKeyDown={handleKey}>
    <div className="quick-heading">{label}</div>
    {children}
  </div>;
}
