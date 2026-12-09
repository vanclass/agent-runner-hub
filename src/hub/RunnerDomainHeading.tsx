import { useRef, useState } from 'react';
import { HubContextMenu, type ContextMenuAnchor } from './HubContextMenu';
import { t } from './i18n';
import type { RunnerDomain, RunnerNavigation, RunnerPlacement } from './RunnerNavigation';
import { runModeLabel } from './runModeLabel';

export function InlineNavigationName({ name, label, finish }: {
  name: string; label: string; finish: (value: string | undefined, restoreFocus: boolean) => void;
}) {
  const [draft, setDraft] = useState(name);
  const done = useRef(false);
  function end(save: boolean, restoreFocus: boolean) {
    if (done.current) return;
    done.current = true;
    finish(save && draft.trim() ? draft : undefined, restoreFocus);
  }
  return <input aria-label={label} value={draft} autoFocus onFocus={event => event.currentTarget.select()}
    onChange={event => setDraft(event.target.value)} onBlur={() => end(true, false)}
    onKeyDown={event => {
      if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); end(true, true); }
      if (event.key === 'Escape') { event.preventDefault(); end(false, true); }
    }} />;
}

export function domainPlacement(domain: RunnerDomain): RunnerPlacement | undefined {
  if (domain.kind === 'run-mode') return { kind: 'manual', mode: domain.id };
  if (domain.kind === 'custom') return { kind: 'custom', domainId: domain.id };
}

export type DomainManagement = Pick<RunnerNavigation, 'addDomain' | 'renameDomain'>;

export function RunnerDomainHeading({ domain, management, editing, edit }: {
  domain: RunnerDomain; management: DomainManagement; editing: boolean; edit: (id: string | undefined) => void;
}) {
  const [menu, setMenu] = useState<ContextMenuAnchor>();
  const button = useRef<HTMLButtonElement>(null);
  if (domain.kind !== 'custom') {
    return <p className="sidebar-label">{domain.kind === 'unified' ? t('sidebar.runners') : runModeLabel(domain.id)}</p>;
  }

  return <>
    {editing ? <div className="rename-row domain-rename">
      <InlineNavigationName name={domain.name} label={t('sidebar.domainName')} finish={(value, restoreFocus) => {
        if (value !== undefined) management.renameDomain(domain.id, value);
        edit(undefined);
        if (restoreFocus) requestAnimationFrame(() => button.current?.focus({ preventScroll: true }));
      }} />
    </div> : <button ref={button} type="button" className="sidebar-label custom-domain-label" title={domain.name}
      aria-haspopup="menu" aria-expanded={!!menu}
      onClick={event => {
        if (event.detail !== 0) return;
        const rect = event.currentTarget.getBoundingClientRect();
        setMenu({ x: rect.left, y: rect.bottom, invoker: event.currentTarget });
      }}
      onDoubleClick={() => { setMenu(undefined); edit(domain.id); }}
      onContextMenu={event => {
        event.preventDefault();
        setMenu({ x: event.clientX, y: event.clientY, invoker: event.currentTarget });
      }}
      onKeyDown={event => {
        if (event.key === 'F2') { event.preventDefault(); setMenu(undefined); edit(domain.id); }
        if (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10') {
          event.preventDefault();
          const rect = event.currentTarget.getBoundingClientRect();
          setMenu({ x: rect.left, y: rect.bottom, invoker: event.currentTarget });
        }
      }}>{domain.name}</button>}
    {menu && <HubContextMenu anchor={menu} label={domain.name} onDismiss={() => setMenu(undefined)} groups={[[
      { id: 'add-domain', label: t('sidebar.addDomain'), icon: '+',
        select: () => edit(management.addDomain(domain.id, t('sidebar.newDomain'))) },
      { id: 'rename', label: t('sidebar.renameDomain'), icon: '✎', select: () => edit(domain.id) },
    ]]} />}
  </>;
}
