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

  find(pattern: RegExp) {
    this.clear();
    const matches: LogMatch[] = [];
    let groupIndex = 0;
    const walker = document.createTreeWalker(this.root, NodeFilter.SHOW_TEXT);
    let block: Element | null = null;
    let text = '';
    let nodes: { node: Text; from: number }[] = [];
    const scan = () => {
      let i = 0;
      for (const match of occurrences(text, pattern, 'mixed', groupIndex)) {
        const { start, end } = match;
        const range = new Range();
        while (nodes[i + 1]?.from <= start) i++;
        range.setStart(nodes[i].node, start - nodes[i].from);
        while (nodes[i + 1]?.from < end) i++;
        range.setEnd(nodes[i].node, end - nodes[i].from);
        this.ranges.push(range);
        matches.push(match);
      }
      groupIndex++;
      nodes = [];
      text = '';
    };
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement!;
      if (parent.closest('button')) continue;
      const group = parent.closest('div,p,pre,li,th,td,h1,h2,h3,h4,h5,h6,blockquote');
      if (block !== group) scan();
      block = group;
      nodes.push({ node: node as Text, from: text.length });
      text += node.textContent;
    }
    scan();
    CSS.highlights.set('log-match', new Highlight(...this.ranges.slice(0, searchHighlightLimit)));
    return matches;
  }

  select(index: number, reveal: boolean) {
    const current = this.ranges[index];
    if (!current) return;
    CSS.highlights.set('log-current', new Highlight(current));
    if (!reveal) return;
    const rect = current.getBoundingClientRect(), view = this.root.getBoundingClientRect();
    if (rect.top < view.top + 40 || rect.bottom > view.bottom - 50)
      this.restore(this.root.scrollTop + rect.top - view.top - view.height / 2);
  }
}
