import { relativeTarget, type ReferenceContext } from './referenceContext';

export type AgentReference = { origin?: ReferenceContext; kind: 'web' | 'local' | 'relative'; target: string; original: string };

const drive = /^[a-z]:[\\/](?![\\/])/i;
const absolute = (value: string) => drive.test(value) || /^\/(?![\\/])/.test(value);
const control = /[\x00-\x1f\x7f]/;

export function localReferenceKey(path: string) {
  return drive.test(path) ? path[0].toUpperCase() + path.slice(1).replaceAll('\\', '/') : path;
}

export function referenceKey(path: string, origin?: ReferenceContext) {
  const key = localReferenceKey(path);
  // A guarded resource keeps its owner's abort signal, even for a reused directory.
  return origin?.directory_id ? JSON.stringify([key, origin.scope]) : key;
}

export function agentReference(original: string, raw: string, origin?: ReferenceContext): AgentReference | undefined {
  if (!original || control.test(original)) return;
  if (absolute(original)) {
    let target = original;
    // Angle destinations carry literal filesystem spelling. Ordinary Markdown
    // destinations can use URL escapes to represent spaces and punctuation.
    if (!raw.includes('](<') && /%[\da-f]{2}/i.test(original)) {
      try { target = decodeURIComponent(original); } catch { /* Literal percent in the filename. */ }
    }
    if (absolute(target) && !control.test(target)) return { kind: 'local', original: target, target };
    return;
  }
  if (/^(?:https?:\/\/|file:\/\/)/i.test(original)) {
    try {
      const url = new URL(original);
      if (url.protocol !== 'file:') return { kind: 'web', original, target: url.href };
      if (url.host || url.search || url.hash || /%2f|%5c/i.test(url.pathname)) return;
      const path = decodeURIComponent(url.pathname).replace(/^\/(?=[a-z]:\/)/i, '');
      if (absolute(path) && !control.test(path)) return { kind: 'local', original, target: path };
    } catch {
      return;
    }
    return;
  }
  if (!/^(?:[\\/]|[#?~]|[a-z][a-z\d+.-]*:)/i.test(original)) {
    let destination = original;
    if (!raw.includes('](<')) {
      try { destination = decodeURIComponent(original); } catch { /* Literal percent. */ }
    }
    const target = origin && relativeTarget(origin, destination);
    return target ? { kind: 'local', original, target, origin } : { kind: 'relative', original, target: original };
  }
}

export function agentImageKey(href: string, raw: string) {
  const ref = agentReference(href, raw);
  return ref?.kind === 'local' ? localReferenceKey(ref.target) : undefined;
}

// A rejected or reserved generated destination cannot become an ordinary file read.
export function ordinaryImageReference(href: string, raw: string, protectedKeys: ReadonlySet<string>,
  protectedImages?: ReadonlySet<string>, origin?: ReferenceContext) {
  if (protectedImages?.has(raw)) return;
  const ref = agentReference(href, raw, origin);
  if (ref?.kind === 'local' && protectedKeys.has(localReferenceKey(ref.target))) return;
  return ref;
}

export function plainAgentPath(text: string) {
  // Deliberately omit shell arguments, spaces and ambiguous
  // punctuation. Explicit Markdown destinations handle those cases.
  if (!/[\\/]/.test(text) || /(?:--\w|[|;&=<>])/u.test(text)) return;
  for (const match of text.matchAll(/(?:^|\s)((?:[a-z]:[\\/]|\/[\p{L}\p{N}_.-]+\/)(?:[\p{L}\p{N}_.-]+[\\/])*[\p{L}\p{N}_-][\p{L}\p{N}_.-]*\.[a-z\d]{1,10})(?=$|[,.!?]?(?:\s|$))/giu)) {
    const target = match[1];
    const start = match.index + match[0].length - target.length;
    const before = text.slice(0, start).trim();
    const after = text.slice(start + target.length).trim();
    if (before ? !/(?:^|\s)(?:see|file:|path:|saved to|available at|파일:|경로:|참고:)$/iu.test(before)
      : after && !/^[.!?]$/.test(after)) continue;
    // Do not open a prefix of a path containing unquoted spaces.
    if (after && !/^[,.!?](?:\s|$)/.test(after)) continue;
    return { start, end: start + target.length, reference: { kind: 'local' as const, original: target, target } };
  }
}
