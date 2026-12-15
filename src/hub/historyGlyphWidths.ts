import type { Terminal } from '@xterm/xterm';

type WidthCache = {
  _measureElements: HTMLElement[];
  _measure(chars: string, variant: number): number;
  get(chars: string, bold: boolean, italic: boolean): number;
};
type Core = { _renderService?: { _renderer?: { value?: { _widthCache?: WidthCache } } } };

// xterm 6's DOM renderer writes a span and reads offsetWidth on every
// cache miss. Batch just the visible misses into one layout, using its
// own font variants, measurement precision and cache key/invalidation.
export function measureHistoryGlyphs(terminal: Terminal) {
  const core = (terminal as unknown as { _core?: Core })._core;
  const cache = core?._renderService?._renderer?.value?._widthCache;
  if (!cache?._measure || !cache.get || cache._measureElements?.length !== 4) return;
  const container = cache._measureElements[0].parentElement;
  if (!container?.isConnected) return;

  const buffer = terminal.buffer.normal;
  const cell = buffer.getNullCell();
  const misses = new Map<string, HTMLElement>();
  const measure = cache._measure;
  const fragment = document.createDocumentFragment();
  const visit = () => {
    for (let y = 0; y < terminal.rows; y++) {
      const row = buffer.getLine(buffer.viewportY + y);
      if (!row) continue;
      for (let x = 0; x < terminal.cols; x++) {
        if (!row.getCell(x, cell) || !cell.getWidth()) continue;
        cache.get(cell.getChars() || ' ', !!cell.isBold(), !!cell.isItalic());
      }
    }
  };
  try {
    // A zero width is never cached. Collect the misses synchronously
    // before any reads and restore the normal path before yielding.
    cache._measure = (chars, variant) => {
      const key = variant + chars;
      if (!misses.has(key)) {
        const span = cache._measureElements[variant].cloneNode(false) as HTMLElement;
        span.textContent = chars.repeat(32);
        fragment.appendChild(span);
        misses.set(key, span);
      }
      return 0;
    };
    visit();
    if (!misses.size) return;
    container.appendChild(fragment);
    cache._measure = (chars, variant) => misses.get(variant + chars)!.offsetWidth / 32;
    visit();
  } finally {
    cache._measure = measure;
    for (const span of misses.values()) span.remove();
  }
}
