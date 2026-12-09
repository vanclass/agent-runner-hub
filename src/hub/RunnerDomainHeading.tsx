import { useId, useRef, useState } from 'react';
import { ConfirmationDialog } from './ConfirmationDialog';
import { HubContextMenu, type ContextMenuAnchor } from './HubContextMenu';
import { t, type MessageKey } from './i18n';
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

export type DomainManagement = Pick<RunnerNavigation, 'addDomain' | 'renameDomain' | 'moveDomain' | 'mergeDomain'>;
export type CustomDomainHeading = Extract<RunnerDomain, { kind: 'custom' }>;

export function RunnerDomainHeading({ domain, domains, management, editing, edit, mergeTarget, deleteBlocked, onDelete }: {
  domain: RunnerDomain; domains: readonly RunnerDomain[]; management: DomainManagement;
  editing: boolean; edit: (id: string | undefined) => void; mergeTarget: boolean;
  deleteBlocked?: MessageKey; onDelete: (id: string, tabs: readonly string[]) => void;
}) {
  const [menu, setMenu] = useState<ContextMenuAnchor>();
  const [confirmingDeletion, confirmDeletion] = useState(false);
  const descriptionId = useId();
  const button = useRef<HTMLButtonElement>(null);
  if (domain.kind !== 'custom') {
    return <p className="sidebar-label">{domain.kind === 'unified' ? t('sidebar.runners') : runModeLabel(domain.id)}</p>;
  }

  const peers = domains.filter((peer): peer is CustomDomainHeading => peer.kind === 'custom' && peer.id !== domain.id);
  const uncertain = domain.runners.some(runner => runner.removalRisk === 'unknown');
  function apply(action: () => void, focusId: string) {
    const list = button.current?.closest('.runner-domains');
    action();
    requestAnimationFrame(() => {
      const section = [...(list?.querySelectorAll<HTMLElement>(':scope > .runner-domain') ?? [])]
        .find(section => section.dataset.domain === focusId);
      section?.querySelector<HTMLButtonElement>('.custom-domain-label')?.focus({ preventScroll: true });
    });
  }

  return <>
    {editing ? <div className="rename-row domain-rename">
      <InlineNavigationName name={domain.name} label={t('sidebar.domainName')} finish={(value, restoreFocus) => {
        if (value !== undefined) management.renameDomain(domain.id, value);
        edit(undefined);
        if (restoreFocus) requestAnimationFrame(() => button.current?.focus({ preventScroll: true }));
      }} />
    </div> : <button ref={button} type="button" className="sidebar-label custom-domain-label" title={domain.name}
      aria-label={domain.name} aria-haspopup="menu" aria-expanded={!!menu}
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
      }}>{mergeTarget ? <span role="status">{t('sidebar.domainMergeTarget', { name: domain.name })}</span> : domain.name}</button>}
    {menu && <HubContextMenu anchor={menu} label={domain.name} onDismiss={() => setMenu(undefined)} groups={[[
      { id: 'add-domain', label: t('sidebar.addDomain'), icon: '+',
        select: () => edit(management.addDomain(domain.id, t('sidebar.newDomain'))) },
      { id: 'rename', label: t('sidebar.renameDomain'), icon: '✎', select: () => edit(domain.id) },
      { id: 'move-domain', label: t('sidebar.moveDomain'), children: [
        { id: 'top', label: t('sidebar.domainTop'), select: () => apply(() => management.moveDomain(domain.id, { edge: 'top' }), domain.id) },
        ...peers.map(peer => ({ id: peer.id, label: t('sidebar.domainBelow', { name: peer.name }),
          select: () => apply(() => management.moveDomain(domain.id, { below: peer.id }), domain.id) })),
        { id: 'bottom', label: t('sidebar.domainBottom'), select: () => apply(() => management.moveDomain(domain.id, { edge: 'bottom' }), domain.id) },
      ] },
      { id: 'merge-domain', label: t('sidebar.mergeDomain'), disabled: !peers.length, children: peers.map(peer => ({
        id: peer.id, label: peer.name, select: () => apply(() => management.mergeDomain(domain.id, peer.id), peer.id),
      })) },
    ], [
      { id: 'delete-domain', label: t('sidebar.deleteDomain'), disabled: !!deleteBlocked,
        disabledReason: deleteBlocked && t(deleteBlocked), select: () => {
          if (domain.runners.length) confirmDeletion(true);
          else apply(() => onDelete(domain.id, []), peers[0]?.id ?? domain.id);
        } },
    ]]} />}
    {confirmingDeletion && <ConfirmationDialog title={t('sidebar.domainDeleteTitle')}
      invoker={button.current ?? undefined} describedBy={descriptionId}
      cancelLabel={t('hubExit.cancel')} confirmLabel={t('sidebar.deleteDomain')} confirmDisabled={!!deleteBlocked}
      onCancel={() => confirmDeletion(false)} onConfirm={() => {
        confirmDeletion(false);
        onDelete(domain.id, domain.runners.map(runner => runner.id));
      }} description={<div id={descriptionId}>
        <dl className="tab-close-target">
          <dt>{t('sidebar.domainName')}</dt><dd>{domain.name}</dd>
          <dt>{t('sidebar.domainDeleteTabs')}</dt><dd>{domain.runners.length}</dd>
        </dl>
        <p>{t('sidebar.domainDeleteConsequence')}</p>
        {uncertain && <p>{t('sidebar.domainDeleteUnknown')}</p>}
        {deleteBlocked && <p role="status">{t(deleteBlocked)}</p>}
      </div>} />}
  </>;
}
