import { renderToStaticMarkup } from 'react-dom/server';
import type { RunnerPages } from './RunnerPages';
import { ProjectedLines } from './MixedOutput';
import { historyOutput } from './outputRenderers';
import { MixedSearch } from './mixedSearch';
import { TerminalSearch } from './terminalSearch';
import { occurrences, type LogMatch } from './logMatches';
import { sgr } from './pageContent';

const noCopy = async () => {};

export function retainedMatches(source: NonNullable<ReturnType<RunnerPages['searchSource']>>, pattern: RegExp) {
  const { mixed, terminal, warning, history, cells } = source;
  const suffix = warning ? '\r\n' + warning : '';
  const output = mixed ? <ProjectedLines {...mixed} copy={noCopy} theme={{}} historical={!terminal} />
    : history?.messages && historyOutput(history, noCopy, suffix);
  if (output) {
    // Inert markup shares the reader's text boundaries without running effects or creating readers.
    const template = document.createElement('template');
    template.innerHTML = renderToStaticMarkup(<div>{output}</div>).replaceAll('\r', '&#13;');
    return MixedSearch.scan(template.content.firstElementChild as HTMLElement, pattern);
  }
  if (terminal) return new TerminalSearch(terminal).find(pattern, false);
  const lines = history ? history.text.split(/\r?\n/) : cells!.lines;
  const results: LogMatch[] = [];
  for (let i = 0; i < lines.length; i++)
    for (const hit of occurrences(lines[i].replace(sgr, ''), pattern, 'terminal', i)) results.push(hit);
  if (warning) results.push(...occurrences(warning, pattern, 'terminal', lines.length));
  return results;
}
