export const searchHighlightLimit = 1000;

// DOM ranges preserve React's text nodes and the user's independent selection.
export class MixedSearch {
  private query = '';
  private index = 0;
  constructor(readonly root: HTMLElement, private readonly moved: (root: HTMLElement) => void) {}

  clear() {
    CSS.highlights.delete('log-match');
    CSS.highlights.delete('log-current');
    this.query = '';
  }

  find(query: string, step: number, reveal: boolean) {
    const matches: Range[] = [];
    const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
    const walker = document.createTreeWalker(this.root, NodeFilter.SHOW_TEXT);
    let block: Element | null = null;
    let text = '';
    let nodes: { node: Text; from: number }[] = [];
    const scan = () => {
      let i = 0;
      for (const match of text.matchAll(pattern)) {
        if (matches.length >= searchHighlightLimit) break;
        const start = match.index!, end = start + match[0].length;
        const range = new Range();
        while (nodes[i + 1]?.from <= start) i++;
        range.setStart(nodes[i].node, start - nodes[i].from);
        while (nodes[i + 1]?.from < end) i++;
        range.setEnd(nodes[i].node, end - nodes[i].from);
        matches.push(range);
      }
      nodes = [];
      text = '';
    };
    for (let node = walker.nextNode(); node && matches.length < searchHighlightLimit; node = walker.nextNode()) {
      const parent = node.parentElement!;
      if (parent.closest('button')) continue;
      const group = parent.closest('div,p,pre,li,th,td,h1,h2,h3,h4,h5,h6,blockquote');
      if (block !== group) scan();
      block = group;
      nodes.push({ node: node as Text, from: text.length });
      text += node.textContent;
    }
    scan();
    if (query !== this.query) this.index = 0;
    this.clear();
    this.query = query;
    if (matches.length) {
      this.index = (this.index + step + matches.length) % matches.length;
      const current = matches[this.index];
      CSS.highlights.set('log-match', new Highlight(...matches));
      CSS.highlights.set('log-current', new Highlight(current));
      if (reveal) {
        const rect = current.getBoundingClientRect(), view = this.root.getBoundingClientRect();
        if (rect.top < view.top + 40 || rect.bottom > view.bottom - 50) {
          const before = this.root.scrollTop;
          this.root.scrollTop += rect.top - view.top - view.height / 2;
          if (this.root.scrollTop !== before) this.moved(this.root);
        }
      }
    }
    return { resultCount: matches.length, resultIndex: matches.length ? this.index : -1 };
  }
}
