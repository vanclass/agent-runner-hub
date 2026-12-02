import { useId, useLayoutEffect, useRef, type MouseEvent, type PointerEventHandler, type ReactNode } from 'react';

export function MenuPanel({ label, focusItem, flyout = false, onPointerMove, children }: {
  label: string; focusItem?: string; children: ReactNode;
  flyout?: boolean; onPointerMove?: PointerEventHandler<HTMLDivElement>;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (flyout) return;
    const items = [...panel.current!.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]')];
    (items.find(item => item.dataset.menuItem === focusItem) ?? items[0])?.focus();
  }, [label, focusItem, flyout]);
  return <div ref={panel} className="application-menu-panel" id={flyout ? 'application-menu-flyout' : 'application-menu-panel'}
    role="menu" aria-label={label} onPointerMove={onPointerMove}>
    {children}
  </div>;
}

export function MenuItem({ id, label, value, title, icon, submenu, expanded, dialog, checked, radio, disabled, onSelect }: {
  id: string; label: string; value?: string; title?: string; icon?: string; submenu?: boolean;
  expanded?: boolean; dialog?: boolean; checked?: boolean; radio?: boolean; disabled?: boolean;
  onSelect: (event: MouseEvent<HTMLButtonElement>) => void;
}) {
  const mark = checked ? '✓' : icon;
  const valueId = useId();
  return <button type="button" className="application-menu-item" tabIndex={-1} data-menu-item={id}
    role={radio ? 'menuitemradio' : checked !== undefined ? 'menuitemcheckbox' : 'menuitem'}
    aria-label={label} aria-describedby={value ? valueId : undefined} aria-checked={checked}
    aria-disabled={disabled} aria-haspopup={submenu ? 'menu' : dialog ? 'dialog' : undefined}
    aria-expanded={expanded} aria-controls={expanded ? 'application-menu-flyout' : undefined}
    title={title} onClick={event => { if (!disabled) onSelect(event); }}>
    <span className="menu-mark" aria-hidden="true">{mark}</span>
    <span>{label}</span>
    {value && <span id={valueId} className="menu-value">{value}</span>}
    {submenu && <span className="menu-arrow" aria-hidden="true">›</span>}
  </button>;
}
