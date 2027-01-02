import { memo, useState } from 'react';
import { HubContextMenu, type ContextMenuAnchor } from './HubContextMenu';
import type { RunnerPages } from './RunnerPages';
import { useHubTranslation } from './i18n';
import './pageNavigation.css';

// The revision renders the controls again after the mutable page list changes.
export const PageNavigation = memo(function PageNavigation({ pages }: { pages: RunnerPages; revision: number }) {
  const { t } = useHubTranslation();
  const [menu, setMenu] = useState<{ anchor: ContextMenuAnchor; index: number; page: object }>();
  const { index, count } = pages;
  const removable = menu && pages.removable(menu.index);
  const earlier = menu && pages.hasEarlier(menu.index);
  const start = Math.floor(Math.max(0, index) / 5) * 5;
  const arrow = (step: number, icon: string, label: string) => {
    const target = Math.max(0, Math.min(count - 1, index + step));
    return <button type="button" disabled={target === index} onClick={() => pages.select(target)}
      aria-label={label} title={label}>{icon}</button>;
  };
  return <nav className="work-pages" aria-label={t('terminal.pages')}>
    {pages.liveCoverageLimited && <span role="status" title={t(pages.liveCoverageMessage)}
      aria-label={t(pages.liveCoverageMessage)}>⚠</span>}
    {arrow(-5, '«', t('terminal.backFive'))}
    {arrow(-1, '‹', t('terminal.previousPage'))}
    {Array.from({ length: Math.min(count - start, 5) }, (_, offset) => {
      const i = start + offset;
      return <button type="button" key={i} aria-current={i === index ? 'page' : undefined}
        onClick={() => pages.select(i)} onContextMenu={event => {
          event.preventDefault();
          event.stopPropagation();
          setMenu({ index: i, page: pages.identity(i)!,
            anchor: { x: event.clientX, y: event.clientY, invoker: event.currentTarget } });
        }}>{i + 1}</button>;
    })}
    {arrow(1, '›', t('terminal.nextPage'))}
    {arrow(5, '»', t('terminal.forwardFive'))}
    {menu && menu.page === pages.identity(menu.index) && <HubContextMenu anchor={menu.anchor} label={t('terminal.pages')}
      onDismiss={() => setMenu(undefined)} groups={[[
        { id: 'delete', label: t('terminal.deletePage'), disabled: !removable,
          disabledReason: removable ? undefined : t(menu.index === 0 && pages.idle ? 'terminal.idlePage' : 'terminal.protectedPage'),
          select: () => pages.delete(menu.index, false) },
        { id: 'earlier', label: t('terminal.deleteEarlier'),
          disabled: !earlier, disabledReason: earlier ? undefined : t('terminal.noEarlier'),
          select: () => pages.delete(menu.index, true) },
      ]]} />}
  </nav>;
});
