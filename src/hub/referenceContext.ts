let nextScope = 0;

export type ReferenceContext = {
  scope: number;
  kind: 'direct' | 'execution' | 'published';
  base: string;
  directory_id?: string[];
  lifetime: AbortController;
};

export function sameContext(a?: ReferenceContext, b?: ReferenceContext) {
  return a === b || !!a && !!b && a.kind === b.kind && a.base === b.base &&
    a.directory_id?.join(':') === b.directory_id?.join(':');
}

// Sequence numbers are local to the read, never keys for stored messages.
export function referenceContexts(groups: unknown) {
  if (!Array.isArray(groups)) return;
  const result = new Map<number, ReferenceContext | undefined>();
  for (const group of groups) {
    if (!Array.isArray(group?.sequences)) continue;
    const { kind, base, directory_id } = group;
    const valid = typeof base === 'string' && /^(?:[a-z]:[\\/]|\/(?!\/))/i.test(base) &&
      !/[\x00-\x1f\x7f]/.test(base) && (kind === 'direct' ? directory_id == null :
        (kind === 'execution' || kind === 'published') && Array.isArray(directory_id) &&
        directory_id.length === 3 && directory_id.every(part => typeof part === 'string' && /^\d+$/.test(part)));
    for (const sequence of group.sequences) {
      if (!Number.isSafeInteger(sequence)) continue;
      const context = valid ? { kind, base, directory_id, scope: ++nextScope, lifetime: new AbortController() } : undefined;
      result.set(sequence, result.has(sequence) && !sameContext(result.get(sequence), context) ? undefined : context);
    }
  }
  return result;
}

export function directoryGuard(origin?: ReferenceContext) {
  if (!origin?.directory_id) return;
  if (origin.lifetime.signal.aborted) throw 'referenceBase';
  return { base: origin.base, directory_id: origin.directory_id };
}

export function referenceFailure(origin: ReferenceContext | undefined, reason: unknown) {
  if (reason === 'referenceBase') origin?.lifetime.abort(reason);
}

export function relativeTarget(origin: ReferenceContext, destination: string) {
  const windows = /^[a-z]:/i.test(origin.base);
  const separator = windows ? '\\' : '/';
  const split = windows ? /[\\/]/ : /\//;
  if (!destination || /^(?:[\\/]|[a-z][a-z\d+.-]*:)/i.test(destination) || /[\x00-\x1f\x7f]/.test(destination)) return;
  const parts = destination.split(split);
  if (origin.kind === 'published' && parts.includes('..')) return;
  const root = windows ? origin.base.slice(0, 2) : '';
  const path: string[] = [];
  for (const part of [...origin.base.slice(root.length).split(split), ...parts]) {
    if (part === '..') path.pop();
    else if (part && part !== '.') path.push(part);
  }
  return root + separator + path.join(separator);
}
