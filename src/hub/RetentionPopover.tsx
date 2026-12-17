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
} & ({
  value: number; onApply: (value: number) => void; max: number; valid: (value: number) => boolean;
  decimal?: false;
} | {
  decimal: true; value?: string; onApply: (value: string) => void;
  description: string; error?: string; pending?: string; retry: () => void; refresh?: () => void;
});

export function NumericPreferencePopover(props: NumericPreference) {
  const { value, onCancel, id, label, invalidMessage } = props;
  const pending = props.decimal && props.pending;
  const unavailable = value === undefined;
  const { t } = useHubTranslation();
  const input = useRef<HTMLInputElement>(null);
  const [invalid, setInvalid] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);
  function changed(field: HTMLInputElement) {
    setInvalid(false);
    if (props.decimal) {
      if (/^\d+$/.test(field.value)) field.setAttribute('aria-valuenow', field.value);
      else field.removeAttribute('aria-valuenow');
    }
  }
  useLayoutEffect(() => {
    if (unavailable) {
      setInvalid(false);
      cancel.current?.focus();
    }
    else {
      const field = input.current!;
      if (props.decimal) field.setAttribute('aria-valuenow', field.value);
      field.select();
      field.focus();
    }
  }, [unavailable]);
  useLayoutEffect(() => {
    if (pending && !unavailable) input.current?.focus();
  }, [pending, unavailable]);
  return <form className="application-menu-panel retention-popover" id="application-menu-panel"
    role="dialog" aria-labelledby={id + '-label'} noValidate
    onKeyDown={event => {
      if (pending && !unavailable && event.key === 'Tab') event.preventDefault();
      if (props.decimal && !pending && event.target === input.current &&
        (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
        event.preventDefault();
        const field = input.current;
        const current = /^\d+$/.test(field.value) ? BigInt(field.value) : 0n;
        field.value = String(event.key === 'ArrowUp' ? current + 1n : current > 1n ? current - 1n : 1n);
        changed(field);
      }
      if (event.key !== 'Tab') return;
      const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled');
      const first = unavailable ? cancel.current : input.current;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault(); buttons[buttons.length - 1]?.focus();
      } else if (!event.shiftKey && document.activeElement === buttons[buttons.length - 1]) {
        event.preventDefault(); first?.focus();
      }
      event.stopPropagation();
    }}
    onSubmit={event => {
      event.preventDefault();
      if (pending) return;
      if (props.decimal) {
        if (unavailable) return props.retry();
        const digits = input.current!.value.replace(/^0+/, '');
        if (/^[1-9]\d*$/.test(digits)) return props.onApply(digits);
      } else {
        const number = input.current!.valueAsNumber;
        if (props.valid(number)) return props.onApply(number);
      }
      setInvalid(true);
      input.current?.focus();
    }}>
    <label id={id + '-label'} htmlFor={id}>{label}</label>
    {props.decimal && <p id={id + '-description'}>{props.description}</p>}
    {!unavailable && <input id={id} ref={input} readOnly={!!pending}
      {...(props.decimal ? { type: 'text', inputMode: 'numeric', role: 'spinbutton', 'aria-valuemin': 1 } as const
        : { type: 'number', min: 1, max: props.max, step: 1 })}
      defaultValue={value} onChange={event => changed(event.currentTarget)} aria-invalid={invalid}
      aria-describedby={invalid ? id + '-error' : props.decimal ? id + '-description' : undefined} required />}
    {pending && <p role="status">{pending}</p>}
    {!invalid && props.decimal && props.error && <p className="runner-error" role="alert">{props.error}</p>}
    {invalid && <p id={id + '-error'} className="runner-error" role="alert">{invalidMessage}</p>}
    <div className="retention-actions">
      <button type="button" ref={cancel} disabled={!!pending && !unavailable} onClick={onCancel}>{t('menu.cancel')}</button>
      {props.decimal && props.refresh &&
        <button type="button" onClick={props.refresh}>{t('preferences.poolRefresh')}</button>}
      <button type="submit" disabled={!!pending}>{unavailable ? t('preferences.retryPool') : t('menu.apply')}</button>
    </div>
  </form>;
}
