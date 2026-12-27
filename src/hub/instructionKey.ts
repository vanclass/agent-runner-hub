import type { KeyboardEvent } from 'react';

export function instructionKey(event: KeyboardEvent<HTMLTextAreaElement>, submit: (run: boolean) => void,
  moveHistory: (action: 'undo' | 'redo') => void) {
  if (event.altKey || event.metaKey || event.shiftKey) return;
  const key = event.key.toLowerCase();
  if (event.ctrlKey && (key === 'z' || key === 'y')) {
    event.preventDefault();
    moveHistory(key === 'z' ? 'undo' : 'redo');
    return;
  }
  if (event.key !== 'Enter') return;
  event.preventDefault();
  if (!event.repeat) submit(event.ctrlKey);
}
