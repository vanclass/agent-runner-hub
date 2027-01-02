import { createContext, useEffect, useMemo, useRef, type RefObject } from 'react';
import type { MessageKey } from './i18n';
import { logKeyAction, logKeyContext } from './runnerLogKeys';

export const shortcutDefinitions = {
  assign: { label: 'shortcuts.assign', chord: 'Enter', scope: 'instruction' },
  entry: { label: 'shortcuts.entry', chord: 'Ctrl+0', scope: 'global' },
  runner: { label: 'shortcuts.runner', chord: 'Ctrl+Digit', scope: 'global' },
  next: { label: 'shortcuts.next', chord: 'Ctrl+Tab', scope: 'both' },
  previous: { label: 'shortcuts.previous', chord: 'Ctrl+Shift+Tab', scope: 'both' },
  duplicate: { label: 'shortcuts.duplicate', chord: 'Ctrl+D', scope: 'selected' },
  menu: { label: 'shortcuts.menu', chord: 'Ctrl+Shift+M', scope: 'selected' },
  bookmark: { label: 'shortcuts.bookmark', chord: 'Ctrl+B', scope: 'both' },
  openUrl: { label: 'shortcuts.openUrl', chord: 'Ctrl+Shift+B', scope: 'both' },
} as const;
type Command = keyof typeof shortcutDefinitions;
export type ShortcutMap = Record<Command, string>;
export const editableShortcuts = (Object.keys(shortcutDefinitions) as Command[]).map(id => ({
  id, ...shortcutDefinitions[id],
}));
export const defaultShortcuts = Object.fromEntries(editableShortcuts.map(({ id, chord }) => [id, chord])) as ShortcutMap;
const lastRunner = 'Ctrl+Shift+End';
const previousTab = 'Ctrl+Shift+PageUp';
const nextTab = 'Ctrl+Shift+PageDown';
const tabNavigation = [lastRunner, previousTab, nextTab];
export const fixedShortcuts = {
  send: 'Enter', newline: 'Shift+Enter', brief: 'Ctrl+Enter',
  nextTab, previousTab, lastRunner, rename: 'F2',
} as const;
const selectToStart = 'Ctrl+Shift+Home';
const reserved = [fixedShortcuts.send, fixedShortcuts.newline, fixedShortcuts.brief,
  'Home', 'Ctrl+Home', 'Ctrl+End', 'Ctrl+PageUp', 'Ctrl+PageDown',
  selectToStart, ...tabNavigation];
const modifiers = ['Ctrl', 'Alt', 'Shift', 'Meta'];
const specialKeys = /^(Enter|Home|End|PageUp|PageDown|ArrowUp|ArrowDown|ArrowLeft|ArrowRight|F([1-9]|1[0-9]|2[0-4]))$/;
const editingCommands = new Map<string, MessageKey>([
  ['Ctrl+A', 'shortcuts.selectAll'], ['Ctrl+C', 'shortcuts.copy'],
  ['Ctrl+V', 'shortcuts.paste'], ['Ctrl+X', 'shortcuts.cut'],
  ['Ctrl+Y', 'shortcuts.redo'], ['Ctrl+Z', 'shortcuts.undo'],
]);
function parts(value: string) {
  const tokens = value.split('+'), key = tokens.pop()!;
  if (tokens.some((token, index) => !modifiers.includes(token) || tokens.indexOf(token) !== index)
    || tokens.join('+') !== modifiers.filter(token => tokens.includes(token)).join('+')) return;
  if (key === 'Tab') {
    if (value !== 'Ctrl+Tab' && value !== 'Ctrl+Shift+Tab') return;
  } else if (!specialKeys.test(key) && !/^[A-Z0-9]$/.test(key) && key !== 'Digit') return;
  if ((key === 'Digit' || /^[A-Z0-9]$/.test(key)) && !tokens.some(token => token !== 'Shift')) return;
  if (editingCommands.has(value)) return;
  return { key, prefix: tokens.join('+') };
}
const editingMovement = /^(Ctrl\+)?(Shift\+)?(Arrow\w+|Home|End|PageUp|PageDown)$/;
const searchKeys = ['F3', 'Shift+F3', 'Ctrl+F'];
export function entryRestriction(chord: string) {
  if (editingMovement.test(chord) || chord === selectToStart) return 'shortcuts.outside';
  if (searchKeys.includes(chord)) return 'shortcuts.searchFirst';
}
function allowed(id: Command, value: unknown, context: 'stored' | 'new'): value is string {
  if (typeof value !== 'string') return false;
  const parsed = parts(value);
  if (!parsed || (id === 'runner') !== (parsed.key === 'Digit')) return false;
  if (id === 'assign' && value === 'Enter' || id === 'entry' && value === selectToStart) return true;
  if (reserved.includes(value)) return false;
  // The original actions keep their historical key range even after a nine-field save.
  if (context === 'stored' && (id === 'assign' || id === 'entry')) return true;
  if (value === 'Ctrl+Shift+Z' || value === 'Ctrl+Shift+V') return false;
  if (id !== 'assign' && (parsed.key === 'F2' || value === 'Ctrl+Shift+F'
    || parsed.key === 'F10' && parsed.prefix.includes('Shift'))) return false;
  if (id !== 'assign' && searchKeys.includes(value)) return false;
  if (id !== 'entry' && editingMovement.test(value)) return false;
  return true;
}

function overlaps(a: string, b: string) {
  const family = (value: string) => value.replace(/\+[1-9]$/, '+Digit');
  return a === b || (a.endsWith('+Digit') || b.endsWith('+Digit')) && family(a) === family(b);
}
export function shortcutConflict(id: Command, draft: ShortcutMap, current: ShortcutMap) {
  const chord = draft[id];
  if (!chord) return;
  const other = editableShortcuts.find(action => action.id !== id && overlaps(chord, draft[action.id]));
  if (other) return other.label;
  if (chord === current[id] || allowed(id, draft[id], 'new')) return;
  const fixed = (Object.keys(fixedShortcuts) as (keyof typeof fixedShortcuts)[])
    .find(key => fixedShortcuts[key] === chord);
  if (fixed) return `shortcuts.${fixed}` as const;
  if (searchKeys.includes(chord) || chord === 'Ctrl+Shift+F') return 'shortcuts.search';
  if (chord.endsWith('F2')) return 'shortcuts.rename';
  if (chord.endsWith('F10')) return 'shortcuts.context';
  if (chord === 'Ctrl+Shift+Z') return 'shortcuts.redo';
  if (chord === 'Ctrl+Shift+V') return 'shortcuts.pastePlain';
  return 'shortcuts.editing';
}

export function restoreShortcuts(value: unknown): ShortcutMap {
  const saved = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const result = {} as ShortcutMap;
  const available = (value: string) => !Object.values(result).some(taken => overlaps(value, taken));
  for (const { id } of editableShortcuts) {
    const chord = saved[id];
    if (allowed(id, chord, 'stored') && available(chord)) result[id] = chord;
  }
  for (const { id, chord } of editableShortcuts) {
    result[id] ??= available(chord) ? chord : '';
  }
  return result;
}
export function projectShortcuts(value: ShortcutMap, current?: ShortcutMap): ShortcutMap | undefined {
  if (!value || Object.keys(value).length !== editableShortcuts.length) return;
  if (editableShortcuts.some(({ id }) => value[id] !== current?.[id] && !allowed(id, value[id], 'new'))) return;
  const effective = restoreShortcuts(value);
  if (editableShortcuts.every(({ id }) => value[id] === effective[id] || value[id] === '' && current?.[id] === '')) {
    return effective;
  }
}

function prefix(event: KeyboardEvent) {
  return [event.ctrlKey && 'Ctrl', event.altKey && 'Alt', event.shiftKey && 'Shift', event.metaKey && 'Meta'].filter(Boolean).join('+');
}
function inputChord(event: KeyboardEvent, ordinal: boolean) {
  if (event.isComposing || event.keyCode === 229
    || ['Process', 'Dead', 'Unidentified'].includes(event.key) || event.getModifierState('AltGraph')) return;
  const key = /^Digit[0-9]$/.test(event.code) ? event.code.slice(-1)
    : event.key.length === 1 ? event.key.toUpperCase() : event.key;
  if (ordinal && !/^[1-9]$/.test(key)) return;
  return [prefix(event), ordinal ? 'Digit' : key].filter(Boolean).join('+');
}
export function captureShortcut(event: KeyboardEvent, ordinal = false): string | undefined {
  const value = inputChord(event, ordinal);
  return value && parts(value) ? value : undefined;
}
export function reservedEditingCommand(event: KeyboardEvent) {
  const chord = inputChord(event, false);
  return chord ? editingCommands.get(chord) : undefined;
}
export function shortcutAction(event: KeyboardEvent, shortcuts: ShortcutMap, selectedId: string | null): Command | undefined {
  const chord = captureShortcut(event);
  if (!chord || event.defaultPrevented || document.querySelector('dialog[open], .application-menu-panel, [role="menu"]')) return;
  const target = event.target;
  const instruction = target instanceof HTMLTextAreaElement && target === document.activeElement
    && !!target.dataset.instruction && !target.disabled;
  for (const { id, scope } of editableShortcuts) {
    if (shortcuts[id] !== (id === 'runner' ? captureShortcut(event, true) : chord)) continue;
    if (scope === 'instruction') return selectedId === null && instruction ? id : undefined;
    if (scope === 'global') {
      if (editingMovement.test(chord) && isEditable(target) && logKeyContext(target) !== 'terminal') return;
      return id;
    }
    if (!selectedId && scope === 'selected') return;
    if (!(target instanceof HTMLElement) || target !== document.activeElement) return;
    if (instruction) return id;
    if (selectedId) {
      if (target.matches('.runner-row.active .nav-row, .termination-failures .nav-row[aria-current="page"]')
          || logKeyContext(target) === 'query') return id;
    } else if (target.matches('button.instruction-paste:enabled')) return id;
  }
}
export function shortcutLabel(value: string) { return value.replace('Digit', '1, 2, 3…'); }

function isEditable(target: EventTarget | null) {
  if (target instanceof HTMLTextAreaElement) return !target.readOnly && !target.disabled;
  if (target instanceof HTMLInputElement)
    return ['text', 'search', 'tel', 'url', 'email', 'password', 'number'].includes(target.type)
      && !target.readOnly && !target.disabled;
  return target instanceof HTMLElement && target.isContentEditable;
}

type TabTarget = { id: string; menu: (invoker: HTMLElement) => void; duplicate?: () => void };
type BookmarkTarget = { bookmark: () => void; openUrl: () => void };
export const ShortcutContext = createContext<{
  shortcuts: ShortcutMap;
  tab: RefObject<TabTarget>;
  url: RefObject<BookmarkTarget>;
} | null>(null);

type ShortcutActions = { assign: () => void; select: (id: string | null) => void; selectedId: string | null;
  logSearch: import('./retainedSearch').RetainedSearch };
export function useHubShortcuts(shortcuts: ShortcutMap, runnerIds: readonly string[], canAssign: boolean, actions: ShortcutActions) {
  const tab = useRef<TabTarget>(null);
  const url = useRef<BookmarkTarget>(null);
  const current = useRef({ shortcuts, runnerIds, canAssign, actions });
  current.current = { shortcuts, runnerIds, canAssign, actions };
  useEffect(() => {
    const held = new Set<string>();
    let composing = false;
    let imeChord = false;
    const stop = (event: KeyboardEvent) => { event.preventDefault(); event.stopImmediatePropagation(); };
    const key = (event: KeyboardEvent) => {
      // WebView2 can end composition between Control and the command key.
      // Keep that chord with the IME until the modifiers are released.
      if (!event.ctrlKey && !event.altKey && !event.metaKey) imeChord = false;
      else if (event.type === 'keydown' && (composing || event.isComposing || event.keyCode === 229)) {
        imeChord = true;
      }
      const identity = event.code || event.key;
      if (held.has(identity)) {
        stop(event);
        if (event.type === 'keyup') held.delete(identity);
        return;
      }
      if (event.type !== 'keydown' || composing || event.isComposing
        || document.querySelector('dialog[open], .application-menu-panel, [role="menu"]')) return;
      const state = current.current, chord = captureShortcut(event);
      if (!chord) return;
      if (imeChord) {
        if (shortcutAction(event, state.shortcuts, state.actions.selectedId)) {
          stop(event);
          held.add(identity);
        }
        return;
      }
      const navigation = tabNavigation.includes(chord);
      if ((navigation || chord === selectToStart) && isEditable(event.target)) return;
      if (navigation) {
        stop(event); held.add(identity);
        if (event.repeat) return;
        const order = [null, ...state.runnerIds], index = Math.max(0, order.indexOf(state.actions.selectedId));
        const next = chord === lastRunner ? order.length - 1
          : Math.max(0, Math.min(order.length - 1, index + (chord === previousTab ? -1 : 1)));
        state.actions.select(order[next]); return;
      }
      const logContext = logKeyContext(event.target);
      const logAction = logContext && logKeyAction(event, logContext);
      const search = state.actions.logSearch;
      if (logContext && search.snapshot().open && logAction &&
        ['openSearch', 'previousMatch', 'nextMatch', 'escape'].includes(logAction)) {
        stop(event); held.add(identity);
        if (logAction === 'openSearch') search.page();
        else if (logAction === 'escape') search.close();
        else search.navigate(logAction === 'previousMatch');
        return;
      }
      if (logAction === 'latest' && event.key === 'Enter') return;
      if (logAction && !['top', 'latest', 'lineUp', 'lineDown', 'pageUp', 'pageDown'].includes(logAction)) return;
      const action = shortcutAction(event, state.shortcuts, state.actions.selectedId);
      if (chord === 'Ctrl+Shift+F' && state.actions.selectedId && (!action || action === 'assign')) {
        stop(event); held.add(identity);
        if (!event.repeat) search.open();
        return;
      }
      if (!action) return;
      const selected = state.actions.selectedId;
      const row = tab.current?.id === selected ? tab.current : null;
      const bookmark = url.current;
      if (action === 'duplicate' && !row?.duplicate || action === 'menu' && !row ||
          (action === 'bookmark' || action === 'openUrl') && !bookmark) return;
      if (action === 'assign' && state.shortcuts.assign === 'Enter') return;
      const target = action === 'runner' ? state.runnerIds[Number(chord.slice(-1)) - 1] : undefined;
      if (action === 'assign' && !state.canAssign || action === 'runner' && !target) return;
      stop(event); held.add(identity);
      if (event.repeat) return;
      if (action === 'assign') state.actions.assign();
      else if (action === 'entry' || action === 'runner') state.actions.select(action === 'entry' ? null : target!);
      else if (action === 'duplicate') row?.duplicate?.();
      else if (action === 'menu') row?.menu(event.target as HTMLElement);
      else if (action === 'bookmark' || action === 'openUrl') bookmark?.[action]();
      else {
        const ids = state.runnerIds, index = selected ? ids.indexOf(selected) : -1;
        if (!ids.length || selected && index < 0) return;
        const next = action === 'next' ? index + 1 : index < 0 ? ids.length - 1 : index - 1;
        const destination = ids[(next + ids.length) % ids.length];
        if (destination !== selected) state.actions.select(destination);
      }
    };
    const start = () => { composing = true; };
    const end = () => { composing = false; };
    const blur = () => { held.clear(); composing = false; imeChord = false; };
    window.addEventListener('keydown', key, true);
    window.addEventListener('keyup', key, true);
    window.addEventListener('keypress', key, true);
    window.addEventListener('compositionstart', start, true);
    window.addEventListener('compositionend', end, true);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('keyup', key, true);
      window.removeEventListener('keypress', key, true);
      window.removeEventListener('compositionstart', start, true);
      window.removeEventListener('compositionend', end, true);
      window.removeEventListener('blur', blur);
    };
  }, []);
  return useMemo(() => ({ shortcuts, tab, url }), [shortcuts]);
}
