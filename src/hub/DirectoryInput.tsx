import { useId, useLayoutEffect, useRef } from 'react';
import { t, tr } from './i18n';
import { useNativePathPicker } from './useNativePathPicker';

/** A picker edits one directory draft; verification and apply stay with its owner. */
export function DirectoryInput({ label, value, onChange, onPick = onChange, disabled = false, placeholder, scope, isCurrent }: {
  label: string; value: string; onChange: (value: string) => void; disabled?: boolean;
  onPick?: (value: string) => void;
  placeholder?: string; scope?: unknown; isCurrent: () => boolean;
}) {
  const id = useId();
  const latest = useRef({ value, scope, disabled, isCurrent });
  latest.current = { value, scope, disabled, isCurrent };
  const { pick, pending, error, invalidate } = useNativePathPicker(scope);
  useLayoutEffect(() => invalidate(), [value, disabled]);
  async function browse() {
    const initial = latest.current;
    const result = await pick({ kind: 'directory' }, () => latest.current.isCurrent() &&
      latest.current.value === initial.value && latest.current.scope === initial.scope && !latest.current.disabled);
    if (result?.path != null) onPick(result.path);
  }
  return <div className="directory-field setting">
    <label htmlFor={id}>{label}</label>
    <div className="directory-input">
      <input id={id} aria-label={label} value={value} disabled={disabled} placeholder={placeholder} autoComplete="off"
        onChange={event => { invalidate(); onChange(event.target.value); }} />
      <button type="button" disabled={disabled || pending} aria-label={t('directory.browseFor', { field: label })}
        aria-busy={pending} onClick={() => void browse()}>{t(pending ? 'directory.picking' : 'directory.browse')}</button>
    </div>
    {error && <p role="alert" className="runner-error">{t('directory.failed', { reason: tr(error) })}</p>}
  </div>;
}

export function DirectRootForm({ value, onChange, onApply, disabled = false, scope, allowClear }: {
  value: string; onChange: (value: string) => void; onApply: (value: string) => void;
  disabled?: boolean; scope: unknown; allowClear?: boolean;
}) {
  const applicable = !disabled && (!!value.trim() || allowClear && value === '');
  return <form onSubmit={event => {
    event.preventDefault();
    if (applicable) onApply(value);
  }}>
    <DirectoryInput label={t('config.root')} value={value} disabled={disabled} scope={scope}
      isCurrent={() => !disabled} onChange={onChange} onPick={onApply} />
    <button type="submit" disabled={!applicable}>{t('quick.apply')}</button>
  </form>;
}
