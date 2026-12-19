import type { KeyboardEvent } from 'react';
import { useHubTranslation } from '../i18n';
import type { useEditedPlayer } from './player';
import { duration } from './timeline';
import type { MediaRange } from './mediaService';

const mac = () => /Mac/.test(navigator.platform);

export const historyKeys = { undo: 'Ctrl+Z', redo: 'Ctrl+Y / Ctrl+Shift+Z' };
export type HistoryCommand = (event: KeyboardEvent) => void;

export function historyShortcut(event: KeyboardEvent) {
  if (!event.ctrlKey || event.altKey || event.metaKey || event.defaultPrevented
    || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229
    || (event.target as HTMLElement).closest('select, textarea, [contenteditable], input:not([type="range"]), [role="textbox"]')) return;
  const key = event.key.toLowerCase();
  if (key === 'z') return event.shiftKey ? 'redo' : 'undo';
  if (key === 'y' && !event.shiftKey) return 'redo';
}

export function ShortcutList({ open, toggle }: { open: boolean; toggle: () => void }) {
  const { t } = useHubTranslation();
  const shortcuts = [
    [historyKeys.undo, t('videoEditor.undo')], [historyKeys.redo, t('videoEditor.redo')],
    ['I', t('videoEditor.markIn')], ['O', t('videoEditor.markOut')], ['Esc', t('videoEditor.clearRange')],
    ['K / Space', t('videoEditor.shortcutPlay')], ['← / →', t('videoEditor.shortcutSeek5')],
    ['J / L', t('videoEditor.shortcutSeek10')], ['0–9', t('videoEditor.shortcutPercent')],
    ['Home / End', t('videoEditor.shortcutEnds')],
    [mac() ? '⌥ + ← / →' : 'Ctrl + ← / →', t('videoEditor.shortcutBoundary')],
    [', / .', t('videoEditor.shortcutFrame')], ['< / >', t('videoEditor.shortcutSpeed')],
    ['↑ / ↓', t('videoEditor.shortcutVolume')], ['M', t('videoEditor.shortcutMute')],
    ['F / Esc', t('videoEditor.shortcutFullscreen')], ['Delete', t('videoEditor.shortcutDelete')],
  ] as const;
  return <div className="video-editor-shortcuts">
    <button type="button" aria-expanded={open} aria-controls="video-editor-shortcut-list"
      aria-label={t('videoEditor.shortcuts')} title={t('videoEditor.shortcuts')}
      onClick={toggle}>⌨</button>
    {open && <section className="video-editor-shortcut-list" id="video-editor-shortcut-list"
      aria-label={t('videoEditor.shortcuts')}>
      <dl>{shortcuts.map(([keys, label]) => <div key={keys}>
        <dt><kbd>{keys}</kbd></dt><dd>{label}</dd>
      </div>)}</dl>
    </section>}
  </div>;
}

export function editorShortcut(event: KeyboardEvent, player: ReturnType<typeof useEditedPlayer>,
  segments: readonly MediaRange[], remove: () => void, mark: (edge: 'start' | 'end') => void) {
  if (event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
  const target = event.target as HTMLElement;
  const key = event.key.toLowerCase();
  const arrow = key === 'arrowleft' || key === 'arrowright';
  const boundary = arrow && (mac() ? event.altKey && !event.ctrlKey : event.ctrlKey && !event.altKey);
  if (event.metaKey || (!boundary && (event.ctrlKey || event.altKey))) return;
  if (target.closest('select, textarea, [contenteditable], input:not([type="range"])')
    || target.closest('button, summary') && key === ' '
    || target.matches('input[type="range"]') && !boundary && /^(arrow|home|end|page)/.test(key)) return;

  const { playhead, total } = player;
  const direction = key === 'arrowleft' ? -1 : 1;
  if (boundary && !event.shiftKey) {
    let elapsed = 0;
    const edges = [0, ...segments.map(segment => elapsed += duration(segment))];
    const point = direction < 0 ? edges.reverse().find(edge => edge < playhead - .000001)
      : edges.find(edge => edge > playhead + .000001);
    if (point !== undefined) player.seek(point);
  } else if (key === '<' || key === '>' || event.shiftKey && (key === ',' || key === '.')) {
    player.adjustSpeed(player.speed + (key === '<' || key === ',' ? -.25 : .25));
  } else if (event.shiftKey) return;
  else if (key === 'k' || key === ' ') { if (!event.repeat) void player.toggle(); }
  else if (arrow) player.seek(playhead + direction * 5);
  else if (key === 'j' || key === 'l') player.seek(playhead + (key === 'j' ? -10 : 10));
  else if (/^[0-9]$/.test(key)) player.seek(total * Number(key) / 10);
  else if (key === 'home' || key === 'end') player.seek(key === 'home' ? 0 : total);
  else if (key === ',' || key === '.') player.frame(key === ',' ? -1 : 1);
  else if (key === 'arrowup' || key === 'arrowdown') player.adjustVolume(player.volume + (key === 'arrowup' ? .05 : -.05));
  else if (key === 'm') { if (!event.repeat) player.toggleMute(); }
  else if (key === 'i' || key === 'o') { if (!event.repeat) mark(key === 'i' ? 'start' : 'end'); }
  else if (key === 'delete') { if (!event.repeat) remove(); }
  else return;
  event.preventDefault();
  event.stopPropagation();
}
