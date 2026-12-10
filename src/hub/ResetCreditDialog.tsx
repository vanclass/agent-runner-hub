import { useEffect, useRef, useState } from 'react';
import { type AccountUsageOperations } from './AccountUsageOperations';
import type { TrackedAccount } from './HubAccountUsage';
import type { ResetCreditList } from './accountUsageContract';
import { HubDialog } from './HubDialog';
import { exactTime, expiryLabel } from './accountUsageTime';
import { msg, t, tr } from './i18n';

const outcomeLabels = {
  reset: msg('accountUsage.result.reset'),
  alreadyRedeemed: msg('accountUsage.result.alreadyRedeemed'),
  nothingToReset: msg('accountUsage.result.nothingToReset'),
  noCredit: msg('accountUsage.result.noCredit'),
  rejected: msg('accountUsage.result.rejected'),
  failure: msg('accountUsage.result.failure'),
  unknown: msg('accountUsage.result.unknown'),
};

export function ResetCreditDialog({ account, operations, now, load, close }: {
  account: TrackedAccount; operations: AccountUsageOperations; now: number;
  load: Promise<ResetCreditList | undefined>; close: () => void;
}) {
  const [credits, setCredits] = useState<ResetCreditList | null>();
  const [selected, select] = useState<string>();
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<Awaited<ReturnType<AccountUsageOperations['consume']>>>();
  const submitted = useRef(false);
  const dismiss = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    let active = true;
    void load.then(list => {
      if (!active) return;
      setCredits(list ?? null);
      select(list?.entries[0]?.credit_id);
    });
    return () => { active = false; };
  }, [load]);
  useEffect(() => {
    if (result && !pending) dismiss.current?.focus();
  }, [result, pending]);

  const entries = (result ? result.postRefresh?.entries : credits?.entries) ?? [];
  const eligible = !submitted.current && !!selected && operations.canUseCredit(account);
  return <HubDialog className="reset-credit-dialog" title={t('accountUsage.creditTitle', { name: account.account_label })}
    onClose={close} dismissible={!pending} showCloseButton={false}
    initialFocus={() => dismiss.current?.focus()}>
    {credits === undefined && <p role="status">{t('accountUsage.loadingCredits')}</p>}
    {credits === null && <p role="status">{t('accountUsage.listFailed')}</p>}
    {credits && !result && !entries.length && <p role="status">{t('accountUsage.noEntries')}</p>}
    {entries.length > 0 && <fieldset className="reset-credit-options" disabled={pending || !!result}>
      <legend>{t(result?.postRefresh ? 'accountUsage.updatedCredits' : 'accountUsage.chooseCredit')}</legend>
      {entries.map(entry => {
        const expiry = entry.expires_at === null ? undefined : exactTime(entry.expires_at);
        return <label className="reset-credit-option" key={entry.credit_id}>
          {!result && <input type="radio" name="reset-credit" value={entry.credit_id}
            checked={selected === entry.credit_id} onChange={() => select(entry.credit_id)} />}
          <span>
            <strong>{entry.title || entry.credit_id}</strong>
            {entry.description && <span>{entry.description}</span>}
            <small title={expiry && t('accountUsage.expiresAt', { time: expiry })}>
              {expiryLabel(entry.expires_at, entry.expiry_unavailable, now)}
            </small>
          </span>
        </label>;
      })}
    </fieldset>}
    {pending && <p role="status">{t('accountUsage.usingCredit')}</p>}
    {result && <div role="status">
      <p>{tr(outcomeLabels[result.outcome])}</p>
      {result.postRefresh === null && <p>{t('accountUsage.postRefreshFailed')}</p>}
      {result.postRefresh && <p>{t('accountUsage.updatedCount', { count: result.postRefresh.available_reset_credits })}</p>}
    </div>}
    <div className="reset-credit-actions">
      <button ref={dismiss} type="button" disabled={pending} onClick={close}>{t(result ? 'menu.close' : 'accountUsage.cancel')}</button>
      {!result && <button type="button" className="reset-credit-use" disabled={!eligible} onClick={() => {
        if (submitted.current || !selected) return;
        submitted.current = true;
        setPending(true);
        void operations.consume(account, selected).then(setResult).finally(() => setPending(false));
      }}>{t('accountUsage.use')}</button>}
    </div>
  </HubDialog>;
}
