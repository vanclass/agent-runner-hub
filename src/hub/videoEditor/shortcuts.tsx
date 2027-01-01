import type { KeyboardEvent } from 'react';
import { useHubTranslation } from '../i18n';
import type { useEditedPlayer } from './player';
import { duration } from './timeline';
import type { MediaRange } from './mediaService';

const mac = () => /Mac/.test(navigator.platform);

export const selectionKeys = 'Ctrl+Shift+S';
export type EditKey = (event: KeyboardEvent, command: ReturnType<typeof editorCommand>) => void;

export function nativeInput(event: KeyboardEvent) {
  return (event.target as HTMLElement).closest(
    'textarea, [contenteditable], input:not([type="range"]), [role="textbox"]');
}

export function editorCommand(event: KeyboardEvent) {
  if (event.altKey || event.metaKey || !event.ctrlKey) return;
  const key = event.key.toLowerCase();
  if (key === 's') return event.shiftKey ? 'selection' : 'save';
  if (key === 'z') return event.shiftKey ? 'redo' : 'undo';
  if (event.shiftKey) return;
  if (key === 'y') return 'redo';
  if (key === 'o') return 'open';
  if (key === 'm') return 'merge';
}

export function ShortcutList({ open, toggle }: { open: boolean; toggle: () => void }) {
  const { t } = useHubTranslation();
  const shortcuts = [
    ['Ctrl+O', t('videoEditor.open')], ['S', t('videoEditor.shortcutSplit')],
    ['Ctrl+M', t('videoEditor.shortcutMerge')], ['Delete', t('videoEditor.shortcutDelete')],
    ['Ctrl+Z', t('videoEditor.undo')], ['Ctrl+Y / Ctrl+Shift+Z', t('videoEditor.redo')],
    ['Ctrl+S', t('videoEditor.save')], [selectionKeys, t('videoEditor.shortcutExport')],
    ['I', t('videoEditor.markIn')], ['O', t('videoEditor.markOut')], ['Esc', t('videoEditor.clearRange')],
    ['K / Space', t('videoEditor.shortcutPlay')], ['← / →', t('videoEditor.shortcutSeek5')],
    ['J / L', t('videoEditor.shortcutSeek10')], ['0–9', t('videoEditor.shortcutPercent')],
    ['Home / End', t('videoEditor.shortcutEnds')],
    ['+ / −', t('videoEditor.zoom')],
    ['Shift+0', t('videoEditor.fit')],
    [mac() ? '⌥ + ← / →' : 'Ctrl + ← / →', t('videoEditor.shortcutBoundary')],
    [', / .', t('videoEditor.shortcutFrame')], ['< / >', t('videoEditor.shortcutSpeed')],
    ['↑ / ↓', t('videoEditor.shortcutVolume')], ['M', t('videoEditor.shortcutMute')],
    ['Ctrl+C', t('videoEditor.copyFrame')],
    ['F / Enter / Esc', t('videoEditor.shortcutFullscreen')],
  ] as const;
  return <div className="video-editor-shortcuts">
    <button type="button" aria-expanded={open} aria-controls="video-editor-shortcut-list"
      aria-label={t('videoEditor.shortcuts')} title={t('videoEditor.shortcuts')}
      onClick={toggle}>
      <svg aria-hidden="true" width="18" height="16" viewBox="0 0 20 16" fill="none" stroke="currentColor" strokeWidth="1.5">
        <rect x="1" y="2" width="18" height="12" rx="2" />
        <path d="M4 5h1m2 0h1m2 0h1m2 0h1m2 0h1M4 8h1m2 0h1m2 0h1m2 0h1m2 0h1M6 11h8" />
      </svg>
    </button>
    {open && <section tabIndex={0} className="video-editor-shortcut-list" id="video-editor-shortcut-list"
      aria-label={t('videoEditor.shortcuts')}>
      <strong>{t('videoEditor.keyboard')}</strong>
      <dl>{shortcuts.map(([keys, label]) => <div key={keys}>
        <dt><kbd>{keys}</kbd></dt><dd>{label}</dd>
      </div>)}</dl>
      <strong>{t('videoEditor.mouse')}</strong>
      <ul>
        <li>{t('videoEditor.clickHelp')}</li>
        <li>{t('videoEditor.selectHelp')}</li>
        <li>{t('videoEditor.dragHelp')}</li>
        <li>{t('videoEditor.zoomHelp')}</li>
        <li>{t('videoEditor.splitHelp')}</li>
        <li>{t('videoEditor.rangeHelp')}</li>
        <li>{t('videoEditor.dropHelp')}</li>
      </ul>
    </section>}
  </div>;
}

export function playbackShortcut(event: KeyboardEvent, player: ReturnType<typeof useEditedPlayer>,
  segments: readonly MediaRange[], reveal: (time: number) => void) {
  function seek(time: number) {
    reveal(time);
    player.seek(time);
  }
  const target = event.target as HTMLElement;
  const key = event.key.toLowerCase();
  const arrow = key === 'arrowleft' || key === 'arrowright';
  const boundary = arrow && (mac() ? event.altKey && !event.ctrlKey : event.ctrlKey && !event.altKey);
  if (event.metaKey || (!boundary && (event.ctrlKey || event.altKey))) return;
  if (target.closest('button, summary') && key === ' '
    || target.matches('input[type="range"]') && !boundary && /^(arrow|home|end|page)/.test(key)) return;

  const { playhead, total } = player;
  const direction = key === 'arrowleft' ? -1 : 1;
  if (boundary && !event.shiftKey) {
    let elapsed = 0;
    const edges = [0, ...segments.map(segment => elapsed += duration(segment))];
    const point = direction < 0 ? edges.reverse().find(edge => edge < playhead - .000001)
      : edges.find(edge => edge > playhead + .000001);
    if (point !== undefined) seek(point);
  } else if (key === '<' || key === '>' || event.shiftKey && (key === ',' || key === '.')) {
    player.adjustSpeed(player.speed + (key === '<' || key === ',' ? -.25 : .25));
  } else if (event.shiftKey) return;
  else if (key === 'k' || key === ' ') { if (!event.repeat) void player.toggle(); }
  else if (arrow) seek(playhead + direction * 5);
  else if (key === 'j' || key === 'l') seek(playhead + (key === 'j' ? -10 : 10));
  else if (/^[0-9]$/.test(key)) seek(total * Number(key) / 10);
  else if (key === 'home' || key === 'end') seek(key === 'home' ? 0 : total);
  else if (key === ',' || key === '.') player.frame(key === ',' ? -1 : 1);
  else if (key === 'arrowup' || key === 'arrowdown') player.adjustVolume(player.volume + (key === 'arrowup' ? .05 : -.05));
  else if (key === 'm') { if (!event.repeat) player.toggleMute(); }
  else return;
  event.preventDefault();
  event.stopPropagation();
}
