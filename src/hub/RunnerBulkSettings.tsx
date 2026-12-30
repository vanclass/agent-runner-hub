import { useState, useSyncExternalStore } from 'react';
import { HubDialog } from './HubDialog';
import { errorText, msg, t, tr, type HubText } from './i18n';
import { providerName } from './ProviderIcon';
import { quickModelOptions } from './QuickSettings';
import { modelCapabilities, modelLabel } from './RunnerOptionCatalogs';
import { isSessionProvider, same, type ConfigDesired, type SettingKey } from './runnerConfigContract';
import { nextModel } from './runnerConfigDefaults';
import type { RunnerSessions } from './RunnerSessions';
import './runnerBulkSettings.css';

export type SettingsSource = Pick<RunnerSessions, 'settingsSessions' | 'subscribe' | 'revision'>;
type Session = ReturnType<SettingsSource['settingsSessions']>[number];
type Picks = { model: string; reasoning: string; fast: string };
const unchanged: Picks = { model: '', reasoning: '', fast: '' };

function changes({ model, reasoning, fast }: Picks): ConfigDesired {
  return {
    ...(model || reasoning ? { model: {
      ...(model && { id: model }), ...(reasoning && { reasoning_effort: reasoning }),
    } } : {}),
    ...(fast && { service_tier: fast }),
  };
}

function providerOf(session: Session) {
  return session.control.config.observedAgentId ?? session.tabView.provider;
}

function targets(sessions: Session[], provider: string, desired: ConfigDesired) {
  let standby = 0;
  return sessions.filter(session => providerOf(session) === provider).map(session => {
    const { config, snapshot } = session.control;
    const { tuningAccount, settings, pendingSettings } = config;
    const name = session.view.id ? session.view.name : t('bulk.standby', { index: ++standby });
    const account = settings?.account?.profile_name ?? session.tabView.accountIdentity?.profile_name ?? '—';
    const models = quickModelOptions(config.quickSettingsCatalog, provider, tuningAccount);
    const next = snapshot.observation ? nextModel(snapshot.observation) : config.actual?.next_execution?.model;
    const id = desired.model?.id ?? pendingSettings.model?.id ?? settings?.model?.id;
    const options = id ? modelCapabilities(models, id, next?.id) : models;
    const keys = config.settingKeys(desired);
    const blocked = (key: SettingKey) => {
      const access = session.actions.setting(key);
      return access.reason || (access.application === 'unavailable' ? msg('assignment.unavailable') : '');
    };
    function exclusion(): HubText {
      const reason = keys.map(blocked).find(Boolean);
      if (reason) return reason;
      if (!keys.length && blocked('model') && blocked('reasoning_effort') && blocked('service_tier'))
        return blocked('model');
      if (!tuningAccount || tuningAccount.agent_id !== provider || config.observedAgentId !== provider
        || config.reservedProvider && config.reservedProvider !== provider) return msg('assignment.unavailable');
      if (keys.length && !options.some(option =>
        (!desired.model?.reasoning_effort || option.reasoning_efforts.includes(desired.model.reasoning_effort))
        && (!desired.service_tier || option.service_tiers.includes(desired.service_tier))))
        return config.loadingOptions ? msg('quick.connecting') : msg('bulk.unsupported');
      return '';
    }
    const current = () => config.observedAgentId === provider && same(tuningAccount, config.tuningAccount)
      && (!config.reservedProvider || config.reservedProvider === provider);
    return { session, name, account, models, current, excluded: exclusion() };
  });
}

type Target = ReturnType<typeof targets>[number];
type Batch = { rows: Target[]; results?: HubText[] };

async function apply(target: Target, provider: string, desired: ConfigDesired): Promise<HubText> {
  if (target.excluded) return '';
  const { quick } = target.session;
  try {
    const change = await quick.change(desired, provider, undefined, target.current);
    const application = change?.application;
    if (!change?.failure && application?.verification === 'verified'
      && application.result?.apply_status === 'applied') return '';
    return quick.detail || msg('config.receiptUnknown');
  } catch (error) {
    return errorText(error);
  }
}

export function RunnerBulkSettings({ settingsSessions, subscribe, revision, onClose }: SettingsSource & {
  onClose: () => void;
}) {
  useSyncExternalStore(subscribe, () => revision(null));
  const [filter, setFilter] = useState('');
  const [picks, setPicks] = useState(unchanged);
  const [batch, setBatch] = useState<Batch>();
  const sessions = batch ? batch.rows.map(row => row.session) : settingsSessions();
  const providers = [...new Set(sessions.map(providerOf).filter(isSessionProvider))];
  const provider = filter || providers[0] || '';
  const desired = changes(picks);
  const rows = batch?.rows ?? targets(sessions, provider, desired);
  const models = rows.flatMap(row => row.models);
  const ids = new Set(models.map(option => option.id));
  const efforts = new Set(models.flatMap(option => option.reasoning_efforts));
  const count = rows.filter(row => !row.excluded).length;
  const skip = rows.length - count;
  const results = batch?.results;
  const failed = results?.filter(Boolean).length ?? 0;
  const busy = !!batch && !results;
  const available = count > 0 && !!Object.keys(desired).length;

  async function submit() {
    if (batch || !available) return;
    const captured = targets(settingsSessions(), provider, desired);
    if (!captured.some(target => !target.excluded)) return;
    setBatch({ rows: captured });
    const results = await Promise.all(captured.map(target => apply(target, provider, desired)));
    setBatch({ rows: captured, results });
  }

  function field(key: keyof Picks, label: string, values: Set<string>, display = (value: string) => value) {
    const value = picks[key];
    return <label>{label}
      <select disabled={!!batch} value={value} onChange={event => {
        setFilter(provider);
        setPicks({ ...picks, [key]: event.target.value });
      }}>
        <option value="">{t('bulk.unchanged')}</option>
        {value && !values.has(value) && <option disabled value={value}>{value}</option>}
        {[...values].map(id => <option key={id} value={id}>{display(id)}</option>)}
      </select>
    </label>;
  }

  return <HubDialog className="bulk-settings" title={t('bulk.title')} onClose={onClose}
    showCloseButton={false} dismissible={!busy} initialFocus={dialog => dialog.querySelector('select')?.focus()}>
    <div className="bulk-fields">
      <label>{t('quick.provider')}
        <select disabled={!!batch || !providers.length} value={provider} onChange={event => {
          setFilter(event.target.value);
          setPicks(unchanged);
        }}>
          {!provider && <option value="">{t('bulk.empty')}</option>}
          {[...new Set([...providers, ...provider ? [provider] : []])].map(id =>
            <option key={id} value={id}>{providerName(id) ?? id}</option>)}
        </select>
      </label>
      {field('model', t('fields.model'), ids, id => modelLabel(models, id, provider) ?? id)}
      {field('reasoning', t('config.reasoning'), efforts)}
      {field('fast', t('quick.fastMode'), new Set(['fast', 'default']),
        id => t(id === 'fast' ? 'bulk.on' : 'bulk.off'))}
    </div>
    <details>
      <summary><span role="status">{results ? t('bulk.result', { ok: count - failed, failed, skip })
        : busy ? t('bulk.pending', { count }) : t('bulk.summary', { apply: count, skip })}</span></summary>
      <ul>{rows.map(({ name, account, excluded }, index) => {
        const failure = results?.[index];
        return <li key={index}>
          <div><strong>{name}</strong> · {account}</div>
          <span className={failure ? 'runner-error' : undefined}>
            {t(excluded ? 'bulk.excluded' : failure ? 'bulk.failure' : results ? 'bulk.success' : 'bulk.eligible')}
          </span>
          {(excluded || failure) && <small>{tr(excluded || failure)}</small>}
        </li>;
      })}</ul>
    </details>
    <footer>
      <button disabled={busy} onClick={onClose}>{t(results ? 'menu.close' : 'menu.cancel')}</button>
      {!results && <button className="bulk-apply" disabled={busy || !available}
        onClick={() => void submit()}>{t('bulk.apply', { count })}</button>}
    </footer>
  </HubDialog>;
}
