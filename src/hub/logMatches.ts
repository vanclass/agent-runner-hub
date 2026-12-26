export const searchHighlightLimit = 1000;

export type SearchOptions = { caseSensitive: boolean; wholeWord: boolean; regex: boolean };
export type LogMatch = {
  source: 'terminal' | 'mixed';
  block: number;
  rich?: number;
  text: string;
  start: number;
  end: number;
};

export function searchPattern(query: string, options: SearchOptions) {
  const expression = options.regex ? query : query.replace(/[.*+?^$}{()|[\]\\]/g, '\\$&');
  const word = String.raw`[\p{L}\p{M}\p{N}_]`;
  const source = options.wholeWord ? '(?<!' + word + ')(?:' + expression + ')(?!' + word + ')' : expression;
  const flags = options.caseSensitive ? 'gmu' : 'gimu';
  // A trailing incomplete character class can otherwise consume the word boundary.
  if (options.regex && options.wholeWord) new RegExp(query, flags);
  return new RegExp(source, flags);
}

export function* occurrences(text: string, pattern: RegExp, source: LogMatch['source'], block: number) {
  for (const match of text.matchAll(pattern)) {
    if (!match[0]) continue;
    const start = match.index!;
    yield { source, block, text, start, end: start + match[0].length };
  }
}

export function resultContext({ text, start, end }: LogMatch) {
  const from = text.lastIndexOf('\n', start - 1) + 1;
  const newline = text.indexOf('\n', end);
  const line = text.slice(from, newline < 0 ? undefined : newline);
  // Only a log-line timestamp prefix is evidence for a separate time column.
  const stamp = /^\s*\[?(?:\d{4}-\d\d-\d\d[T ])?((?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d)(?:[.,]\d+)?(?:Z|[+-]\d\d:\d\d)?(?:\]\s*|\s+|$)/.exec(line);
  const offset = start - from;
  const time = stamp && stamp[0].length <= offset ? stamp[1] : undefined;
  const left = Math.max(time ? stamp![0].length : 0, offset - 24);
  return { line, time, before: line.slice(left, offset), hit: text.slice(start, end),
    after: line.slice(end - from, end - from + 100) };
}
