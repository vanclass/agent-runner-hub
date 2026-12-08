import { QuickSettings, QuickProviderOptions, QuickModeOptions, quickProviderLabel, useQuickPopover } from './QuickSettings';
import { isSessionProvider, type ProviderOption, type SessionProvider } from './runnerConfigContract';
import { runModeLabel } from './runModeLabel';
import { runModes } from './runnerWork';
import type { SingleEntry } from './singleEntry';

export function SingleEntryQuickSettings({ entry }: { entry: Pick<SingleEntry, 'defaults' | 'providerOptions' | 'setDefault'> }) {
  const popover = useQuickPopover();
  const { open, close } = popover;
  const { provider, runMode } = entry.defaults;
  const providers = entry.providerOptions?.filter((choice): choice is ProviderOption & { agent_id: SessionProvider } =>
    isSessionProvider(choice.agent_id));
  const providerLabel = quickProviderLabel(providers, provider);

  function selectProvider(value?: SessionProvider) {
    close(true);
    if (value !== provider) entry.setDefault('provider', value);
  }
  function selectMode(value?: string) {
    close(true);
    if (value !== runMode) entry.setDefault('runMode', value);
  }

  const contents = open?.field === 'provider'
    ? <QuickProviderOptions choices={providers} value={provider} label={providerLabel}
      onSelect={choice => selectProvider(choice.agent_id)} onUnset={() => selectProvider()} onCurrent={() => close(true)} />
    : <QuickModeOptions choices={runModes} value={runMode} onSelect={selectMode} onUnset={() => selectMode()} />;

  return <QuickSettings compact popover={popover} panel={{ contents }} values={{
    provider: { value: providerLabel }, mode: { value: runMode && runModeLabel(runMode) },
  }} />;
}
