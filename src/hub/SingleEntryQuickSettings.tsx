import { useEffect, useState, type ReactNode } from 'react';
import { QuickSettings, QuickOption, QuickProviderOptions, QuickModeOptions, QuickModelOptions, QuickReasoningOptions,
  quickProviderLabel, useQuickPopover } from './QuickSettings';
import { isDirectRunMode, isSessionProvider, same, type ProviderOption, type SessionProvider } from './runnerConfigContract';
import { DirectRootForm } from './DirectoryInput';
import { t } from './i18n';
import { runModeLabel } from './runModeLabel';
import { runModes } from './runnerWork';
import type { EntryExecution, SingleEntry } from './singleEntry';

export function SingleEntryQuickSettings({ entry }: { entry: SingleEntry }) {
  const popover = useQuickPopover();
  const { open, close } = popover;
  const { provider, runMode, execution } = entry.defaults;
  const { account, model, reasoning, tier, root } = execution ?? {};
  const [directory, setDirectory] = useState('');
  const direct = isDirectRunMode(runMode), field = open?.field;
  const config = entry.catalogConfig;
  const accounts = provider && config?.destination({ agent_id: provider });
  const models = account && config?.destination({ account });
  const advertised = models?.models?.find(choice => choice.id === model);
  const catalog = field === 'account' ? accounts : field === 'model' || field === 'reasoning' || field === 'fast' ? models : undefined;
  useEffect(() => {
    if (catalog && !catalog.error) void catalog.load();
    else if (model && models && !models.error) void models.load();
  });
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

  function select(patch: Partial<EntryExecution>) {
    close(true);
    entry.setExecution(patch);
  }
  const unset = (value: unknown, onSelect: () => void) =>
    <QuickOption key="" label={t('quick.unset')} value="" selected={value === undefined} onSelect={onSelect} />;
  function contents(): ReactNode {
    if (field === 'provider') return <QuickProviderOptions choices={providers} value={provider} label={providerLabel}
      onSelect={choice => selectProvider(choice.agent_id)} onUnset={() => selectProvider()} onCurrent={() => close(true)} />;
    if (field === 'mode') return <QuickModeOptions choices={runModes} value={runMode} onSelect={selectMode} onUnset={() => selectMode()} />;
    if (field === 'account') return [unset(account, () => select({ account: undefined })),
      ...accounts?.accounts?.map(choice => <QuickOption key={choice.profile_name} label={choice.profile_name}
        selected={same(choice, account)} onSelect={() => select({ account: choice })} />) ?? []];
    if (field === 'model') return <>{unset(model, () => select({ model: undefined, reasoning: undefined, tier: undefined }))}
      <QuickModelOptions models={models?.models ?? []} value={model} supported onSelect={choice => select({ model: choice.id,
        reasoning: reasoning && choice.reasoning_efforts.includes(reasoning) ? reasoning : undefined,
        tier: tier && choice.service_tiers.includes(tier) ? tier : undefined })} /></>;
    if (field === 'reasoning') return <>{unset(reasoning, () => select({ reasoning: undefined }))}
      {advertised && <QuickReasoningOptions model={advertised} value={reasoning} supported onSelect={value => select({ reasoning: value })} />}</>;
    if (field === 'fast') return [unset(tier, () => select({ tier: undefined })),
      ...(['default', 'fast'] as const).filter(value => advertised?.service_tiers.includes(value))
        .map(value => <QuickOption key={value} label={t(value === 'fast' ? 'quick.fastActive' : 'quick.defaultTier')}
          selected={value === tier} onSelect={() => select({ tier: value })} />)];
    if (field === 'location') return direct ? <>{unset(root, () => select({ root: undefined }))}
      <DirectRootForm value={directory} onChange={setDirectory} onApply={value => select({ root: value })} scope={open} /></>
      : <p>{t('quick.instructionTarget')}</p>;
  }

  const catalogMissing = field === 'account' ? !accounts?.accounts?.length
    : field === 'model' ? !models?.models?.length : !advertised;
  return <QuickSettings labelWhenUnset popover={popover} directRoot={direct}
    onOpen={key => { if (key === 'location') setDirectory(root ?? ''); }}
    panel={{ contents: contents(), error: catalog?.error || undefined,
      loading: catalog?.loading || field === 'provider' && config?.providersRefreshing,
      incomplete: field === 'provider' ? !providers : !!catalog && catalogMissing }}
    fast={{ menu: true, model: advertised, tier, blocked: !model, reason: !model ? t('fields.model') : undefined }}
    values={{
      provider: { value: providerLabel }, account: { value: account?.profile_name, unavailable: !provider },
      model: { value: model, unavailable: !account }, reasoning: { value: reasoning, unavailable: !model },
      mode: { value: runMode && runModeLabel(runMode) }, location: { value: direct ? root : undefined },
    }} />;
}
