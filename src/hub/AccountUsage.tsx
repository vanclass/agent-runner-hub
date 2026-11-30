import { useEffect, useId, useReducer, useRef, useState, useSyncExternalStore } from 'react';
import type { HubAccountUsage, TrackedAccount } from './HubAccountUsage';
import { i18n, t, useHubTranslation } from './i18n';
import './accountUsage.css';

type UsageStore = Pick<HubAccountUsage, 'subscribe' | 'getSnapshot' | 'remove'>;
type Observations = TrackedAccount['observations'];

const quotas = [
  { percent: 'five_hour_remaining_percent', reset: 'five_hour_resets_at', label: 'accountUsage.fiveHour' },
  { percent: 'weekly_remaining_percent', reset: 'weekly_resets_at', label: 'accountUsage.weekly' },
] as const;

function formatTime(timestamp: number) {
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? undefined : date.toLocaleString(i18n.language);
}

function observedTooltip(measurement: NonNullable<Observations[keyof Observations]>) {
  const time = formatTime(measurement.observed_at_unix_us / 1000);
  return time ? t('accountUsage.lastObserved', { time }) : undefined;
}

function quotaReset(reset: Observations['five_hour_resets_at']) {
  return typeof reset?.value === 'number' ? reset.value * 1000 : undefined;
}

function quotaColor(decimal: string, percent: number) {
  // At the boundaries, the numeric conversion can round across the threshold.
  if (percent === 20 || percent === 40) {
    const significant = decimal.split(/[eE]/, 1)[0].replace(/\D/g, '').replace(/^0+|0+$/g, '');
    if (significant > String(percent / 10)) return percent === 40 ? 'green' : 'yellow';
  }
  return percent > 40 ? 'green' : percent > 20 ? 'yellow' : 'red';
}

function AccountQuota({ quota, observations, now }: {
  quota: typeof quotas[number]; observations: Observations; now: number;
}) {
  const measurement = observations[quota.percent];
  if (typeof measurement?.value !== 'string') return null;
  const percent = Number(measurement.value);
  const reset = observations[quota.reset];
  const deadline = quotaReset(reset);
  const awaiting = deadline !== undefined && deadline <= now && measurement.observed_at_unix_us / 1000 < deadline;
  const resetTime = deadline === undefined ? undefined : formatTime(deadline);
  const resetObserved = reset && formatTime(reset.observed_at_unix_us / 1000);
  const tooltip = [
    observedTooltip(measurement),
    resetTime && t('accountUsage.resetsAt', { time: resetTime }),
    resetTime && resetObserved && reset?.observed_at_unix_us !== measurement.observed_at_unix_us
      && t('accountUsage.resetObserved', { time: resetObserved }),
  ].filter(Boolean).join('\n');
  const label = t(quota.label);
  const value = percent === 0 && !/[1-9]/.test(measurement.value.split(/[eE]/, 1)[0])
    ? '0%' : `${measurement.value}%`;
  const status = awaiting ? t('accountUsage.awaitingUpdate') : undefined;
  return <div className="account-usage-quota" data-color={quotaColor(measurement.value, percent)} title={tooltip || undefined}>
    <div className="account-usage-value"><span>{label}</span><span>{value}</span></div>
    <div className="account-usage-meter" data-awaiting={awaiting}
      role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}
      aria-valuetext={status ? `${value} · ${status}` : value} aria-description={tooltip || undefined}>
      <div style={{ width: `${percent}%` }} />
    </div>
    {status && <div className="account-usage-awaiting">{status}</div>}
  </div>;
}

function AccountRow({ account, store, now, onRemoved }: {
  account: TrackedAccount; store: UsageStore; now: number; onRemoved: () => void;
}) {
  const [failed, setFailed] = useState(false);
  const { observations } = account;
  const credits = observations.available_reset_credits;
  const balance = observations.account_credit_balance;
  return <li className="account-usage-account">
    <div className="account-usage-account-heading">
      <span title={account.account_label}>{account.account_label}</span>
      <button type="button" className="account-usage-remove" title={t('accountUsage.remove')}
        aria-label={t('accountUsage.removeNamed', { name: account.account_label })}
        onClick={event => {
          const focused = event.currentTarget === document.activeElement;
          if (!store.remove(account.agent_id, account.profile_name)) setFailed(true);
          else if (focused) onRemoved();
        }}>
        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
          <path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7" />
        </svg>
      </button>
    </div>
    {quotas.map(quota => <AccountQuota key={quota.percent} quota={quota} observations={observations} now={now} />)}
    {typeof credits?.value === 'number' && credits.value > 0 &&
      <div className="account-usage-value" title={observedTooltip(credits)}>
        <span>{t('accountUsage.resetCredits')}</span><span>{credits.value.toLocaleString(i18n.language)}</span>
      </div>}
    {typeof balance?.value === 'string' && /[1-9]/.test(balance.value.split(/[eE]/, 1)[0]) &&
      <div className="account-usage-value" title={observedTooltip(balance)}>
        <span>{t('accountUsage.balance')}</span><span>{balance.value}</span>
      </div>}
    {failed && <p className="account-usage-error" role="alert">{t('accountUsage.removeFailed')}</p>}
  </li>;
}

function providerName(id: string) {
  return id === 'codex' ? 'Codex' : id === 'claude' ? 'Claude' : id;
}

export function AccountUsage({ store }: { store: UsageStore }) {
  useHubTranslation();
  const accounts = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const [expanded, setExpanded] = useState(true);
  const [, refresh] = useReducer((version: number) => version + 1, 0);
  const heading = useRef<HTMLButtonElement>(null);
  const bodyId = useId();
  const headingId = useId();
  const groups = new Map<string, TrackedAccount[]>();
  const now = Date.now();
  let nextReset = Infinity;
  for (const account of accounts) {
    const group = groups.get(account.agent_id);
    if (group) group.push(account);
    else groups.set(account.agent_id, [account]);
    for (const quota of quotas) {
      const deadline = quotaReset(account.observations[quota.reset]);
      if (typeof account.observations[quota.percent]?.value === 'string' && deadline !== undefined && deadline > now)
        nextReset = Math.min(nextReset, deadline);
    }
  }
  useEffect(() => {
    if (!expanded || !Number.isFinite(nextReset)) return;
    let timer: number;
    function schedule() {
      const remaining = nextReset - Date.now();
      if (remaining <= 0) refresh();
      else timer = window.setTimeout(schedule, Math.min(Math.ceil(remaining), 2 ** 31 - 1));
    }
    schedule();
    return () => window.clearTimeout(timer);
  }, [expanded, nextReset]);

  return <section className="account-usage" aria-labelledby={headingId}>
    <h2><button type="button" ref={heading} id={headingId} aria-expanded={expanded} aria-controls={bodyId}
      onClick={() => setExpanded(value => !value)}>
      <span>{t('accountUsage.title')}</span>
      <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5">
        <path d="m3 4.5 3 3 3-3" />
      </svg>
    </button></h2>
    <div id={bodyId} className="account-usage-body" hidden={!expanded}>
      {accounts.length === 0 ? <p className="account-usage-empty">{t('accountUsage.empty')}</p>
        : [...groups].map(([id, group]) => <div key={id} className="account-usage-provider">
          <h3>{providerName(id)}</h3>
          <ul>{group.map(account => <AccountRow key={account.profile_name} account={account} store={store} now={now}
            onRemoved={() => heading.current?.focus()} />)}</ul>
        </div>)}
    </div>
  </section>;
}
