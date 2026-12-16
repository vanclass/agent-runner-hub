import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { supportsRunMode } from './runnerWork';
import { t } from './i18n';
import { modelCapabilities, optionLabel, type EntryCatalog } from './RunnerOptionCatalogs';
import { defaultsFor, type Decision, type DefaultControl, type Setting } from './startupDefaults';

export function useStartupStars(control: DefaultControl | undefined, root: string | undefined,
  catalog: EntryCatalog, setting: Setting | undefined, provider: string | undefined, panel?: object) {
  const connection = control?.authenticatedConnection;
  const features = control?.snapshot.features;
  const capability = connection && root ? features?.startupDefaults : undefined;
  const defaults = defaultsFor(features?.runnerRoot || root || '');
  useSyncExternalStore(defaults.subscribe, defaults.snapshot);
  const [prompt, choose] = useState<{ panel?: object; decision: Decision }>();
  const agents = [...new Set(catalog.accounts.map(account => account.agent_id))];
  const agent = (provider !== 'none' && provider) || (agents.length === 1 ? agents[0] : undefined);
  const global = setting === 'provider' || setting === 'run_mode';
  const qualified = setting === 'account' || setting === 'model';
  const owners = agent ? [agent] : qualified ? agents : [];
  const required: { setting: Setting; agent_id?: string }[] = [];
  if (setting && global) required.push({ setting });
  else if (setting) for (const agent_id of owners) {
    required.push({ setting, agent_id });
    if (setting !== 'account') required.push({ setting: 'account', agent_id });
    if (setting === 'service_tier') required.push({ setting: 'model', agent_id });
  }
  const supported = (field: Setting) => capability?.version === 1
    && capability.operations.includes('startup_defaults.inspect')
    && (field === 'provider' || field === 'run_mode' ? capability.global_settings : capability.provider_settings).includes(field);
  useEffect(() => {
    if (!control || !setting || !supported(setting)) return;
    // Native completed reads can retire when another request for this feature starts.
    for (const scope of required) {
      if (defaults.busy(scope)) break;
      if (supported(scope.setting) && !defaults.read(scope) && !defaults.error(scope)) {
        void defaults.load(control, scope);
        break;
      }
    }
  });

  const models = setting && supported(setting) && (setting === 'model' || setting === 'reasoning_effort' || setting === 'service_tier')
    ? catalog.models.filter(model => {
      const agent_id = model.account.agent_id;
      if (agent && agent_id !== agent) return false;
      const preference = defaults.read({ setting: 'account', agent_id });
      const accounts = catalog.accounts.filter(a => a.agent_id === agent_id);
      const startup = accounts.find(a => a.profile_name === preference?.saved) ?? accounts[0];
      return preference && startup?.profile_name === model.account.profile_name;
    }) : [];
  const savedPair = agent && defaults.read({ setting: setting === 'reasoning_effort' ? setting : 'model', agent_id: agent })?.saved;
  const savedModels = savedPair && typeof savedPair === 'object' ? modelCapabilities(models, savedPair.model) : [];
  const tuning = savedModels.flatMap(model => {
    const resolved = model.id === 'Latest' && model.effective_id
      ? models.find(candidate => candidate.id === model.effective_id) ?? model : model;
    return setting === 'reasoning_effort' ? resolved.reasoning_efforts : resolved.service_tiers;
  });
  if (setting === 'service_tier' && supported(setting) && agent) tuning.push('default');

  function wrap(key: string, label: string, value: string, owner: string | undefined, option: ReactNode, skip = false) {
    if (!setting || skip) return option;
    const agent_id = owner ?? agent;
    const scope = global ? { setting } : { setting, agent_id };
    const reply = supported(setting) && (global || agent_id) ? defaults.read(scope) : undefined;
    const saved = reply?.saved;
    const selected = (saved && typeof saved === 'object'
      ? setting === 'model' ? saved.model : saved.reasoning_effort : saved) === value;
    const favoriteModel = setting === 'model' && models.find(m => m.id === value && m.account.agent_id === agent_id);
    const unsupported = setting === 'run_mode' && !supportsRunMode(value);
    const eligible = setting === 'run_mode' ? !unsupported && capability?.run_modes.includes(value)
      : setting === 'model' ? !!favoriteModel
      : setting === 'reasoning_effort' || setting === 'service_tier' ? tuning.includes(value) : true;
    const title = unsupported ? t('quick.unsupportedMode') : t(selected ? 'quick.savedDefault' : 'quick.setDefault');
    const enabled = !!reply && capability?.operations.includes('startup_defaults.set') && eligible
      && (global || !!agent_id)
      && !required.some(s => defaults.busy(s));
    const decision = prompt?.decision;
    const asking = decision && prompt.panel === panel && decision.scope.agent_id === agent_id
      && decision.value === value && decision.revision === reply?.revision;
    async function submit(reasoning_effort?: string) {
      if (!control || !enabled || selected || asking && !reasoning_effort || !reply) return;
      choose(undefined);
      const decision = await defaults.change(control, scope, { value, revision: reply.revision,
        ...(reasoning_effort && { reasoning_effort }) });
      if (decision) choose({ panel, decision });
    }
    return <div key={key} className="quick-star-row" data-unsupported-mode={unsupported || undefined}>
      {option}
      <button className="quick-star" type="button" title={title} aria-label={title}
        aria-description={favoriteModel ? optionLabel(favoriteModel) : label}
        aria-pressed={selected} aria-disabled={!enabled} tabIndex={enabled ? 0 : -1} onClick={() => void submit()}>
        {selected ? '★' : '☆'}
      </button>
      {asking && <div className="quick-startup-note" role="group" aria-label={t('config.reasoning')}>
        {t('config.reasoning')}
        {decision.efforts.map(effort => <button key={effort} type="button"
          onClick={event => {
            event.currentTarget.closest('.quick-star-row')?.querySelector<HTMLButtonElement>('.quick-star')?.focus();
            void submit(effort);
          }}>{effort}</button>)}
      </div>}
    </div>;
  }

  const notice = control && capability && required.map(scope => {
    const error = defaults.error(scope);
    return error && <div className="quick-startup-note" key={JSON.stringify(scope)} role="status">
      {error} <button type="button" onClick={() => void defaults.load(control, scope, true)}>
        {t('quick.inspectDefaults')}
      </button>
    </div>;
  });
  const savedMode = setting === 'run_mode' && supported(setting) && defaults.read({ setting })?.saved;
  return { wrap, notice, models, tuning, savedMode };
}
