import { Fragment, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import './hubContextMenu.css';

type ContextMenuAction = {
  id: string;
  label: string;
  secondaryText?: string;
  shortcut?: string;
  icon?: ReactNode;
  disabled?: boolean;
  disabledReason?: string;
  keepOpen?: boolean;
  select: () => void;
};
export type ContextMenuItem = ContextMenuAction | (Omit<ContextMenuAction, 'select'> & {
  children: readonly ContextMenuChild[];
});
export type ContextMenuChild = ContextMenuAction & { separatorBefore?: boolean };

export type ContextMenuAnchor = { x: number; y: number; invoker: HTMLElement };

export function HubContextMenu({ anchor, label, groups, onDismiss, modal, dismissOnInvokerClick }: {
  dismissOnInvokerClick?: boolean;
  modal?: HTMLDialogElement | null;
  anchor: ContextMenuAnchor;
  label: string;
  groups: readonly (readonly ContextMenuItem[] | { heading: string; items: readonly ContextMenuItem[] })[];
  onDismiss: () => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const flyout = useRef<HTMLDivElement>(null);
  const branchButton = useRef<HTMLButtonElement>();
  const focusFlyout = useRef(false);
  const [branch, setBranch] = useState<Extract<ContextMenuItem, { children: unknown }>>();
  const flyoutId = useId();
  const { x, y, invoker } = anchor;
  const enabledItems = (panel = menu.current) => [...(panel?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
  function back() {
    branchButton.current?.focus({ preventScroll: true });
    setBranch(undefined);
  }
  function open(item: NonNullable<typeof branch>, button: HTMLButtonElement, focus: boolean) {
    branchButton.current = button;
    if (branch?.id === item.id && focus) {
      enabledItems(flyout.current)[0]?.focus();
      return;
    }
    focusFlyout.current = focus;
    setBranch(item);
  }
  const restoreFocus = () => { if (invoker.isConnected) invoker.focus({ preventScroll: true }); };

  useLayoutEffect(() => {
    const panel = menu.current!;
    function place() {
      const margin = 4;
      panel.style.left = Math.max(margin, Math.min(x, window.innerWidth - panel.offsetWidth - margin)) + 'px';
      panel.style.top = Math.max(margin, Math.min(y, window.innerHeight - panel.offsetHeight - margin)) + 'px';
      const child = flyout.current;
      const row = branchButton.current;
      if (!child || !row) return;
      const bounds = panel.getBoundingClientRect();
      const right = bounds.right;
      const left = bounds.left - child.offsetWidth;
      const preferred = right + child.offsetWidth <= window.innerWidth - margin || left < margin ? right : left;
      child.style.left = Math.max(margin, Math.min(preferred, window.innerWidth - child.offsetWidth - margin)) + 'px';
      child.style.top = Math.max(margin, Math.min(row.getBoundingClientRect().top - child.clientTop,
        window.innerHeight - child.offsetHeight - margin)) + 'px';
    }
    function dismissInvoker(event: MouseEvent) {
      event.preventDefault();
      event.stopPropagation();
      onDismiss();
    }
    function outside(event: PointerEvent) {
      if (panel.contains(event.target as Node) || flyout.current?.contains(event.target as Node)) return;
      // Keep the menu mounted until we can consume the invoker's activation.
      if (dismissOnInvokerClick && event.button === 0 && invoker.contains(event.target as Node)) return;
      onDismiss();
      // Let the pointer's default focus action settle before recovering lost focus.
      if (modal) requestAnimationFrame(() => {
        const active = document.activeElement;
        if (document.hasFocus() && (active === document.body || active === modal ||
          active?.matches('div[tabindex="-1"]:not([role])'))) restoreFocus();
      });
    }
    function keydown(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      if (branch) back();
      else { restoreFocus(); onDismiss(); }
    }
    place();
    if (focusFlyout.current && flyout.current) {
      enabledItems(flyout.current)[0]?.focus({ preventScroll: true });
      focusFlyout.current = false;
    } else if (!panel.contains(document.activeElement) && !flyout.current?.contains(document.activeElement)) {
      (enabledItems()[0] ?? panel).focus({ preventScroll: true });
    }
    const resize = new ResizeObserver(place);
    resize.observe(panel);
    panel.addEventListener('scroll', place);
    window.addEventListener('resize', place);
    window.addEventListener('blur', onDismiss);
    document.addEventListener('pointerdown', outside, true);
    if (dismissOnInvokerClick) invoker.addEventListener('click', dismissInvoker, true);
    document.addEventListener('keydown', keydown, true);
    return () => {
      resize.disconnect();
      panel.removeEventListener('scroll', place);
      window.removeEventListener('resize', place);
      window.removeEventListener('blur', onDismiss);
      document.removeEventListener('pointerdown', outside, true);
      if (dismissOnInvokerClick) invoker.removeEventListener('click', dismissInvoker, true);
      document.removeEventListener('keydown', keydown, true);
    };
  });

  return createPortal(<div onContextMenu={event => { event.preventDefault(); event.stopPropagation(); }}
    style={modal ? { display: 'contents' } : undefined}
    onBlur={event => {
      if (modal && !event.currentTarget.contains(event.relatedTarget)) onDismiss();
    }}
    onKeyDown={event => {
      if (modal) event.stopPropagation();
      const inFlyout = flyout.current?.contains(event.target as Node);
      if (event.key === 'ArrowLeft' && branch) {
        event.preventDefault();
        back();
        return;
      }
      if (event.key === 'ArrowRight' && event.target instanceof HTMLButtonElement &&
          event.target.getAttribute('aria-haspopup') === 'menu') {
        event.preventDefault();
        event.target.click();
        return;
      }
      const items = enabledItems(inFlyout ? flyout.current : menu.current);
      const current = items.indexOf(document.activeElement as HTMLButtonElement);
      const next = event.key === 'ArrowDown' ? (current + 1) % items.length
        : event.key === 'ArrowUp' ? (current <= 0 ? items.length - 1 : current - 1)
        : event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : undefined;
      if (event.key === 'Tab') {
        if (event.ctrlKey) { event.preventDefault(); restoreFocus(); }
        onDismiss();
      }
      if (next !== undefined) {
        event.preventDefault();
        if (!inFlyout && branch) setBranch(undefined);
        items[next]?.focus();
      }
    }}>
    <div ref={menu} className="hub-context-menu" role="menu" aria-label={label} tabIndex={-1}>
      {groups.map(group => 'items' in group ? group : { heading: undefined, items: group })
        .filter(group => group.items.length).map(({ heading, items }, index) =>
        <div role={heading ? 'group' : 'presentation'} aria-label={heading} key={heading ?? items[0].id}>
        {index > 0 && <div role="separator" />}
        {heading && <div className="hub-context-menu-heading" aria-hidden="true">{heading}</div>}
        {items.map(item => {
          const submenu = 'children' in item;
          const expanded = submenu && item.id === branch?.id;
          const explain = modal && item.disabled && item.disabledReason;
          return <button type="button" role="menuitem" key={item.id} data-context-item={item.id}
            title={item.disabledReason ?? item.secondaryText} aria-description={item.disabledReason}
            disabled={item.disabled && !explain} aria-disabled={explain ? true : undefined}
            tabIndex={-1} aria-haspopup={submenu ? 'menu' : undefined}
            aria-expanded={submenu ? expanded : undefined} aria-controls={expanded ? flyoutId : undefined}
            onPointerEnter={event => {
              if (event.pointerType !== 'mouse' || event.buttons) return;
              if (submenu && !item.disabled) open(item, event.currentTarget, false);
              else if (branch) { event.currentTarget.focus(); setBranch(undefined); }
            }}
            onClick={event => {
              if (item.disabled) return;
              if (submenu) open(item, event.currentTarget, true);
              else {
                if (item.keepOpen) enabledItems().find(button => button !== event.currentTarget)?.focus();
                else { restoreFocus(); onDismiss(); }
                item.select();
              }
            }}>
            <span className="hub-context-menu-icon" aria-hidden="true">{item.icon}</span>
            <span>{item.label}
              {item.secondaryText && <span className="hub-context-menu-detail">{item.secondaryText}</span>}
            </span>
            {item.shortcut && <kbd aria-hidden="true" data-shortcut={item.shortcut} />}
            {submenu && <span className="menu-arrow" aria-hidden="true">›</span>}
          </button>;
        })}
      </div>)}
    </div>
    {branch && <div ref={flyout} id={flyoutId} className="hub-context-menu hub-context-flyout"
      role="menu" aria-label={branch.label}>
      {branch.children.map((item, index) => <Fragment key={item.id}>
        {index > 0 && item.separatorBefore && <div role="separator" />}
        <button type="button" role="menuitem" tabIndex={-1}
          title={item.disabledReason} aria-description={item.disabledReason}
          data-context-item={item.id} disabled={item.disabled}
          onClick={() => { restoreFocus(); onDismiss(); item.select(); }}>
          {item.icon && <span className="hub-context-menu-icon" aria-hidden="true">{item.icon}</span>}
          {item.secondaryText ? <span>{item.label}
            <span className="hub-context-menu-detail">{item.secondaryText}</span>
          </span> : item.label}
        </button>
      </Fragment>)}
    </div>}
  </div>, modal ?? invoker.closest('.hub') ?? document.body);
}
