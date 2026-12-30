import { memo, useLayoutEffect, useMemo, useRef, type RefObject, type ReactNode } from 'react';
import type { ITerminalOptions, ITheme } from '@xterm/xterm';
import type { Block, PageContent } from './pageContent';
import { chunkSize, groupSize, type LineGroup } from './liveLines';
import type { RunnerLogViewportState } from './runnerLogViewportState';
import { bindLogTextDrag } from './logTextDrag';
import { logKeyAction } from './runnerLogKeys';
import { outputRenderers } from './outputRenderers';
import { AgentReferencePreviews, AgentReferenceScope } from './AgentReferenceView';
import { TerminalLine } from './TerminalLine';
import './mixedOutput.css';

function Fallback({ block, theme }: { block: Block; theme: ITheme }) {
  return block.fallback?.map((line, i) => <TerminalLine key={i} line={line} theme={theme} />);
}

type RangeProps = {
  blocks: Block[];
  theme: ITheme;
  copy: RunnerLogViewportState['copy'];
  first: number;
};

const Chunk = memo(function Chunk({ start, lines, blocks, theme, copy, first }:
  RangeProps & { start: number; lines: string[] }) {
  const result: ReactNode[] = [];
  const end = start + lines.length;
  let cursor = first;
  function append(stop: number) {
    while (cursor < stop) {
      result.push(<TerminalLine key={cursor} line={lines[cursor - start]} theme={theme} />);
      cursor++;
    }
  }
  let low = 0, high = blocks.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (blocks[mid].end < first) low = mid + 1;
    else high = mid;
  }
  for (let i = low; i < blocks.length; i++) {
    const block = blocks[i];
    // Supplemental content belongs to the preceding publication even
    // when the next line begins a new chunk.
    const position = block.start === block.end ? block.start - 1 : block.start;
    if (position >= end) break;
    const Renderer = outputRenderers.get(block.content.kind);
    if (!Renderer) continue;
    if (position >= first) {
      append(block.start);
      result.push(<Renderer key={block.content.id} content={block.content} copy={copy} readMarkdown={block.readMarkdown}
        fallback={<Fallback block={block} theme={theme} />} />);
    }
    cursor = Math.max(cursor, block.end);
  }
  append(end);
  return result;
});

const Group = memo(function Group({ group, first, ...props }: RangeProps & { group: LineGroup }) {
  return group.chunks.map((lines, index) => {
    const start = group.start + index * chunkSize;
    return <Chunk key={start} start={start} first={Math.max(first, start)} lines={lines} {...props} />;
  });
});

type Projection = NonNullable<ReturnType<PageContent['project']>>;
type Props = { page: Projection | { owner: { scrollTop?: number }; output: ReactNode[] }; inactive?: boolean;
  historical: boolean; options: ITerminalOptions; viewport: RunnerLogViewportState;
  host: RefObject<HTMLDivElement>; onAway: (away: boolean) => void };

export const ProjectedLines = memo(function ProjectedLines({ blocks, lines, first, theme, copy, historical }:
  RangeProps & { lines: Projection['lines']; historical: boolean }) {
  if (!Array.isArray(lines)) {
    return lines.groups.map(group => <Group key={Math.floor(group.start / groupSize)} group={group}
      first={Math.max(first, group.start)} blocks={blocks} theme={theme!} copy={copy} />);
  }
  const history = lines;
  const result: ReactNode[] = [];
  let cursor = 0;
  function append(target: ReactNode[], end: number) {
    while (cursor < end) {
      const start = cursor;
      // Keep normal-flow wrapping and selection. Plain, nonempty runs in a
      // frozen page need only one text node between rich or styled rows.
      if (historical) {
        while (cursor < end && /^\x1b\[0m[^\x1b]+$/.test(history[cursor])) cursor++;
      }
      const line = cursor > start
        ? history.slice(start, cursor).map(value => value.slice(4)).join('\n')
        : history[cursor++];
      target.push(<TerminalLine key={first + start} line={line} theme={theme!} />);
    }
  }
  for (const block of blocks) {
    const Renderer = outputRenderers.get(block.content.kind);
    if (!Renderer) continue;
    append(result, block.start - first);
    const fallback: ReactNode[] = [];
    append(fallback, block.end - first);
    result.push(<Renderer key={block.content.id} content={block.content} copy={copy}
      readMarkdown={block.readMarkdown} fallback={fallback} />);
  }
  append(result, lines.length);
  return result;
});

export function MixedOutput({ page, historical, options, viewport, host, onAway, inactive }: Props) {
  const { owner } = page;
  const { copy, search } = viewport;
  const previews = useMemo(() => inactive ? undefined : new AgentReferencePreviews(), [inactive, owner]);
  const latest = useRef<number>();
  const wheelFrame = useRef<number>();
  function clearWheel() {
    if (wheelFrame.current !== undefined) cancelAnimationFrame(wheelFrame.current);
    wheelFrame.current = undefined;
  }
  function remember(node: HTMLElement) {
    clearWheel();
    const bottom = node.scrollHeight - node.clientHeight;
    const away = node.scrollTop < bottom - 1;
    latest.current = away ? undefined : bottom;
    owner.scrollTop = away ? node.scrollTop : undefined;
    onAway(away);
  }
  useLayoutEffect(() => {
    const node = host.current!;
    if (inactive) {
      const selection = window.getSelection();
      if (selection && (node.contains(selection.anchorNode) || node.contains(selection.focusNode)))
        selection.removeAllRanges();
      return;
    }
    const follow = () => {
      if (owner.scrollTop !== undefined) return;
      latest.current = node.scrollHeight - node.clientHeight;
      if (node.scrollTop !== latest.current) node.scrollTop = latest.current;
    };
    if (owner.scrollTop === undefined) follow();
    else {
      latest.current = undefined;
      if (node.scrollTop !== owner.scrollTop) node.scrollTop = owner.scrollTop;
    }
    onAway(owner.scrollTop !== undefined);
    const detach = search.attach(node, remember);
    const drag = bindLogTextDrag(node, event => {
      if (event.target instanceof Element && event.target.closest('.message-footer')) return;
      const selection = window.getSelection();
      if (!selection?.rangeCount || selection.isCollapsed) return;
      const range = selection.getRangeAt(0);
      if (node.contains(range.commonAncestorContainer) && Array.from(range.getClientRects()).some(rect =>
        event.clientX >= rect.left && event.clientX < rect.right &&
        event.clientY >= rect.top && event.clientY < rect.bottom)) return { text: selection.toString() };
    });
    const resize = new ResizeObserver(follow);
    resize.observe(node);
    resize.observe(node.firstElementChild!);
    return () => { clearWheel(); resize.disconnect(); detach(); drag(); };
  }, [owner, search, host, onAway, inactive]);
  // A submission can resume following before a single new cell arrives.
  useLayoutEffect(() => {
    if (inactive || owner.scrollTop !== undefined || latest.current !== undefined) return;
    const node = host.current!;
    latest.current = node.scrollHeight - node.clientHeight;
    node.scrollTop = latest.current;
    onAway(false);
  });
  return <div ref={host} className="mixed-output" tabIndex={inactive ? -1 : 0} aria-hidden={inactive}
    style={{ backgroundColor: options.theme?.background, color: options.theme?.foreground,
      fontFamily: options.fontFamily, fontSize: options.fontSize }}
    onWheel={event => {
      if (inactive) return;
      clearWheel();
      // A wheel gesture at a boundary may never produce a scroll event.
      if (event.deltaY < 0 && !event.ctrlKey)
        wheelFrame.current = requestAnimationFrame(() => { wheelFrame.current = undefined; });
    }}
    onScroll={({ currentTarget: node }) => {
      if (inactive) return;
      const bottom = node.scrollHeight - node.clientHeight;
      const away = node.scrollTop < bottom - 1;
      // Between two preview resizes the browser can clamp scrollTop to a
      // shorter page, then deliver scroll before ResizeObserver sees the growth.
      if (away && latest.current !== undefined) {
        if (node.scrollTop >= latest.current - 1) return;
        if (latest.current !== bottom && wheelFrame.current === undefined && !node.matches(':active')) return;
      }
      remember(node);
    }}
    onKeyDown={event => {
      if (inactive) return;
      const node = event.currentTarget;
      if (event.target instanceof Element && event.target.closest('dialog')) return;
      if (event.target instanceof HTMLButtonElement && event.key === 'Enter') return;
      const selection = window.getSelection();
      const action = logKeyAction(event.nativeEvent, 'terminal');
      const before = node.scrollTop;
      switch (action) {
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
      if (node.scrollTop !== before) remember(node);
      event.preventDefault();
      event.stopPropagation();
    }}><div><AgentReferenceScope.Provider value={previews}>
      {'output' in page ? page.output : <ProjectedLines lines={page.lines} blocks={page.blocks} first={page.first}
        theme={options.theme!} copy={copy} historical={historical} />}
    </AgentReferenceScope.Provider></div></div>;
}
