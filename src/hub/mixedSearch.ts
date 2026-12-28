import { occurrences, searchHighlightLimit, type LogMatch } from './logMatches';

// DOM ranges preserve React's text nodes and the user's independent selection.
export class MixedSearch {
  private ranges: Range[] = [];

  restore(top: number) {
    this.root.scrollTop = top;
    this.moved(this.root);
  }
  constructor(readonly root: HTMLElement, private readonly moved: (root: HTMLElement) => void) {}

  clear() {
    CSS.highlights.delete('log-match');
    CSS.highlights.delete('log-current');
    this.ranges = [];
  }

  expand(hit: LogMatch) {
    if (hit.rich === undefined) return false;
    const block = this.root.querySelectorAll('.rich-output')[hit.rich];
    const button = block?.querySelector<HTMLButtonElement>('header button[aria-expanded=false]');
    button?.click();
    return !!button;
  }

  find(pattern: RegExp, retained = false) {
    this.clear();
    const matches = MixedSearch.scan(this.root, pattern, this.ranges, retained);
    CSS.highlights.set('log-match', new Highlight(...this.ranges.slice(0, searchHighlightLimit)));
    return matches;
  }

  static scan(root: HTMLElement, pattern: RegExp, ranges?: Range[], retained = true) {
    const matches: LogMatch[] = [];
    // Rich disclosures and transient image status must not shift subsequent log offsets.
    const sections = new Map(Array.from(root.querySelectorAll('.rich-output'), (node, i) => [node, i]));
    const indices = new Map<number | undefined, number>();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let block: Element | null = null;
    let text = '';
    let nodes: { node: Text; from: number }[] = [];
    const scan = () => {
      let i = 0;
      const section = block?.closest('.rich-output');
      const rich = section ? sections.get(section) : undefined;
      const groupIndex = indices.get(rich) ?? 0;
      indices.set(rich, groupIndex + 1);
      for (const match of occurrences(text, pattern, 'mixed', groupIndex)) {
        matches.push(rich === undefined ? match : { ...match, rich });
        if (!ranges) continue;
        const { start, end } = match;
        const range = new Range();
        while (nodes[i + 1]?.from <= start) i++;
        range.setStart(nodes[i].node, start - nodes[i].from);
        while (nodes[i + 1]?.from < end) i++;
        range.setEnd(nodes[i].node, end - nodes[i].from);
        ranges.push(range);
      }
      nodes = [];
      text = '';
    };
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement!;
      if (parent.closest(retained ? 'button:not(.agent-reference),.output-image,.agent-local-image'
        : 'button:not(.agent-reference),.agent-local-image')) continue;
      const group = parent.closest('div,p,pre,li,th,td,h1,h2,h3,h4,h5,h6,blockquote');
      if (block !== group) scan();
      block = group;
      nodes.push({ node: node as Text, from: text.length });
      text += node.textContent;
    }
    scan();
    return matches;
  }

  select(index: number, reveal: boolean) {
    const current = this.ranges[index];
    if (!current) return;
    CSS.highlights.set('log-current', new Highlight(current));
    if (!reveal) return;
    for (let node = current.startContainer.parentElement; node; node = node.parentElement) {
      if (node.scrollWidth > node.clientWidth && /auto|scroll/.test(getComputedStyle(node).overflowX)) {
        const hit = current.getClientRects()[0];
        const left = node.getBoundingClientRect().left + node.clientLeft;
        if (hit && (hit.left < left || hit.right > left + node.clientWidth))
          node.scrollLeft += hit.left - left - Math.max(0, (node.clientWidth - hit.width) / 2);
      }
      if (node === this.root) break;
    }
    const rect = current.getBoundingClientRect(), view = this.root.getBoundingClientRect();
    if (rect.top < view.top + 40 || rect.bottom > view.bottom - 50)
      this.restore(this.root.scrollTop + rect.top - view.top - view.height / 2);
  }
}
