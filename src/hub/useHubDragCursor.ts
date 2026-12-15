import { useLayoutEffect, useRef } from 'react';

// Keep Hub-wide cursor overrides independent of descendant mutations.
// PTY row replacement would otherwise invalidate .hub:has(...) *.
export function useHubDragCursor<T extends HTMLElement>(attribute: string, cursor?: string) {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const root = ref.current?.closest('.hub');
    if (!root || !cursor) return;
    root.setAttribute(attribute, cursor);
    return () => root.removeAttribute(attribute);
  }, [attribute, cursor]);
  return ref;
}
