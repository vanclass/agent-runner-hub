import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { t } from './i18n';

export function ComposerPresentation({ text, compact = false, className = '', children }: {
  text: string; compact?: boolean; className?: string; children: ReactNode;
}) {
  const host = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const area = host.current!, workspace = area.closest('.workspace')!;
    const references = area.querySelector<HTMLElement>('.composer-reference-content')!;
    const runner = area.classList.contains('runner-composer');
    const alignActions = () => {
      const input = area.querySelector('textarea')!;
      area.style.setProperty('--instruction-scrollbar-width', `${input.offsetWidth - input.clientWidth}px`);
    };
    const fit = () => {
      const input = area.querySelector('textarea')!;
      const style = getComputedStyle(input), output = workspace.querySelector<HTMLElement>('.output')!;
      const outputStyle = getComputedStyle(output);
      const line = parseFloat(style.lineHeight);
      // Keep end-of-content clearance out of the minimum and compact heights.
      const base = line * input.rows + 2 * parseFloat(style.paddingTop);
      const row = workspace.querySelector<HTMLElement>('.xterm-rows > div');
      const logLine = row?.getBoundingClientRect().height || line;
      // The log wrapper flexes with the output while activity is visible.
      // Only its non-output children consume fixed space beside the composer.
      const siblings = Array.from(workspace.children)
        .flatMap(child => child.matches('.workspace-log-area') ? Array.from(child.children) : [child])
        .filter(child => child !== area && child !== output);
      const occupied = siblings.reduce((height, sibling) => {
        const { marginTop, marginBottom } = getComputedStyle(sibling);
        return height + sibling.getBoundingClientRect().height + parseFloat(marginTop) + parseFloat(marginBottom);
      }, 0);
      const terminal = output.querySelector<HTMLElement>('.terminal-host');
      const chrome = terminal ? output.clientHeight - terminal.clientHeight
        : parseFloat(outputStyle.paddingTop) + parseFloat(outputStyle.paddingBottom);
      const reserve = logLine * 3 + chrome;
      const padding = parseFloat(getComputedStyle(area).paddingBottom);
      const budget = Math.max(base, workspace.clientHeight - occupied - reserve - padding - 2);
      // 첨부 영역 비율이다. 늘리면 첨부 공간이 커지고, 줄이면 본문 공간이 커진다.
      references.style.maxHeight = `${Math.max(0, (budget - base) / 2)}px`;
      input.style.height = '0px';
      input.style.height = `${compact ? base : Math.min(Math.max(base, input.scrollHeight), budget - references.offsetHeight)}px`;
      if (runner) alignActions();
    };
    fit();
    const resize = new ResizeObserver(fit);
    resize.observe(workspace);
    for (const element of workspace.querySelectorAll('.hub-activity, .output, .composer-reference-content')) resize.observe(element);
    // Foreground replies replace the draft editor and own their text independently.
    const changes = new MutationObserver(records => {
      if (records.some(record => references.contains(record.target))) fit();
      else if (runner) alignActions();
    });
    changes.observe(runner ? references.parentElement! : references,
      { childList: true, subtree: true, characterData: true });
    references.addEventListener('load', fit, true);
    window.addEventListener('resize', fit);
    return () => {
      resize.disconnect(); changes.disconnect(); references.removeEventListener('load', fit, true);
      window.removeEventListener('resize', fit);
    };
  }, [text, compact]);
  return <section ref={host} className={`composer-area ${className}`.trim()} aria-label={t('composer.label')}>{children}</section>;
}
