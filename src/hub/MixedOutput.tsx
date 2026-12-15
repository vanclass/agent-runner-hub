import { useLayoutEffect, type RefObject, type ReactNode } from 'react';
import type { ITerminalOptions } from '@xterm/xterm';
import type { PageContent } from './pageContent';
import type { RunnerLogViewportState } from './runnerLogViewportState';
import { bindLogTextDrag } from './logTextDrag';
import { logKeyAction } from './runnerLogKeys';
import { outputRenderers } from './outputRenderers';
import { TerminalLine } from './TerminalLine';
import './mixedOutput.css';

type Projection = NonNullable<ReturnType<PageContent['project']>>;
type Props = { page: Projection; options: ITerminalOptions; viewport: RunnerLogViewportState;
  host: RefObject<HTMLDivElement>; onAway: (away: boolean) => void };

function renderLines({ blocks, lines, first }: Projection, { theme }: ITerminalOptions,
  copy: RunnerLogViewportState['copy']) {
  const result: ReactNode[] = [];
  const line = (i: number) => <TerminalLine key={i + first} line={lines[i]} theme={theme!} />;
  let cursor = 0;
  for (const block of blocks) {
    const Renderer = outputRenderers.get(block.content.kind);
    if (!Renderer) continue;
    while (cursor < block.start) result.push(line(cursor++));
    const fallback = [];
    while (cursor < block.end) fallback.push(line(cursor++));
    result.push(<Renderer key={block.content.id} content={block.content} copy={copy} fallback={fallback} />);
  }
  while (cursor < lines.length) result.push(line(cursor++));
  return result;
}

export function MixedOutput({ page, options, viewport, host, onAway }: Props) {
  const { owner } = page;
  const { copy, search } = viewport;
  useLayoutEffect(() => {
    const node = host.current!;
    node.scrollTop = owner.scrollTop ?? node.scrollHeight;
    onAway(owner.scrollTop !== undefined);
    const detach = search.attach(node);
    const drag = bindLogTextDrag(node, event => {
      const selection = window.getSelection();
      if (!selection?.rangeCount || selection.isCollapsed) return;
      const range = selection.getRangeAt(0);
      if (node.contains(range.commonAncestorContainer) && Array.from(range.getClientRects()).some(rect =>
        event.clientX >= rect.left && event.clientX < rect.right &&
        event.clientY >= rect.top && event.clientY < rect.bottom)) return { text: selection.toString() };
    });
    const resize = new ResizeObserver(() => {
      search.refresh();
      if (owner.scrollTop === undefined) node.scrollTop = node.scrollHeight;
    });
    resize.observe(node);
    resize.observe(node.firstElementChild!);
    return () => { resize.disconnect(); detach(); drag(); };
  }, [owner, search, host, onAway]);
  useLayoutEffect(() => {
    const node = host.current!;
    if (owner.scrollTop === undefined) node.scrollTop = node.scrollHeight;
    search.refresh();
  }, [page, host, owner, search]);
  return <div ref={host} className="mixed-output" tabIndex={0}
    style={{ backgroundColor: options.theme?.background, color: options.theme?.foreground,
      fontFamily: options.fontFamily, fontSize: options.fontSize }}
    onScroll={({ currentTarget: node }) => {
      const away = node.scrollTop + node.clientHeight < node.scrollHeight - 1;
      owner.scrollTop = away ? node.scrollTop : undefined;
      onAway(away);
    }}
    onKeyDown={event => {
      const node = event.currentTarget;
      if (event.target instanceof Element && event.target.closest('dialog')) return;
      if (event.target instanceof HTMLButtonElement && event.key === 'Enter') return;
      const selection = window.getSelection();
      switch (logKeyAction(event.nativeEvent, 'terminal')) {
        case 'top': node.scrollTop = 0; break;
        case 'latest': node.scrollTop = node.scrollHeight; break;
        case 'lineUp': node.scrollTop -= parseFloat(getComputedStyle(node).lineHeight); break;
        case 'lineDown': node.scrollTop += parseFloat(getComputedStyle(node).lineHeight); break;
        case 'pageUp': node.scrollTop -= node.clientHeight; break;
        case 'pageDown': node.scrollTop += node.clientHeight; break;
        case 'selectAll': selection?.selectAllChildren(node); break;
        case 'copy':
          if (selection && node.contains(selection.anchorNode)) void copy(selection.toString());
          break;
        case 'openSearch': search.open(); break;
        case 'nextMatch': search.navigate(); break;
        case 'previousMatch': search.navigate(true); break;
        case 'escape':
          if (search.snapshot().open) search.close();
          else selection?.removeAllRanges();
          break;
        default: return;
      }
      event.preventDefault();
      event.stopPropagation();
    }}><div>{renderLines(page, options, copy)}</div></div>;
}
