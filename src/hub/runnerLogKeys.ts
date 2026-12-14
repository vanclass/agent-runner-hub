type LogKeyContext = 'terminal' | 'search' | 'query';

export function logKeyContext(target: EventTarget | null): LogKeyContext | undefined {
  if (!(target instanceof Element)) return;
  if (target.closest('[data-runner-log-search]')) return target instanceof HTMLInputElement ? 'query' : 'search';
  if (target.closest('.terminal-host .xterm, .mixed-output')) return 'terminal';
}

export function logKeyAction(event: KeyboardEvent, context: LogKeyContext) {
  if (event.isComposing || event.keyCode === 229 || event.altKey || event.metaKey
    || event.getModifierState('AltGraph')) return;
  const { key, ctrlKey, shiftKey } = event;
  if (ctrlKey && !shiftKey && key.toLowerCase() === 'f') return 'openSearch';
  if (!ctrlKey && key === 'F3') return shiftKey ? 'previousMatch' : 'nextMatch';
  if (!ctrlKey && !shiftKey && key === 'Escape') return 'escape';
  if (context === 'query' && !ctrlKey && key === 'Enter') return shiftKey ? 'previousMatch' : 'nextMatch';
  // Keep normal search field editing ahead of configurable tab shortcuts.
  if (context === 'query' && ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(key))
    return 'editQuery';
  if (context !== 'terminal' || shiftKey) return;
  if (key === 'Home') return 'top';
  if (key === 'End' || (!ctrlKey && key === 'Enter')) return 'latest';
  if (key === 'ArrowUp') return 'lineUp';
  if (key === 'ArrowDown') return 'lineDown';
  if (key === 'PageUp') return 'pageUp';
  if (key === 'PageDown') return 'pageDown';
  if (ctrlKey && key.toLowerCase() === 'a') return 'selectAll';
  if (ctrlKey && key.toLowerCase() === 'c') return 'copy';
}
