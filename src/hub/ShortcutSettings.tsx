import { useState } from 'react';
import { HubDialog } from './HubDialog';
import { captureShortcut, defaultShortcuts, entryRestriction, fixedShortcuts, projectShortcuts,
  reservedEditingCommand, shortcutConflict, shortcutDefinitions, type ShortcutMap } from './shortcuts';
import { useHubTranslation, type HubText } from './i18n';

const groups = [
  ['instruction', ['send', 'newline', 'brief', 'assign']],
  ['navigation', ['entry', 'runner', 'next', 'previous', 'nextTab', 'previousTab', 'lastRunner']],
  ['management', ['duplicate', 'menu', 'rename']],
  ['bookmarks', ['bookmark', 'openUrl']],
] as const;
type Row = keyof ShortcutMap | keyof typeof fixedShortcuts;
const editable = (id: Row): id is keyof ShortcutMap => id in shortcutDefinitions;

const icons = {
  keyboard: 'M4 5h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V7q0-2 2-2ZM6 9h.1M10 9h.1M14 9h.1M18 9h.1M6 12h.1M10 12h.1M14 12h.1M18 12h.1M8 15h8',
  instruction: 'M4 5h16v12H9l-5 4V5ZM8 9h8M8 13h5',
  navigation: 'M3 8h17l-4-4M21 16H4l4 4',
  management: 'M3 6h7l2 3h9v11H3ZM15 5h6',
  bookmarks: 'M6 4q0-1 1-1h10q1 0 1 1v17l-6-4-6 4Z',
  pencil: 'm4 16 12-12q1-1 2 0l2 2q1 1 0 2L8 20l-5 1ZM14 6l4 4',
  reset: 'M4 10a8 8 0 1 1 2 8M4 4v6h6',
};

function Icon({ name }: { name: keyof typeof icons }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={icons[name]} /></svg>;
}

function Keycaps({ chord }: { chord: string }) {
  return <span className="shortcut-keys">{chord.split('+').map((key, index) =>
    <span key={key}>{index > 0 && <span>+</span>}<kbd>{key === 'Digit' ? '1–9' : key}</kbd></span>)}</span>;
}

export function ShortcutSettings({ value, onSave, onClose }: {
  value: ShortcutMap; onSave: (value: ShortcutMap) => HubText; onClose: () => void;
}) {
  const { t, tr } = useHubTranslation();
  const [draft, setDraft] = useState(value);
  const [capturing, setCapturing] = useState<keyof ShortcutMap>();
  const [issue, setIssue] = useState<HubText>('');
  const valid = projectShortcuts(draft, value);
  const bindings = valid ?? draft;

  function row(id: Row) {
    const action = editable(id) ? id : undefined;
    const label = t(`shortcuts.${id}`);
    const chord = editable(id) ? bindings[id] : fixedShortcuts[id];
    const waiting = capturing === id;
    const held = !chord || id === 'rename' && bindings.entry === fixedShortcuts.rename;
    const conflict = action && !valid
      ? shortcutConflict(action, draft, value) : undefined;
    const owner = held && (action
      ? shortcutConflict(action, { ...bindings, [action]: defaultShortcuts[action] }, value)
      : shortcutDefinitions.entry.label);
    const restriction = id === 'entry' && entryRestriction(chord);
    const help = id === 'brief' ? t('shortcuts.issueOnly')
      : id === 'assign' ? t('shortcuts.entryOnly')
      : id === 'next' || id === 'previous' ? t('shortcuts.wrap')
      : id === 'nextTab' || id === 'previousTab' ? t('shortcuts.bounded')
      : id === 'lastRunner' ? t('shortcuts.outside')
      : restriction ? t(restriction)
      : action && shortcutDefinitions[action].scope === 'selected' ? t('shortcuts.selected') : '';
    const error = waiting ? tr(issue) : conflict ? t('shortcuts.overlap', { action: t(conflict) }) : '';
    const keys = held ? <span className="shortcut-held">{t('shortcuts.held')}</span> : <Keycaps chord={chord} />;
    return <div className="shortcut-row" key={id} data-action={id}>
      <span className="shortcut-name">{label}{help && <small>{help}</small>}</span>
      {action ? <button type="button" aria-label={label} aria-pressed={waiting}
        aria-describedby={`binding-${id}`} onClick={() => { setCapturing(action); setIssue(''); }}>
        {waiting ? t('shortcuts.capture') : keys}<Icon name="pencil" />
      </button> : keys}
      <span id={`binding-${id}`} hidden>
        {help} {waiting ? t('shortcuts.capture') : held ? t('shortcuts.held') : chord.replace('Digit', '1–9')}
      </span>
      {owner && <small className="shortcut-reason">
        {action ? defaultShortcuts[action].replace('Digit', '1–9') : fixedShortcuts.rename}
        {' · '}{t('shortcuts.inUse', { action: t(owner) })}
      </small>}
      {error && <small role="alert" ref={node => {
        if (node?.parentElement?.matches(':focus-within')) node.parentElement.scrollIntoView({ block: 'nearest' });
      }}>{error}</small>}
    </div>;
  }

  function stopCapture() {
    setCapturing(undefined);
    setIssue('');
  }

  return <HubDialog className="shortcut-settings" title={t('shortcuts.title')} headingVisual={<Icon name="keyboard" />}
    initialFocus={dialog => dialog.querySelector('h1')?.focus()} dismissOnBackdrop={!capturing} onClose={onClose}
    onKeyDown={event => {
      if (!capturing && event.key === 'Tab' && event.ctrlKey) {
        event.preventDefault();
        const controls = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled')];
        const index = controls.indexOf(document.activeElement as HTMLButtonElement);
        const step = event.shiftKey ? -1 : 1;
        controls[((index < 0 && event.shiftKey ? 0 : index) + step + controls.length) % controls.length].focus();
        return;
      }
      if (!capturing || (event.key === 'Tab' && !event.ctrlKey)) return;
      if ((event.key === 'Enter' || event.key === ' ') && !event.ctrlKey && !event.altKey
        && !event.shiftKey && !event.metaKey && event.target instanceof HTMLButtonElement
        && event.target.getAttribute('aria-pressed') !== 'true') return;
      if (event.key === 'Escape') {
        event.preventDefault();
        stopCapture();
        return;
      }
      if (['Control', 'Shift', 'Meta', 'Alt'].includes(event.key)) return;
      event.preventDefault(); event.stopPropagation();
      if (event.repeat || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
      const chord = captureShortcut(event.nativeEvent, capturing === 'runner');
      if (!chord) {
        const command = reservedEditingCommand(event.nativeEvent);
        setIssue(command ? t('shortcuts.reserved', { action: t(command) }) : t('shortcuts.invalid'));
        return;
      }
      setDraft(current => ({ ...current, [capturing]: chord }));
      stopCapture();
    }}>
    <div className="shortcut-list">
      {groups.map(([group, rows]) => <section key={group}>
        <h2><Icon name={group} />{t(`shortcuts.${group}`)}</h2>
        {rows.map(row)}
      </section>)}
    </div>
    {!capturing && issue && <p role="alert">{tr(issue)}</p>}
    <div className="composer-actions">
      <button type="button" onClick={() => { setDraft(defaultShortcuts); stopCapture(); }}>
        <Icon name="reset" />{t('shortcuts.reset')}</button>
      <button type="button" onClick={onClose}>{t('menu.cancel')}</button>
      <button type="button" data-hub-primary disabled={!valid || !!capturing} onClick={() => {
        const failure = onSave(valid!);
        if (failure) setIssue(failure); else onClose();
      }}>{t('shortcuts.save')}</button>
    </div>
  </HubDialog>;
}
