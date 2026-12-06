import { t, useHubTranslation } from './i18n';
import { ProviderIcon, providerName } from './ProviderIcon';
import { QuickOption, QuickPopover, QuickSettingsBar, QuickTrigger, useQuickPopover } from './QuickSettings';
import { isSessionProvider } from './runnerConfigContract';
import { runModeLabel } from './runModeLabel';
import { runModes } from './runnerWork';
import type { SingleEntry } from './singleEntry';

export function SingleEntryQuickSettings({ entry }: { entry: SingleEntry }) {
  useHubTranslation();
  const { open, close, toggle } = useQuickPopover<'provider' | 'mode'>();
  const { provider, runMode } = entry.defaults;
  const providers = (entry.providerOptions ?? []).flatMap(choice => isSessionProvider(choice.agent_id)
    ? [{ ...choice, agent_id: choice.agent_id }] : []);
  const labels = { provider: t('quick.provider'), mode: t('fields.runMode') };
  const providerLabel = providers.find(choice => choice.agent_id === provider)?.label ?? providerName(provider);

  const popover = open && <QuickPopover anchor={open.anchor} label={labels[open.field]} onDismiss={close}>
    <QuickOption label={t('quick.unset')} value="" selected={open.field === 'provider' ? !provider : !runMode}
      onSelect={() => {
        close(true);
        if (open.field === 'provider') {
          if (provider) entry.setDefault('provider', undefined);
        } else if (runMode) entry.setDefault('runMode', undefined);
      }} />
    {open.field === 'provider' ? <>
      {provider && !providers.some(choice => choice.agent_id === provider) &&
        <QuickOption label={providerLabel ?? provider} value={provider} selected graphic={<ProviderIcon provider={provider} />}
          onSelect={() => close(true)} />}
      {providers.map(choice =>
        <QuickOption key={choice.agent_id} label={choice.label} value={choice.agent_id} selected={choice.agent_id === provider}
          graphic={<ProviderIcon provider={choice.agent_id} />}
          reason={!choice.available ? choice.disabled_reason || t('quick.unavailable') : undefined}
          onSelect={() => {
            close(true);
            if (choice.agent_id !== provider) entry.setDefault('provider', choice.agent_id);
          }} />)}
    </> : runModes.map(mode =>
      <QuickOption key={mode} label={runModeLabel(mode)} value={mode} selected={mode === runMode}
        onSelect={() => {
          close(true);
          if (mode !== runMode) entry.setDefault('runMode', mode);
        }} />)}
  </QuickPopover>;

  return <QuickSettingsBar compact popover={popover}>
    <QuickTrigger name="provider" label={labels.provider} value={providerLabel} labelWhenUnset open={open?.field === 'provider'}
      onActivate={button => toggle('provider', button)} />
    <QuickTrigger name="mode" label={labels.mode} value={runMode && runModeLabel(runMode)} labelWhenUnset open={open?.field === 'mode'}
      onActivate={button => toggle('mode', button)} />
  </QuickSettingsBar>;
}
