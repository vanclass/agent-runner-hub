import { useState } from 'react';
import { HubDialog } from './HubDialog';
import { captureShortcut, defaultShortcuts, projectShortcuts, shortcutLabel, type ShortcutMap } from './shortcuts';
import { useHubTranslation, type HubText } from './i18n';

export function ShortcutSettings({ value, onSave, onClose }: {
  value: ShortcutMap; onSave: (value: ShortcutMap) => HubText; onClose: () => void;
}) {
  const { t, tr } = useHubTranslation();
  const [draft, setDraft] = useState(value);
  const [capturing, setCapturing] = useState<keyof ShortcutMap>();
  const [issue, setIssue] = useState<HubText>('');
  const valid = projectShortcuts(draft);
  const labels = { assign: t('shortcuts.assign'), entry: t('shortcuts.entry'), runner: t('shortcuts.runner') };
  return <HubDialog className="shortcut-settings" title={t('shortcuts.title')} description={t('shortcuts.help')}
    showCloseButton={false} dismissOnBackdrop={!capturing} onClose={() => {
      if (capturing) setCapturing(undefined); else onClose();
    }} onKeyDown={event => {
      if (!capturing || event.key === 'Escape' || event.key === 'Tab') return;
      event.preventDefault(); event.stopPropagation();
      if (event.repeat) return;
      const chord = captureShortcut(event.nativeEvent, capturing === 'runner');
      if (!chord) { setIssue(t('shortcuts.invalid')); return; }
      setDraft(current => ({ ...current, [capturing]: chord }));
      setCapturing(undefined); setIssue('');
    }}>
    {(['assign', 'entry', 'runner'] as const).map(action => <div className="shortcut-row" key={action}>
      <span>{labels[action]}</span>
      <button type="button" aria-label={labels[action]} aria-pressed={capturing === action}
        onClick={() => { setCapturing(action); setIssue(''); }}>
        {capturing === action ? t('shortcuts.capture') : shortcutLabel(draft[action])}
      </button>
    </div>)}
    {!valid && <p role="alert">{t('shortcuts.conflict')}</p>}
    {issue && <p role="alert">{tr(issue)}</p>}
    <div className="composer-actions">
      <button type="button" onClick={() => { setDraft({ ...defaultShortcuts }); setCapturing(undefined); setIssue(''); }}>
        {t('shortcuts.reset')}</button>
      <button type="button" onClick={onClose}>{t('menu.cancel')}</button>
      <button type="button" data-hub-primary disabled={!valid || !!capturing} onClick={() => {
        const failure = onSave(valid!);
        if (failure) setIssue(failure); else onClose();
      }}>{t('shortcuts.save')}</button>
    </div>
  </HubDialog>;
}
