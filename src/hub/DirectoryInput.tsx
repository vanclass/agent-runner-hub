import { useId, useLayoutEffect, useRef } from 'react';
import { t, tr } from './i18n';
import { useNativePathPicker } from './useNativePathPicker';

/** A picker edits one directory draft; verification and apply stay with its owner. */
export function DirectoryInput({ label, value, onChange, onPick = onChange, disabled = false, placeholder, scope, isCurrent, children }: {
  children?: React.ReactNode;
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
    {children}
    <div className="directory-input">
      <input id={id} aria-label={label} value={value} disabled={disabled} placeholder={placeholder} autoComplete="off"
        onChange={event => { invalidate(); onChange(event.target.value); }} />
      <button type="button" disabled={disabled || pending} aria-label={t('directory.browseFor', { field: label })}
        aria-busy={pending} onClick={() => void browse()}>{t(pending ? 'directory.picking' : 'directory.browse')}</button>
    </div>
    {error && <p role="alert" className="runner-error">{t('directory.failed', { reason: tr(error) })}</p>}
  </div>;
}

export function DirectRootForm({ value, onChange, onApply, disabled = false, scope, allowClear, currentRoot }: {
  currentRoot?: string;
  value: string; onChange: (value: string) => void; onApply: (value: string) => void;
  disabled?: boolean; scope: unknown; allowClear?: boolean;
}) {
  const applicable = !disabled && (!!value.trim() || allowClear && value === '');
  const direct = currentRoot !== undefined;
  const folder = currentRoot?.split(/[\\/]/).filter(Boolean).at(-1) || currentRoot;
  return <form className={direct ? 'working-directory' : undefined} onSubmit={event => {
    event.preventDefault();
    if (applicable) onApply(value);
  }}>
    <DirectoryInput label={t(direct ? 'directory.working' : 'config.root')} value={value} disabled={disabled}
      placeholder={direct ? t('directory.enterPath') : undefined} scope={scope}
      isCurrent={() => !disabled} onChange={onChange} onPick={onApply}>
      {direct && <div className="current-folder">
        <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none"
          stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
          <path d="M2 19V5a1 1 0 0 1 1-1h6l3 3h9a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1ZM2 10h20" />
        </svg>
        <strong>{folder || t('directory.notSet')}</strong>
        {currentRoot && <span>{currentRoot}</span>}
      </div>}
    </DirectoryInput>
    {!direct && <button type="submit" disabled={!applicable}>{t('quick.apply')}</button>}
  </form>;
}
