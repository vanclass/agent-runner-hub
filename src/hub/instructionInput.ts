// Python str.isspace(), including its extra information separators and excluding BOM.
export const runnerWhitespace = /[\t-\r \x1c-\x1f\x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]/;
function runnerCommandCandidate(text: string) {
  let start = 0;
  while (start < text.length && runnerWhitespace.test(text[start])) start++;
  return text.slice(start);
}

// Product slash dispatch strips the argument before forwarding it.
export function exactRunArgument(text: string) {
  return !!text && !runnerWhitespace.test(text[0]) && !runnerWhitespace.test(text[text.length - 1]);
}

export function typedRunArguments(text: string) {
  const candidate = runnerCommandCandidate(text);
  // Match the canonical slash parser: consume one separator, preserve the full argument.
  if (candidate === '/run') return '';
  if (candidate.length > 4 && candidate.startsWith('/run') && runnerWhitespace.test(candidate[4])) return candidate.slice(5);
}

export function runnerCommandName(text: string) {
  const candidate = runnerCommandCandidate(text);
  const separator = candidate.search(runnerWhitespace);
  return separator < 0 ? candidate : candidate.slice(0, separator);
}

function workCommandName(command: string) {
  return command === '/run' || command === '/resume' || command === '/recover' || command === '/reissue';
}

export function isWorkDeliveryCommand(text: string) {
  return workCommandName(runnerCommandName(text));
}

function classifyInstruction(text: string) {
  const name = runnerCommandName(text);
  // Product execution uses JS trim for blank input, independently of Runner slash syntax.
  const kind = !text ? 'empty' : name.startsWith('/') ? 'command' : text.trim() ? 'text' : 'whitespace';
  return { text, kind, name, workCommand: workCommandName(name) } as const;
}

export function submissionIntent(text: string, run: boolean) {
  const input = classifyInstruction(text);
  // Ctrl+Enter keeps slash-prefixed content literal, even for /run.
  return { ...input, command: !run && input.kind === 'command', run };
}
