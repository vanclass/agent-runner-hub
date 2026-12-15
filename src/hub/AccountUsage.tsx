import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { useHubDragCursor } from './useHubDragCursor';
import { type HubAccountUsage, type TrackedAccount, usageKey } from './HubAccountUsage';
import type { AccountUsageOperations } from './AccountUsageOperations';
import { type UsageQuota, usageQuotas } from './AccountQuotaResets';
import { ResetCreditDialog } from './ResetCreditDialog';
import type { SidebarGroupRegistration } from './SidebarGroup';
import { i18n, msg, t, tr, useHubTranslation } from './i18n';
import { expiryLabel, remainingTime, exactTime } from './accountUsageTime';
import { ProviderIcon, providerName } from './ProviderIcon';
import { usagePresentation, type UsageOrder } from './accountUsageOrder';
import { useAccountUsageDrag } from './useAccountUsageDrag';
import './accountUsage.css';

type UsageStore = Pick<HubAccountUsage, 'subscribe' | 'getSnapshot' | 'remove'>;
type Observations = TrackedAccount['observations'];
const refreshLabels = {
  refreshing: msg('accountUsage.refreshing'),
  refreshNeeded: msg('accountUsage.refreshNeeded'),
  refreshFailed: msg('accountUsage.refreshFailed'),
};

function quotaColor(decimal: string, percent: number) {
  // At the boundaries, the numeric conversion can round across the threshold.
  if (percent === 20 || percent === 40) {
    const significant = decimal.split(/[eE]/, 1)[0].replace(/\D/g, '').replace(/^0+|0+$/g, '');
    if (significant > String(percent / 10)) return percent === 40 ? 'green' : 'yellow';
  }
  return percent > 40 ? 'green' : percent > 20 ? 'yellow' : 'red';
}

function UsageTime({ text, title }: { text: string; title?: string }) {
  return <span className="account-usage-time" title={title}>
    <span aria-hidden="true">{' \u00b7 '}</span>{text}
  </span>;
}

function AccountQuota({ quota, observations, deadline, now }: {
  quota: UsageQuota; observations: Observations; deadline?: number; now: number;
}) {
  const measurement = observations[quota.percent];
  if (typeof measurement?.value !== 'string') return null;
  const percent = Number(measurement.value);
  const resetTime = deadline === undefined ? undefined : exactTime(deadline);
  const title = resetTime ? t('accountUsage.resetsAt', { time: resetTime }) : undefined;
  const label = t(quota.label);
  const value = percent === 0 && !/[1-9]/.test(measurement.value.split(/[eE]/, 1)[0])
    ? '0%' : `${measurement.value}%`;
  return <div className="account-usage-quota" data-color={quotaColor(measurement.value, percent)} title={title}>
    <div className="account-usage-value">
      <span className="account-usage-label">{label}</span>
      {deadline !== undefined && <UsageTime text={remainingTime(deadline, now)} />}
      <span className="account-usage-number">{value}</span>
    </div>
    <div className="account-usage-meter" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100}
      aria-valuenow={percent} aria-valuetext={value} aria-description={title}>
      <div style={{ width: `${percent}%` }} />
    </div>
  </div>;
}

function balanceLabel(value: string) {
  if (!/[1-9]/.test(value.split(/[eE]/, 1)[0])) return undefined;
  const format = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 2 });
  return Number(value) < 0.01 ? `<${format.format(0.01)}` : format.format(Number(value));
}

function Grip() {
  return <svg className="usage-grip" aria-hidden="true" width="9" height="14" viewBox="0 0 9 14">
    <path stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" d="M2 3h0m5 0h0M2 7h0m5 0h0M2 11h0m5 0h0" />
  </svg>;
}

function AccountRow({ account, index, ordering, store, operations, now, onRemoved, openCredits }: {
  index: number; ordering: ReturnType<typeof useAccountUsageDrag>;
  account: TrackedAccount; store: UsageStore; operations: AccountUsageOperations; now: number;
  onRemoved: () => void; openCredits: (account: TrackedAccount, invoker: HTMLButtonElement) => void;
}) {
  const { observations, account_label: name } = account;
  const credits = observations.available_reset_credits?.value;
  const expiry = observations.nearest_reset_credit_expires_at?.value;
  const expiryTime = typeof expiry === 'number' ? exactTime(expiry) : undefined;
  const nonExpiring = expiry === null && observations.reset_credit_expiry_unavailable?.value === false;
  const balance = observations.account_credit_balance?.value;
  const formattedBalance = typeof balance === 'string' ? balanceLabel(balance) : undefined;
  const status = operations.refreshStatus(account, now);
  return <li className="account-usage-account" {...ordering.item(index, account.agent_id)}>
    <div className="account-usage-account-heading" onPointerDown={event => ordering.start(event, account.agent_id)}>
      <Grip />
      <span className="account-usage-name" title={name}>{name}</span>
      {status && <span className="account-usage-status" role="status" data-state={status}>
        {tr(refreshLabels[status])}
      </span>}
      <div className="account-usage-actions">
        <button type="button" className="account-usage-refresh" title={t('accountUsage.refresh')}
          aria-label={t('accountUsage.refreshNamed', { name })} aria-disabled={status === 'refreshing'}
          disabled={!operations.canRefresh(account)}
          onClick={() => { void operations.refresh(account); }}>
          <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
            <path d="M20 4v6h-6M4 20v-6h6M20 10A8 8 0 0 0 6 6l-2 2m16 8-2 2a8 8 0 0 1-14-4" />
          </svg>
        </button>
        <button type="button" className="account-usage-remove" title={t('accountUsage.remove')}
          aria-label={t('accountUsage.removeNamed', { name })}
          onClick={event => {
            const focused = event.currentTarget === document.activeElement;
            if (store.remove(account) && focused) onRemoved();
          }}>
          <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
            <path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7" />
          </svg>
        </button>
      </div>
    </div>
    {usageQuotas.map(quota => <AccountQuota key={quota.percent} quota={quota} observations={observations}
      deadline={operations.quotaResetTime(account, quota)} now={now} />)}
    {typeof credits === 'number' && credits > 0 &&
      <div className="account-usage-value account-usage-credits">
        <span className="account-usage-label">
          {t('accountUsage.resetCredits')} {credits.toLocaleString(i18n.language)}
        </span>
        <UsageTime text={expiryLabel(typeof expiry === 'number' ? expiry : null, !nonExpiring, now)}
          title={expiryTime && t('accountUsage.expiresAt', { time: expiryTime })} />
        {operations.canUseCredit(account) && <button type="button" className="account-usage-use reset-credit-use"
          onClick={event => openCredits(account, event.currentTarget)}>{t('accountUsage.use')}</button>}
      </div>}
    {formattedBalance !== undefined &&
      <div className="account-usage-value">
        <span>{t('accountUsage.balance')}</span><span className="account-usage-number">{formattedBalance}</span>
      </div>}
  </li>;
}

type OrderProps = { order?: UsageOrder; saveOrder: (order: UsageOrder) => void };

export function useAccountUsageGroup(store: UsageStore, operations: AccountUsageOperations,
  order: UsageOrder | undefined, saveOrder: OrderProps['saveOrder']): SidebarGroupRegistration | null {
  const getVisibility = useCallback(() => store.getSnapshot().length > 0, [store]);
  const visible = useSyncExternalStore(store.subscribe, getVisibility);
  if (!visible) return null;
  return {
    id: 'account-usage',
    title: t('accountUsage.title'),
    content: ({ expanded, restoreFocus }) =>
      <AccountUsage order={order} saveOrder={saveOrder} store={store} operations={operations} expanded={expanded} restoreFocus={restoreFocus} />,
  };
}

function AccountUsage({ store, operations, expanded, restoreFocus, order, saveOrder }: OrderProps & {
  store: UsageStore; operations: AccountUsageOperations; expanded: boolean; restoreFocus: (groupRemains: boolean) => void;
}) {
  useHubTranslation();
  const accounts = useSyncExternalStore(store.subscribe, store.getSnapshot);
  useSyncExternalStore(operations.subscribe, operations.getSnapshot);
  const [, tickClock] = useState(Date.now);
  const now = Date.now();
  const [dialog, setDialog] = useState<{
    account: TrackedAccount; invoker: HTMLButtonElement; load: ReturnType<AccountUsageOperations['list']>;
  }>();
  const { groups, move } = usagePresentation(accounts, order);
  const ordering = useAccountUsageDrag(JSON.stringify(accounts.map(usageKey)), expanded,
    (provider, from, to) => saveOrder(move(provider, from, to)));
  const { drag, slot } = ordering;
  const insertion = slot && <div aria-hidden="true" className="runner-drop-space" data-same-list
    style={{ top: slot.top, height: slot.height }} />;
  useEffect(() => {
    if (!expanded) return;
    const tick = () => tickClock(Date.now());
    tick();
    const timer = window.setInterval(tick, 60_000);
    return () => window.clearInterval(timer);
  }, [expanded]);

  const host = useHubDragCursor<HTMLDivElement>('data-usage-cursor', drag ? (slot ? 'grabbing' : 'not-allowed') : undefined);
  return <><div ref={host} className="usage-groups" {...ordering.events} data-moving={drag && (slot ? 'move' : 'invalid')}>
    {groups.map(([id, group], index) => <div key={id} className="account-usage-provider"
      data-provider={id} {...ordering.item(index)}>
      <h3 onPointerDown={event => ordering.start(event)}>
        <Grip /><ProviderIcon provider={id} />{providerName(id) ?? id}
      </h3>
      <ul>{group.map((account, row) => <AccountRow key={usageKey(account)} account={account}
        index={row} ordering={ordering} store={store} operations={operations}
        now={now} onRemoved={() => restoreFocus(store.getSnapshot().length > 0)}
        openCredits={(target, invoker) => {
          if (!dialog) setDialog({ account: target, invoker, load: operations.list(target) });
        }} />)}
        {ordering.provider === id && insertion}
      </ul>
    </div>)}
    {ordering.provider === undefined && insertion}
  </div>
    {drag && <div className="runner-drag-preview usage-preview" aria-hidden="true"
      style={{ left: drag.left, top: drag.top, width: drag.width }}>
      <Grip /><span>{drag.label}</span>
    </div>}
    {dialog && <ResetCreditDialog {...dialog} operations={operations} now={now} close={() => {
      setDialog(undefined);
      requestAnimationFrame(() => {
        if (dialog.invoker.isConnected) dialog.invoker.focus();
        else restoreFocus(store.getSnapshot().length > 0);
      });
    }} />}
  </>;
}
