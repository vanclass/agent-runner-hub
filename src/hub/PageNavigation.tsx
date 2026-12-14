import { useState } from 'react';
import { HubContextMenu, type ContextMenuAnchor } from './HubContextMenu';
import type { RunnerPages } from './RunnerPages';
import type { PageSelector } from './runnerPageStream';
import { t } from './i18n';
import './pageNavigation.css';

export function PageNavigation({ pages }: { pages: RunnerPages }) {
  const [menu, setMenu] = useState<{ anchor: ContextMenuAnchor; index: number; selector: PageSelector }>();
  const { index, count } = pages;
  const start = Math.floor(Math.max(0, index) / 5) * 5;
  const arrow = (step: number, icon: string, label: string) => {
    const target = Math.max(0, Math.min(count - 1, index + step));
    return <button type="button" disabled={target === index} onClick={() => pages.select(target)}
      aria-label={label} title={label}>{icon}</button>;
  };
  return <nav className="work-pages" aria-label={t('terminal.pages')}>
    {pages.liveCoverageLimited && <span role="status" title={t('lifecycle.liveCoverageLimited')}
      aria-label={t('lifecycle.liveCoverageLimited')}>⚠</span>}
    {arrow(-5, '«', t('terminal.backFive'))}
    {arrow(-1, '‹', t('terminal.previousPage'))}
    {Array.from({ length: Math.min(count - start, 5) }, (_, offset) => {
      const i = start + offset;
      return <button type="button" key={i} aria-current={i === index ? 'page' : undefined}
        title={i === index && !pages.isContinuous ? t('terminal.continuous') : undefined}
        onClick={() => pages.select(i)} onContextMenu={event => {
          event.preventDefault();
          event.stopPropagation();
          setMenu({ index: i, selector: pages.selector(i)!,
            anchor: { x: event.clientX, y: event.clientY, invoker: event.currentTarget } });
        }}>{i + 1}</button>;
    })}
    {arrow(1, '›', t('terminal.nextPage'))}
    {arrow(5, '»', t('terminal.forwardFive'))}
    {menu && menu.selector === pages.selector(menu.index) && <HubContextMenu anchor={menu.anchor} label={t('terminal.pages')}
      onDismiss={() => setMenu(undefined)} groups={[[
        { id: 'delete', label: t('terminal.deletePage'), disabled: !pages.removable(menu.index),
          select: () => pages.delete(menu.index, false) },
        { id: 'earlier', label: t('terminal.deleteEarlier'),
          disabled: !Array.from({ length: count - menu.index - 1 }, (_, i) => pages.removable(menu.index + 1 + i)).some(Boolean),
          select: () => pages.delete(menu.index, true) },
      ]]} />}
  </nav>;
}
