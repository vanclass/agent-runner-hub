import { useState, type ReactNode } from 'react';
import { QuickSettings, QuickOption, QuickProviderOptions, QuickModeOptions,
  quickProviderLabel, quickTierLabel, useQuickPopover } from './QuickSettings';
import { isDirectRunMode, isSessionProvider, same, type ConfigAccount, type SessionProvider } from './runnerConfigContract';
import { DirectRootForm } from './DirectoryInput';
import { t } from './i18n';
import { runModeLabel } from './runModeLabel';
import type { EntryExecution, SingleEntry } from './singleEntry';

export function SingleEntryQuickSettings({ entry }: { entry: SingleEntry }) {
  const popover = useQuickPopover();
  const { open, close } = popover;
  const { provider, runMode, execution } = entry.defaults;
  const { account, modelAccount, model, modelImplied, reasoning, tier, root, target } = execution ?? {};
  const explicitModel = modelImplied ? undefined : model;
  const [directory, setDirectory] = useState('');
  const direct = isDirectRunMode(runMode), field = open?.field;
  const catalog = entry.catalog;
  const providers = catalog.providers.filter((choice): choice is typeof choice & { agent_id: SessionProvider } =>
    isSessionProvider(choice.agent_id));
  const accounts = catalog.accounts.filter(choice => isSessionProvider(choice.agent_id));
  const models = catalog.models.filter(choice => isSessionProvider(choice.account.agent_id));
  const identity = (choice: ConfigAccount) => [quickProviderLabel(providers, choice.agent_id), choice.profile_name].join(' / ');
  const modelKey = (choice: typeof models[number], value?: string) =>
    JSON.stringify([choice.account.agent_id, choice.account.profile_name, choice.id, value]);
  const isModel = (choice: typeof models[number]) => choice.id === model && same(choice.account, modelAccount);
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
    if (field === 'mode') return <QuickModeOptions choices={catalog.modes} value={runMode} onSelect={selectMode} onUnset={() => selectMode()} />;
    if (field === 'account') return [unset(account, () => { close(true); entry.selectAccount(); }),
      ...accounts.map(choice => <QuickOption key={JSON.stringify([choice.agent_id, choice.profile_name])} label={choice.profile_name}
        provider={choice.agent_id} description={quickProviderLabel(providers, choice.agent_id)}
        selected={same(choice, account)} onSelect={() => { close(true); entry.selectAccount(choice); }} />)];
    if (field === 'model') return [unset(explicitModel, () => { close(true); entry.clearModel(); }),
      ...models.map(choice => <QuickOption key={modelKey(choice)} label={choice.id} description={identity(choice.account)}
        selected={!modelImplied && isModel(choice)} onSelect={() => { close(true); entry.selectModelOption(choice); }} />)];
    if (field === 'reasoning' || field === 'fast') {
      const effort = field === 'reasoning', selected = effort ? reasoning : tier;
      return [unset(selected, () => select(effort ? { reasoning: undefined } : { tier: undefined })),
        ...models.flatMap(choice => (effort ? choice.reasoning_efforts : choice.service_tiers).map(value =>
          <QuickOption key={modelKey(choice, value)} label={effort ? value : quickTierLabel(value)}
            description={choice.id + ' / ' + identity(choice.account)} selected={isModel(choice) && selected === value}
            onSelect={() => { close(true); entry.selectModelOption(choice, effort ? { reasoning: value } : { tier: value }); }} />))];
    }
    if (field === 'location') return <>
      {unset(root ?? target, () => select({ root: undefined, target: undefined }))}
      {catalog.targets.map(choice => <QuickOption key={choice.id} label={choice.project || choice.id}
        value={choice.id} selected={choice.id === target} onSelect={() => select({ target: choice.id, root: undefined })} />)}
      {direct ? <DirectRootForm value={directory} onChange={setDirectory}
        onApply={value => select({ root: value, target: undefined })} scope={open} /> : <p>{t('quick.instructionTarget')}</p>}
    </>;
  }

  const catalogMissing = field === 'provider' ? !providers.length : field === 'account' ? !accounts.length
    : field === 'model' ? !models.length : field === 'reasoning' ? !models.some(choice => choice.reasoning_efforts.length)
    : field === 'fast' ? !models.some(choice => choice.service_tiers.length) : field === 'mode' ? !catalog.modes.length
    : field === 'location' ? !catalog.targets.length : false;
  return <QuickSettings labelWhenUnset popover={popover} directRoot={direct}
    onOpen={key => { if (key === 'location') setDirectory(root ?? ''); }}
    panel={{ contents: contents(), incomplete: catalogMissing }}
    fast={{ menu: true, tier, blocked: false }}
    values={{
      provider: { value: providerLabel }, account: { value: account?.profile_name },
      model: { value: explicitModel }, reasoning: { value: reasoning },
      mode: { value: runMode && runModeLabel(runMode) },
      location: { value: root ?? (catalog.targets.find(choice => choice.id === target)?.project || target) },
    }} />;
}
