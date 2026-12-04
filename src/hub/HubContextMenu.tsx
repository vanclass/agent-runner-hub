import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import './hubContextMenu.css';

export type ContextMenuItem = {
  id: string;
  label: string;
  icon: ReactNode;
  disabled?: boolean;
  select: () => void;
};

export type ContextMenuAnchor = { x: number; y: number; invoker: HTMLElement };

export function HubContextMenu({ anchor, label, groups, onDismiss }: {
  anchor: ContextMenuAnchor;
  label: string;
  groups: readonly (readonly ContextMenuItem[])[];
  onDismiss: () => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const { x, y, invoker } = anchor;
  const enabledItems = () => [...(menu.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
  const restoreFocus = () => { if (invoker.isConnected) invoker.focus({ preventScroll: true }); };

  useLayoutEffect(() => {
    const panel = menu.current!;
    function place() {
      const margin = 4;
      panel.style.left = Math.max(margin, Math.min(x, window.innerWidth - panel.offsetWidth - margin)) + 'px';
      panel.style.top = Math.max(margin, Math.min(y, window.innerHeight - panel.offsetHeight - margin)) + 'px';
    }
    function outside(event: PointerEvent) {
      if (!panel.contains(event.target as Node)) onDismiss();
    }
    function keydown(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      restoreFocus();
      onDismiss();
    }
    place();
    if (!panel.contains(document.activeElement)) (enabledItems()[0] ?? panel).focus({ preventScroll: true });
    window.addEventListener('resize', place);
    window.addEventListener('blur', onDismiss);
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', keydown, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('blur', onDismiss);
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', keydown, true);
    };
  });

  return createPortal(<div ref={menu} className="hub-context-menu" role="menu" aria-label={label}
    tabIndex={-1} onContextMenu={event => { event.preventDefault(); event.stopPropagation(); }}
    onKeyDown={event => {
      const items = enabledItems();
      const current = items.indexOf(document.activeElement as HTMLButtonElement);
      const next = event.key === 'ArrowDown' ? (current + 1) % items.length
        : event.key === 'ArrowUp' ? (current <= 0 ? items.length - 1 : current - 1)
        : event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : undefined;
      if (event.key === 'Tab') onDismiss();
      if (next !== undefined) {
        event.preventDefault();
        items[next]?.focus();
      }
    }}>
    {groups.filter(group => group.length).map((group, index) => <div role="presentation" key={group[0].id}>
      {index > 0 && <div role="separator" />}
      {group.map(item => <button type="button" role="menuitem" key={item.id} data-context-item={item.id} disabled={item.disabled} tabIndex={-1}
        onClick={() => { restoreFocus(); onDismiss(); item.select(); }}>
        <span className="hub-context-menu-icon" aria-hidden="true">{item.icon}</span>
        <span>{item.label}</span>
      </button>)}
    </div>)}
  </div>, invoker.closest('.hub') ?? document.body);
}
