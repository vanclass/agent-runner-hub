import { useCallback, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type KeyboardEvent, type ReactNode } from 'react';
import { t, tr, useHubTranslation, type HubText } from './i18n';
import { ProviderIcon, providerName } from './ProviderIcon';
import { runModeLabel } from './runModeLabel';
import { same, type ConfigAccount, type ConfigModelOption, type ProviderOption } from './runnerConfigContract';
import type { OptionCatalog } from './RunnerOptionCatalogs';
import './runnerQuickSettings.css';

const fields = {
  provider: 'quick.provider',
  account: 'fields.account',
  model: 'fields.model',
  reasoning: 'config.reasoning',
  fast: 'quick.fastMode',
  mode: 'fields.runMode',
  location: 'fields.target',
} as const;

export type QuickField = keyof typeof fields;
type SettingMarkers = { reserved?: string; next?: string };
type FieldView = SettingMarkers & { value?: string; unavailable?: boolean; reason?: string };

export function useQuickPopover(onClose?: () => void) {
  const [open, setOpen] = useState<{ field: QuickField; anchor: HTMLButtonElement }>();
  const active = useRef<typeof open>();
  const close = useCallback((restoreFocus = false) => {
    const previous = active.current;
    active.current = undefined;
    setOpen(undefined);
    onClose?.();
    if (restoreFocus) previous?.anchor.focus();
  }, [onClose]);

  function toggle(field: QuickField, anchor: HTMLButtonElement) {
    const wasOpen = active.current?.field === field;
    close(wasOpen);
    if (wasOpen) return false;
    const next = { field, anchor };
    active.current = next;
    setOpen(next);
    return true;
  }

  return { open, close, toggle };
}

type QuickPanel = { contents: ReactNode; error?: HubText; loading?: boolean; incomplete?: boolean };
type FastSetting = SettingMarkers & { tier?: string; blocked: boolean };

export function QuickSettings({ values, popover, panel, onOpen, fast, directRoot, labelWhenUnset, busy, feedback }: {
  values: Partial<Record<QuickField, FieldView>>;
  popover: ReturnType<typeof useQuickPopover>; panel?: QuickPanel;
  onOpen?: (field: QuickField) => void;
  fast?: FastSetting; directRoot?: boolean; labelWhenUnset?: boolean; busy?: boolean; feedback?: ReactNode;
}) {
  useHubTranslation();
  const { open, close, toggle } = popover;
  const label = (field: QuickField) => t(field === 'location' && directRoot ? 'config.root' : fields[field]);
  return <section className="runner-quick-settings" aria-label={t('quick.label')} aria-busy={busy}>
    <div className="quick-scroll">
      <div className="quick-grid">
        {(Object.keys(fields) as (keyof typeof fields)[]).map(field => {
          if (field === 'fast' && fast) return <QuickFast key={field} {...fast} open={open?.field === field}
            onOpen={anchor => { if (toggle(field, anchor)) onOpen?.(field); }} />;
          const view = values[field];
          return view && <QuickTrigger key={field} name={field} label={label(field)} {...view}
            labelWhenUnset={labelWhenUnset} open={open?.field === field} onActivate={anchor => {
              if (toggle(field, anchor)) onOpen?.(field);
            }} />;
        })}
      </div>
    </div>
    {open && panel && <QuickPopover anchor={open.anchor} label={label(open.field)} onDismiss={close}>
      {panel.contents}
      <QuickOptionsStatus {...panel} />
    </QuickPopover>}
    {feedback}
  </section>;
}

function QuickOptionsStatus({ contents, error, loading, incomplete }: QuickPanel) {
  if (error) return <p role="status">{tr(error)}</p>;
  if (incomplete || !contents || Array.isArray(contents) && !contents.length)
    return <p role="status">{t(loading ? 'config.inspecting' : 'quick.noOptions')}</p>;
}

export function quickTierLabel(tier: string) {
  return tier === 'fast' ? t('quick.fastActive') : tier === 'default' ? t('quick.defaultTier') : tier;
}

function settingLabels({ reserved, next }: SettingMarkers) {
  return [next && t('quick.nextValue', { value: next }), reserved && t('quick.reservedValue', { value: reserved })].filter(Boolean);
}

function QuickFast({ tier, blocked, open, onOpen, reserved, next }: FastSetting & {
  open: boolean; onOpen: (anchor: HTMLButtonElement) => void;
}) {
  const title = tier === undefined ? t('quick.unset') : quickTierLabel(tier);
  const markers = settingLabels({ reserved, next });
  return <QuickButton className="quick-fast" name="fast" aria-label={t(fields.fast)} aria-pressed={tier === 'fast'}
    aria-haspopup="dialog" aria-expanded={open} data-supported={true} unavailable={blocked}
    title={[title, ...markers].join(' · ')} aria-description={markers.join(' · ') || undefined}
    onActivate={onOpen}>⚡︎{reserved && <span className="quick-reserved" aria-hidden="true">◷</span>}</QuickButton>;
}

function QuickButton({ children, onActivate, unavailable, ...props }: {
  children: ReactNode; onActivate: (button: HTMLButtonElement) => void; unavailable?: boolean;
} & Pick<ButtonHTMLAttributes<HTMLButtonElement>,
  'name' | 'title' | 'className' | 'aria-label' | 'aria-description' | 'aria-pressed' | 'aria-expanded' | 'aria-haspopup'> & { 'data-supported'?: boolean }) {
  return <button {...props} type="button" aria-disabled={!!unavailable}
    onClick={event => { if (!unavailable) onActivate(event.currentTarget); }}>{children}</button>;
}

function QuickTrigger({ name, label, value, labelWhenUnset, open, unavailable, reason, onActivate, reserved, next }: SettingMarkers & {
  name: string; label: string; value?: string; open: boolean;
  labelWhenUnset?: boolean; unavailable?: boolean; reason?: string; onActivate: (button: HTMLButtonElement) => void;
}) {
  const shown = value || t('quick.unset');
  const accessibleName = t('quick.value', { field: label, value: shown });
  const description = [reason, ...settingLabels({ reserved, next })].filter(Boolean).join(' · ');
  return <QuickButton name={name} aria-label={accessibleName} aria-expanded={open} unavailable={unavailable}
    aria-haspopup="dialog" aria-description={description || undefined}
    title={[accessibleName, description].filter(Boolean).join(' · ')} onActivate={onActivate}>
    {reserved && <span className="quick-reserved" aria-hidden="true">◷ </span>}
    {!value && labelWhenUnset ? accessibleName : shown}
    {next && <small> · {t('quick.nextValue', { value: next })}</small>}
  </QuickButton>;
}

export function QuickOption({ label, value, provider, selected, unavailable, reason, description, action, reserved, onSelect }: {
  label: string; value?: string; provider?: string; selected: boolean; unavailable?: boolean;
  reason?: string; description?: string; action?: boolean; reserved?: boolean; onSelect: () => void;
}) {
  const disabled = !!reason || !!unavailable;
  return <button type="button" className="quick-option" value={value} aria-current={selected}
    aria-disabled={disabled} tabIndex={disabled ? -1 : undefined} aria-label={action ? label : undefined}
    aria-description={description} title={reason || description || label} onClick={() => { if (!disabled) onSelect(); }}>
    <span aria-hidden="true">{selected ? '✓' : reserved && <span className="quick-reserved">◷</span>}</span>
    <span>{provider && <ProviderIcon provider={provider} />}<span className="quick-option-label">{label}</span>
      {(reason || description) && <small>{reason || description}</small>}</span>
    {reserved && <span className="quick-reserved">{t('quick.reserved')}</span>}
  </button>;
}

type ProviderChoice = Pick<ProviderOption, 'agent_id' | 'label'>
  & Partial<Pick<ProviderOption, 'available' | 'disabled_reason'>>;

export function quickProviderLabel(choices: readonly ProviderChoice[] | undefined, value?: string) {
  return choices?.find(choice => choice.agent_id === value)?.label
    ?? providerName(value) ?? (value === 'none' ? t('config.providerNone') : value);
}

export function QuickProviderOptions<Choice extends ProviderChoice>({ choices, value, label, onSelect, onUnset,
  onCurrent, unavailable, reason, reservation, reserved }: {
  choices?: readonly Choice[]; value?: string; label?: string; onSelect: (choice: Choice) => void;
  onUnset?: () => void; onCurrent?: () => void; unavailable?: boolean; reason?: string;
  reservation?: boolean; reserved?: string | null;
}) {
  return <>
    {onUnset && <QuickOption label={t('quick.unset')} value="" selected={!value} onSelect={onUnset} />}
    {onCurrent && value && !choices?.some(choice => choice.agent_id === value) &&
      <QuickOption label={label ?? value} value={value} provider={value} selected onSelect={onCurrent} />}
    {choices?.map(choice => <QuickOption key={choice.agent_id} label={choice.label}
      value={onUnset ? choice.agent_id : undefined} selected={choice.agent_id === value}
      provider={choice.agent_id} unavailable={unavailable} reserved={choice.agent_id === reserved}
      reason={!reservation && choice.available === false ? choice.disabled_reason || t('quick.unavailable') : reason}
      onSelect={() => onSelect(choice)} />)}
  </>;
}

export function QuickModeOptions({ choices, value, onSelect, onUnset, unavailable, reason }: {
  choices: readonly string[]; value?: string; onSelect: (mode: string) => void;
  onUnset?: () => void; unavailable?: boolean; reason?: string;
}) {
  return <>
    {onUnset && <QuickOption label={t('quick.unset')} value="" selected={!value} onSelect={onUnset} />}
    {choices.map(mode => <QuickOption key={mode} label={runModeLabel(mode)}
      value={onUnset ? mode : undefined} selected={mode === value} unavailable={unavailable} reason={reason}
      onSelect={() => onSelect(mode)} />)}
  </>;
}

export function quickModels(catalog?: OptionCatalog, account?: ConfigAccount) {
  if (account && same(account, catalog?.inspection.model_options_account)) return catalog?.options.models;
}

function QuickPopover({ anchor, label, onDismiss, children }: {
  anchor: HTMLButtonElement; label: string;
  onDismiss: (restoreFocus: boolean) => void; children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const focused = useRef<HTMLElement>();

  useLayoutEffect(() => {
    if (focused.current && !focused.current.isConnected && document.activeElement === document.body) {
      panel.current?.focus({ preventScroll: true });
    }
  });

  useLayoutEffect(() => {
    const popup = panel.current;
    const settings = anchor.closest('.runner-quick-settings');
    if (!popup || !settings) return;
    const place = () => {
      const { left, top, bottom } = anchor.getBoundingClientRect();
      const viewportHeight = window.innerHeight;
      const below = (top + bottom) / 2 < viewportHeight / 2;
      const edge = 8, gap = 5;
      const offset = Math.max(edge, below ? bottom + gap : viewportHeight - top + gap);
      popup.style.left = Math.max(edge, Math.min(left, window.innerWidth - popup.offsetWidth - edge)) + 'px';
      popup.style.top = below ? offset + 'px' : '';
      popup.style.bottom = below ? '' : offset + 'px';
      popup.style.maxHeight = Math.max(0, viewportHeight - offset - edge) + 'px';
    };
    const dismiss = (event: PointerEvent) => {
      if (document.querySelector('dialog[open]')) return;
      if (event.target instanceof Node && !popup.contains(event.target) && !anchor.contains(event.target)) onDismiss(false);
    };
    place();
    popup.focus({ preventScroll: true });
    const resize = new ResizeObserver(place);
    resize.observe(settings);
    for (let sibling = settings.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
      resize.observe(sibling);
    }
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    document.addEventListener('pointerdown', dismiss);
    return () => {
      resize.disconnect();
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      document.removeEventListener('pointerdown', dismiss);
    };
  }, [anchor, onDismiss]);

  function handleKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onDismiss(true);
      return;
    }
    const popup = event.currentTarget;
    const target = event.target;
    if (!(target instanceof HTMLElement) || (target !== popup && !target.matches('.quick-option'))) return;
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;

    const options = Array.from(popup.querySelectorAll<HTMLButtonElement>('.quick-option[aria-disabled="false"]'));
    if (!options.length) return;
    event.preventDefault();
    const index = options.indexOf(target as HTMLButtonElement);
    if (event.key === 'Home') options[0].focus();
    else if (event.key === 'End') options.at(-1)?.focus();
    else if (event.key === 'ArrowDown') options[(index + 1) % options.length].focus();
    else options[index <= 0 ? options.length - 1 : index - 1].focus();
  }

  return <div className="quick-popover" role="dialog" aria-label={label} tabIndex={-1} ref={panel}
    onFocusCapture={event => { focused.current = event.target; }} onKeyDown={handleKey}>
    <div className="quick-heading">{label}</div>
    {children}
  </div>;
}
