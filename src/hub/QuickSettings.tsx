import { useCallback, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type KeyboardEvent, type ReactNode } from 'react';
import { t, useHubTranslation } from './i18n';
import { ProviderIcon, providerName } from './ProviderIcon';
import { selectableMode, supportsRunMode } from './runnerWork';
import { runModeLabel } from './runModeLabel';
import { locationFields, isSessionProvider, same, type ConfigAccount, type ConfigDesired, type ConfigModel, type SettingKey } from './runnerConfigContract';
import { EditAccountAvatarButton } from './AccountAvatar';
import { accountAvatarKey, isAccountAvatarKey } from './accountAvatars';
import type { RunnerTabAppearance } from './RunnerTabAppearance';
import { ConceptOptions } from './DesignSelection';
import { DirectRootForm } from './DirectoryInput';
import { directors, type SubagentRole } from './runnerConfigContract';
import { modelCapabilities, modelLabel, modelSelectionId, optionLabel, type EntryCatalog } from './RunnerOptionCatalogs';
import { useStartupStars } from './StartupStars';
import type { DefaultControl } from './startupDefaults';
import './runnerQuickSettings.css';

const fields = {
  provider: 'quick.provider',
  account: 'fields.account',
  model: 'fields.model',
  reasoning: 'config.reasoning',
  fast: 'quick.fastMode',
  mode: 'fields.runMode',
  location: 'fields.target',
  design: 'quick.design',
  product: 'language.title',
} as const;

type QuickField = keyof typeof fields;
const settingKeys = {
  provider: 'provider', account: 'account', model: 'model', reasoning: 'reasoning_effort',
  fast: 'service_tier', mode: 'run_mode', location: 'target', design: undefined, product: undefined,
} as const satisfies Record<QuickField, SettingKey | undefined>;
type SettingMarkers = { reserved?: string };
type FieldView = SettingMarkers & { value?: string; unavailable?: boolean; reason?: string };

function useQuickPopover() {
  const [open, setOpen] = useState<{ field: QuickField; anchor: HTMLButtonElement }>();
  const active = useRef<typeof open>();
  const close = useCallback((restoreFocus = false) => {
    const previous = active.current;
    active.current = undefined;
    setOpen(undefined);
    if (restoreFocus) previous?.anchor.focus();
  }, []);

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

type QuickPanel = { contents: ReactNode; notice?: ReactNode; heading?: string };
type FastSetting = SettingMarkers & { next?: string; tier?: string; blocked: boolean };

function QuickSettingsView({ values, popover, panel, onOpen, fast, directRoot, labelWhenUnset, busy, productLabel }: {
  productLabel?: string;
  values: Partial<Record<QuickField, FieldView>>;
  popover: ReturnType<typeof useQuickPopover>; panel?: QuickPanel;
  onOpen?: (field: QuickField) => void;
  fast?: FastSetting; directRoot?: boolean; labelWhenUnset?: boolean; busy?: boolean;
}) {
  const { open, close, toggle } = popover;
  const label = (field: QuickField) => field === 'product' && productLabel ? productLabel
    : t(field === 'location' && directRoot ? 'config.root' : fields[field]);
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
    {open && panel && <QuickPopover anchor={open.anchor} label={panel.heading ?? label(open.field)}
      showHeading={open.field !== 'location' || !directRoot} onDismiss={close}>
      {panel.notice}
      {panel.contents}
      <QuickOptionsStatus {...panel} />
    </QuickPopover>}
  </section>;
}

function QuickOptionsStatus({ contents }: QuickPanel) {
  if (!contents || Array.isArray(contents) && !contents.length)
    return <p role="status">{t('quick.noOptions')}</p>;
}

function quickTierLabel(tier: string) {
  return tier === 'fast' ? t('quick.fastActive') : tier === 'default' ? t('quick.defaultTier') : tier;
}

function reservationLabel(reserved?: string) {
  return reserved && t('quick.reservedValue', { value: reserved });
}

function QuickFast({ tier, blocked, open, onOpen, reserved, next }: FastSetting & {
  open: boolean; onOpen: (anchor: HTMLButtonElement) => void;
}) {
  const title = tier === undefined ? t('quick.unset') : quickTierLabel(tier);
  const markers = [next && t('quick.nextTier', { value: next }), reservationLabel(reserved)].filter(Boolean);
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

function QuickTrigger({ name, label, value, labelWhenUnset, open, unavailable, reason, onActivate, reserved }: SettingMarkers & {
  name: string; label: string; value?: string; open: boolean;
  labelWhenUnset?: boolean; unavailable?: boolean; reason?: string; onActivate: (button: HTMLButtonElement) => void;
}) {
  const shown = value || t('quick.unset');
  const accessibleName = t('quick.value', { field: label, value: shown });
  const description = [reason, reservationLabel(reserved)].filter(Boolean).join(' · ');
  return <QuickButton name={name} aria-label={accessibleName} aria-expanded={open} unavailable={unavailable}
    aria-haspopup="dialog" aria-description={description || undefined}
    title={[accessibleName, description].filter(Boolean).join(' · ')} onActivate={onActivate}>
    {reserved && <span className="quick-reserved" aria-hidden="true">◷ </span>}
    {!value && labelWhenUnset ? accessibleName : shown}
  </QuickButton>;
}

function QuickOption({ label, value, provider, selected, unavailable, reason, description, action, reserved, toggle, onSelect }: {
  toggle?: boolean;
  label: string; value?: string; provider?: string; selected: boolean; unavailable?: boolean;
  reason?: string; description?: string; action?: boolean; reserved?: boolean; onSelect?: () => void;
}) {
  const disabled = !!reason || !!unavailable;
  return <button type="button" className="quick-option" value={value} aria-current={toggle ? undefined : selected}
    aria-pressed={toggle && !unavailable ? selected : undefined}
    aria-disabled={disabled} tabIndex={disabled ? -1 : undefined} aria-label={action ? label : undefined}
    aria-description={description} title={reason || description || label} onClick={() => { if (!disabled) onSelect?.(); }}>
    <span aria-hidden="true">{selected ? '✓' : reserved && <span className="quick-reserved">◷</span>}</span>
    <span>{provider && <ProviderIcon provider={provider} />}<span className="quick-option-label">{label}</span>
      {description && <small>{description}</small>}{reason && <small>{reason}</small>}</span>
    {toggle && !unavailable && <span>{t(selected ? 'menu.on' : 'menu.off')}</span>}
    {reserved && <span className="quick-reserved">{t('quick.reserved')}</span>}
  </button>;
}
export type QuickChange = { provider: string | undefined } | { desired: ConfigDesired; modelProvider?: string };

type QuickSettingsProps = {
  product?: { label: string; value: string; contents: ReactNode };
  design?: import('./DesignSelection').DesignSelection;
  startupControl?: DefaultControl;
  startupFailure?: (detail: string) => void;
  roles?: { rows?: SubagentRole[]; committed?: SubagentRole; bound?: boolean;
    handoff?: 'quick.chooseReport' | 'quick.formalInput'; handoffAvailable?: boolean; onHandoff?: () => void;
    blocked: string; select: (row: SubagentRole, restart?: boolean) => void };
  catalog: EntryCatalog;
  selection: ConfigDesired & { provider?: string; modelProvider?: string; requestedModelId?: string | null };
  onChange: (change: QuickChange) => void;
  installationRoot?: string;
  avatarPreview?: RunnerTabAppearance;
  preconfigure?: boolean;
  reserved?: ConfigDesired & { provider?: string | null };
  nextModel?: ConfigModel;
  effectiveTier?: string;
  locationLabel?: string;
  unavailable?: boolean;
  boundLanguage?: boolean;
  busy?: boolean;
  releaseNotice?: (field: 'account' | 'provider') => boolean;
  blocked?: (field: SettingKey) => string | undefined;
  releaseTarget?: { selected: boolean; reason: string; run: () => void };
};

function menuModels(models: EntryCatalog['models'], favorites: EntryCatalog['models']) {
  const choices = new Map<string, EntryCatalog['models'][number]>();
  for (const option of [...models, ...favorites]) {
    const key = JSON.stringify([option.account.agent_id, option.id]);
    if (!choices.has(key)) choices.set(key, option);
  }
  return [...choices.values()];
}

function quickModelOptions(catalog: EntryCatalog, provider?: string, account?: ConfigAccount | null) {
  return catalog.models.filter(model => (!provider || model.account.agent_id === provider)
    && (!account || same(model.account, account)))
    .sort((a, b) => Number(b.id === 'Latest') - Number(a.id === 'Latest'));
}

const distinct = <T,>(values: readonly T[], key: (value: T) => string) =>
  [...new Map(values.map(value => [key(value), value])).values()];

export function QuickSettings({ catalog, startupControl = catalog.startupControl, selection, onChange, installationRoot, avatarPreview, preconfigure,
  startupFailure, reserved = {}, effectiveTier, nextModel, locationLabel, unavailable, boundLanguage, busy, blocked, releaseNotice, releaseTarget, roles, design, product }: QuickSettingsProps) {
  useHubTranslation();
  const popover = useQuickPopover();
  const { open, close } = popover;
  const [rolePage, showRoles] = useState(false);
  useLayoutEffect(() => { if (open?.field !== 'mode') showRoles(false); }, [open]);
  const [directory, setDirectory] = useState<string>();
  useLayoutEffect(() => {
    if (open?.field === 'product' ? !product : unavailable
      || boundLanguage && (open?.field === 'mode' || open?.field === 'location')) close();
  }, [open, close, unavailable, product, boundLanguage]);
  const { provider, account, model, modelProvider, run_mode, target, root, service_tier } = selection;
  const unsupported = !!run_mode && !supportsRunMode(run_mode);
  const location = locationFields(run_mode);
  const direct = !location.target;
  const previousMode = useRef(run_mode);
  useLayoutEffect(() => {
    if (previousMode.current !== run_mode && open?.field === 'location') close(true);
    previousMode.current = run_mode;
  }, [run_mode, open, close]);
  const providers = distinct(catalog.providers.filter(choice => !preconfigure || isSessionProvider(choice.agent_id)),
    choice => choice.agent_id);
  const providerLabel = (id?: string | null) => providers.find(choice => choice.agent_id === id)?.label
    ?? providerName(id ?? undefined) ?? (id === 'none' ? t('config.providerNone') : id ?? undefined);
  const scopeProvider = reserved.provider ?? provider;
  const accounts = distinct(catalog.accounts.filter(choice => !scopeProvider || choice.agent_id === scopeProvider),
    account => JSON.stringify([account.agent_id, account.profile_name]));
  const tuningAccount = reserved.account ?? (reserved.provider ? undefined : account);
  const models = quickModelOptions(catalog, scopeProvider, tuningAccount);
  const selectedModel = reserved.model?.id ?? (!reserved.provider && !reserved.account ? model?.id : undefined);
  const scopedModels = modelProvider && !reserved.model?.id
    ? models.filter(choice => choice.account.agent_id === modelProvider) : models;
  const capabilities = !selectedModel ? models : reserved.model?.id
    ? models.filter(choice => choice.id === selectedModel)
    : modelCapabilities(scopedModels, selectedModel, nextModel?.id);
  const labelTarget = (id?: string | null) => catalog.targets.find(choice => choice.id === id)?.project || id || undefined;
  const select = (change: QuickChange) => { close(true); onChange(change); };
  const apply = (desired: ConfigDesired, modelProvider?: string) => select({ desired, modelProvider });

  function subjectOptions<T extends { id: string }>(rows: T[] | undefined, current: string | undefined,
    describe: (row: T) => { label: string; description?: string; reason?: string; unavailable?: boolean },
    choose: (row: T) => void, advance = false) {
    return rows?.map(row => <QuickOption key={row.id} value={row.id} selected={current === row.id}
      {...describe(row)} onSelect={() => { if (!advance) close(true); choose(row); }} />) ?? [];
  }

  const field = open?.field;
  const discovery = useRef<string>();
  useLayoutEffect(() => {
    if (field !== 'design') { discovery.current = undefined; return; }
    if (!design) { close(); return; }
    if (discovery.current === design.key || design.busy || design.reason) return;
    discovery.current = design.key;
    if (!design.subjects) design.send();
  }, [field, design, close]);
  const stars = useStartupStars(startupControl, installationRoot, catalog,
    field && field !== 'location' && !(field === 'mode' && rolePage) ? settingKeys[field] : undefined,
    scopeProvider ?? tuningAccount?.agent_id ?? modelProvider, startupFailure, open);
  const row = (key: string, label: string, selected: boolean, onSelect: () => void,
    options: { agent?: string; defaultOnly?: boolean; description?: string; provider?: string; reserved?: boolean; action?: boolean; value?: string } = {},
    setting: SettingKey | undefined = field && settingKeys[field]) =>
    stars.wrap(key, label, field === 'account' ? label : options.value ?? key, options.agent,
      <QuickOption key={key} label={label} value={key} selected={selected} onSelect={onSelect}
        unavailable={options.defaultOnly} reason={setting && blocked?.(setting)} {...options} />,
      !key || options.action);
  const unset = (value: unknown, onSelect: () => void) =>
    row('', t('quick.unset'), !value, onSelect);
  const cancel = (key: string, desired: ConfigDesired) =>
    row(key, t('quick.cancelReservation'), false, () => apply(desired), { action: true }, 'root' in desired ? 'root' : undefined);

  function tuningOptions(key: 'reasoning' | 'fast') {
    const reasoning = key === 'reasoning';
    const value = reasoning ? model?.reasoning_effort : service_tier;
    const pending = reasoning ? reserved.model?.reasoning_effort : reserved.service_tier;
    const desired = (choice: string | null) => reasoning
      ? { model: { reasoning_effort: choice } } : { service_tier: choice };
    const values = new Set(capabilities.flatMap(choice => reasoning ? choice.reasoning_efforts : choice.service_tiers));
    return [
      ...(preconfigure ? [unset(value, () => apply(desired(null)))]
        : pending ? [cancel('cancel', desired(null))] : []),
      ...Array.from(new Set([...values, ...stars.tuning]), choice => row(choice, reasoning ? choice : quickTierLabel(choice), choice === value,
        () => apply(desired(choice)), { defaultOnly: !values.has(choice), reserved: choice === pending })),
    ];
  }

  function choices() {
    switch (field) {
      case 'product': return product?.contents;
      case 'design':
        return design && <>
          {design.details}
          {subjectOptions(design.subjects, design.current, row => ({
            label: row.label || row.id,
            description: design.artMode ? undefined : [t(row.registered ? 'quick.existingDesign' : 'quick.newDesign'),
              'description' in row && row.description].filter(Boolean).join(' · '),
            unavailable: design.busy || !!design.reason,
          }), row => { if (row.id !== design.unchanged) design.send(row.id); }, design.nextStage)}
          {design.changeOperation && !design.busy && !design.reason && <QuickOption action
            label={t('quick.changeDesignOperation')} selected={false}
            onSelect={() => { close(true); design.send(design.changeOperation); }} />}
          <ConceptOptions key={design.key} selection={design} close={() => close(true)} />
        </>;
      case 'provider': return [
        ...(preconfigure ? [unset(provider, () => select({ provider: undefined }))] : []),
        ...providers.map(choice => row(choice.agent_id, choice.label, choice.agent_id === provider,
          () => select({ provider: choice.agent_id }), { provider: choice.agent_id, reserved: choice.agent_id === reserved.provider })),
      ];
      case 'account': return [
        ...(preconfigure ? [unset(account, () => apply({ account: null }))]
          : reserved.provider ? [row('', t('quick.unsetAccount'), !reserved.account, () => apply({ account: null }))] : []),
        ...accounts.map(choice => {
          const identity = { ...choice, installationRoot: installationRoot ?? '' };
          const key = accountAvatarKey(identity);
          const option = row(key, choice.profile_name, same(choice, account), () => apply({ account: choice }), {
            agent: choice.agent_id,
            description: scopeProvider ? undefined : providerLabel(choice.agent_id), reserved: same(choice, reserved.account),
          });
          return !isAccountAvatarKey(key) ? option : <div key={key} className="quick-account-option">
            <EditAccountAvatarButton identity={identity} preview={avatarPreview} fallback={open?.anchor} />{option}
          </div>;
        }),
      ];
      case 'model': {
        const currentProvider = modelProvider ?? account?.agent_id ?? provider;
        const requested = preconfigure ? model?.id : selection.requestedModelId;
        const currentId = modelSelectionId(models, requested, currentProvider, account);
        const pendingId = modelSelectionId(models, reserved.model?.id, scopeProvider, tuningAccount);
        return [
          ...(preconfigure ? [unset(model?.id, () => apply({ model: { id: null } }))]
            : reserved.model?.id ? [cancel('cancel', { model: { id: null } })] : []),
          ...menuModels(models, stars.models).map(choice => {
            const agent = choice.account.agent_id, id = choice.id;
            const selectable = models.includes(choice);
            const selected = selectable && agent === currentProvider && id === currentId;
            const label = optionLabel(choice);
            return row(JSON.stringify([agent, id]), label, selected, () => apply({ model: { id } }, agent), {
              agent, defaultOnly: !selectable, reserved: selectable && agent === scopeProvider && id === pendingId,
              value: id, description: scopeProvider || tuningAccount ? undefined : providerLabel(agent),
            });
          }),
        ];
      }
      case 'reasoning':
      case 'fast': return tuningOptions(field);
      case 'mode': {
        if (roles && rolePage) {
          const replacing = (role: SubagentRole) => !!roles.bound && role.id !== roles.committed?.id;
          const reason = (role: SubagentRole) =>
            role.enabled || preconfigure && role.enabled === undefined ? roles.blocked : role.disabled_reason || t('assignment.unavailable');
          return [
            <QuickOption key="back" label={t('quick.back')} selected={false} action onSelect={() => showRoles(false)} />,
            reserved.run_mode && run_mode === 'subagent-run' && cancel('cancel-mode', { run_mode }),
            ...subjectOptions(roles.rows, roles.committed?.id, role => ({
              label: role.label, reason: reason(role),
              description: replacing(role) && role.enabled
                ? [t('quick.newRoleSession', { role: role.label }), role.description].join(' · ') : role.description,
            }), role => roles.select(role, replacing(role))),
            !roles.rows?.length && <p key="empty" role="status">{roles.blocked || t('quick.noOptions')}</p>,
            roles.handoff && <QuickOption key="handoff" label={t(roles.handoff)} selected={false} action
              unavailable={!roles.handoffAvailable} onSelect={() => { close(true); roles.onHandoff?.(); }} />,
            !preconfigure && roles.committed && <QuickOption key="new" label={t('quick.newRoleSession', { role: roles.committed.label })}
              selected={false} action reason={reason(roles.committed)} onSelect={() => { close(true); roles.select(roles.committed!, true); }} />,
          ];
        }
        const modes = new Set(catalog.modes.filter(mode => !supportsRunMode(mode) || selectableMode(mode)));
        for (const id of [run_mode, reserved.run_mode, stars.savedMode]) {
          if (typeof id === 'string' && id && !supportsRunMode(id)) modes.add(id);
        }
        return [
          ...(preconfigure ? [unset(run_mode, () => apply({ run_mode: null }))] : []),
          ...Array.from(modes).flatMap(mode => {
            if (!supportsRunMode(mode)) {
              return [stars.wrap(mode, mode, mode, undefined,
                <QuickOption key={mode} value={mode} label={mode} selected={mode === run_mode}
                  reserved={mode === reserved.run_mode} reason={t('quick.unsupportedMode')} />)];
            }
            const option = mode === 'subagent-run' && roles
            ? stars.wrap(mode, runModeLabel(mode), mode, undefined,
              <QuickOption key={mode} value={mode} label={runModeLabel(mode)} selected={mode === run_mode}
                reserved={mode === reserved.run_mode} onSelect={() => showRoles(true)} />)
            : row(mode, runModeLabel(mode), mode === run_mode,
                () => apply({ run_mode: mode }), { reserved: mode === reserved.run_mode });
            if (preconfigure || mode !== 'issue-run') return [option];
            return [option, ...directors.map(key => {
              const enabled = selection[key];
              if (typeof enabled !== 'boolean') return null;
              return <QuickOption key={key} value={key} toggle action
                label={t(key === 'automatic_art_director' ? 'quick.artDirector' : 'quick.languageDirector')}
                description={t('quick.artDirectorHelp')} selected={enabled}
                reason={blocked?.(key)} onSelect={() => apply({ [key]: !enabled })} />;
            })];
          }),
        ];
      }
      case 'location': return locationOptions();
    }
  }

  function locationOptions() {
    return <>
      {location.root && directoryOptions()}
      {location.target && targetOptions()}
    </>;
  }

  function directoryOptions() {
    return <>
      {reserved.root != null && cancel('cancel-root', { root: null })}
      {directory !== undefined
        ? <DirectRootForm value={directory} disabled={!!blocked?.('root')} scope={open} allowClear={!preconfigure && !!root}
          onApply={value => apply({ root: value })} onChange={setDirectory} />
        : row('direct-root', t('config.root'), false, () => setDirectory(reserved.root ?? root ?? ''), {}, 'root')}
      {root && (preconfigure || direct) && row('unset-root', t('quick.unsetRoot'), false,
        () => apply({ root: preconfigure ? null : '' }), { action: true }, 'root')}
    </>;
  }

  function targetOptions() {
    return <>
      {preconfigure || (releaseTarget?.selected && reserved.target)
        ? unset(preconfigure ? target : undefined, () => apply({ target: null }))
        : releaseTarget &&
        <QuickOption label={t('quick.unset')} selected={releaseTarget.selected} action reason={releaseTarget.reason}
          description={run_mode === 'design-run' && !releaseTarget.selected ? t('quick.releaseContext') : undefined}
          onSelect={() => { close(true); releaseTarget.run(); }} />}
      {distinct(run_mode === 'art-run' ? catalog.targets.filter(item => item.owner === 'Project') : catalog.targets, choice => choice.id).map(choice => row(choice.id, choice.project || choice.id,
        choice.id === target, () => apply({ target: choice.id }), { reserved: choice.id === reserved.target }))}
    </>;
  }

  const nextTier = effectiveTier && effectiveTier !== service_tier ? service_tier ?? undefined : undefined;
  const view = (value?: string | null, pending?: string | null) =>
    ({ value: value ?? undefined, unavailable, reserved: pending ?? undefined });
  return <QuickSettingsView productLabel={product?.label} popover={popover} directRoot={direct} busy={busy}
    labelWhenUnset={preconfigure} onOpen={key => {
      if (key === 'location') setDirectory(direct ? reserved.root ?? root ?? '' : undefined);
    }}
    panel={open ? {
      notice: (field === 'provider' || field === 'account') && releaseNotice?.(field)
        && <div className="quick-startup-note">{t('quick.reservationRelease')}</div>,
      contents: choices(), heading: field === 'mode' && roles && rolePage
      ? [t('fields.runMode'), t('quick.subagent')].join(' · ') : undefined } : undefined}
    fast={{ tier: effectiveTier ?? service_tier ?? undefined, blocked: !!unavailable,
      reserved: reserved.service_tier ? quickTierLabel(reserved.service_tier) : undefined,
      next: nextTier && quickTierLabel(nextTier) }}
    values={{
      provider: view(providerLabel(provider), providerLabel(reserved.provider)),
      account: view(account?.profile_name, reserved.account?.profile_name),
      model: view(modelLabel(catalog.models, preconfigure ? model?.id : nextModel?.id, modelProvider ?? provider, account),
        modelLabel(catalog.models, reserved.model?.id, scopeProvider, tuningAccount)),
      reasoning: view(preconfigure ? model?.reasoning_effort : nextModel?.reasoning_effort, reserved.model?.reasoning_effort),
      mode: { ...view(unsupported ? `⚠ ${run_mode}` : roles?.committed?.label || run_mode && runModeLabel(run_mode), reserved.run_mode && runModeLabel(reserved.run_mode)),
        unavailable: unavailable || boundLanguage,
        reason: unsupported ? t('quick.unsupportedMode') : roles?.committed && [runModeLabel('subagent-run'), roles.committed.id].join(' · ') },
      design: design && { ...view(design.value), reason: design.reason },
      product: product && { value: product.value },
      location: { ...view(direct ? root : locationLabel ?? (labelTarget(target) || (location.root ? root : undefined)),
        [location.target && labelTarget(reserved.target), location.root &&
          (direct && reserved.root === '' ? t('quick.unsetRoot') : reserved.root)].filter(Boolean).join(' · ')),
        unavailable: unavailable || boundLanguage },
    }} />;
}

function QuickPopover({ anchor, label, showHeading, onDismiss, children }: {
  anchor: HTMLButtonElement; label: string; showHeading: boolean;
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
    if (event.target instanceof Element && event.target.closest('dialog')) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onDismiss(true);
      return;
    }
    const popup = event.currentTarget;
    const target = event.target;
    if (!(target instanceof HTMLElement) || (target !== popup && !target.matches('.quick-option, .quick-star'))) return;
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;

    const selector = target.matches('.quick-star') ? '.quick-star[aria-disabled="false"]' : '.quick-option[aria-disabled="false"]';
    const options = Array.from(popup.querySelectorAll<HTMLButtonElement>(selector));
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
    {showHeading && <div className="quick-heading">{label}</div>}
    {children}
  </div>;
}
