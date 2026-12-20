import { useLayoutEffect, useRef, useState } from 'react';
import { validRetentionDays } from './HubLog';
import { useHubTranslation } from './i18n';

export function RetentionPopover({ value, onApply, onCancel }: {
  value: number; onApply: (value: number) => void; onCancel: () => void;
}) {
  const { t } = useHubTranslation();
  return <NumericPreferencePopover value={value} onApply={onApply} onCancel={onCancel}
    id="retention-days" label={t('hubLog.retention')} invalidMessage={t('menu.invalidRetention')}
    max={0xffffffff} valid={validRetentionDays} />;
}

type NumericPreference = {
  id: string; label: string; invalidMessage: string; onCancel: () => void;
  value: number; onApply: (value: number) => void; max: number; valid: (value: number) => boolean;
};

export function NumericPreferencePopover(props: NumericPreference) {
  const { value, onCancel, id, label, invalidMessage } = props;
  const { t } = useHubTranslation();
  const input = useRef<HTMLInputElement>(null);
  const [invalid, setInvalid] = useState(false);
  useLayoutEffect(() => {
    input.current?.select();
    input.current?.focus();
  }, []);
  return <form className="application-menu-panel retention-popover" id="application-menu-panel"
    role="dialog" aria-labelledby={id + '-label'} noValidate
    onKeyDown={event => {
      if (event.key !== 'Tab') return;
      const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled');
      const first = input.current;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault(); buttons[buttons.length - 1]?.focus();
      } else if (!event.shiftKey && document.activeElement === buttons[buttons.length - 1]) {
        event.preventDefault(); first?.focus();
      }
      event.stopPropagation();
    }}
    onSubmit={event => {
      event.preventDefault();
      const number = input.current!.valueAsNumber;
      if (props.valid(number)) return props.onApply(number);
      setInvalid(true);
      input.current?.focus();
    }}>
    <label id={id + '-label'} htmlFor={id}>{label}</label>
    <input id={id} ref={input} type="number" min={1} max={props.max} step={1}
      defaultValue={value} onChange={() => setInvalid(false)} aria-invalid={invalid}
      aria-describedby={invalid ? id + '-error' : undefined} required />
    {invalid && <p id={id + '-error'} className="runner-error" role="alert">{invalidMessage}</p>}
    <div className="retention-actions">
      <button type="button" onClick={onCancel}>{t('menu.cancel')}</button>
      <button type="submit">{t('menu.apply')}</button>
    </div>
  </form>;
}
