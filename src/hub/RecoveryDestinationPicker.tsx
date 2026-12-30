import { useEffect, useState } from 'react';
import { emitTo, listen } from '@tauri-apps/api/event';
import { useHubTranslation } from './i18n';
import { same } from './runnerConfigContract';
import { RunnerTabContent } from './RunnerTabAppearance';
import { runModeLabel } from './runModeLabel';
import { WorkloadIcon } from './WorkloadIcons';
import { mainWindow, recoveryList, recoveryWatch, workloadActionWindow,
  type Candidate, type RecoveryDestination, type RecoveryList } from './workloadManagement';

function modeIcon(mode: string) {
  switch (mode) {
    case 'task-run': case 'art-run': case 'design-run': case 'subagent-run': return mode;
    case 'direct-run': case 'pure-direct-run': return 'direct-run';
    case 'issue-run': return 'issue_runs';
    default: return 'runner-session';
  }
}

export function useRecoveryDestination(candidate?: Candidate) {
  const { t } = useHubTranslation();
  const [existing, setExisting] = useState(false);
  const [search, setSearch] = useState('');
  const [choice, choose] = useState<RecoveryDestination>();
  const [list, setList] = useState<{ candidate: Candidate; tabs?: RecoveryList['tabs'] }>();
  useEffect(() => {
    if (!existing || !candidate) return;
    const id = crypto.randomUUID();
    let live = true;
    const subscription = listen<RecoveryList>(recoveryList, ({ payload }) => {
      if (live && payload.id === id) setList({ candidate, tabs: payload.tabs });
    }, { target: workloadActionWindow });
    void subscription.then(() => live ? emitTo(mainWindow, recoveryWatch, { id, candidate }) : undefined)
      .catch(() => { if (live) setList({ candidate }); });
    return () => {
      live = false;
      void subscription.then(stop => stop()).catch(() => {});
      void emitTo(mainWindow, recoveryWatch, { id }).catch(() => {});
      setList(undefined);
    };
  }, [candidate, existing]);

  const tabs = list && list.candidate === candidate ? list.tabs : undefined;
  const selected = tabs?.find(row => row.tab === choice?.tab);
  const current = selected && same(selected.connection, choice?.connection);
  const destination = existing && current && !selected.reason ? choice : undefined;
  const query = search.trim().toLocaleLowerCase();
  const rows = tabs?.filter(row => [row.name, row.account, row.productLabel]
    .some(value => value?.toLocaleLowerCase().includes(query)));
  const searchLabel = t('workloads.searchRunner');
  const feedback = !candidate ? t('workloads.chooseCandidate')
    : !tabs ? t(list ? 'workloads.tabDisconnected' : 'workloads.loadingTabs')
    : choice && !current ? t('workloads.tabDisconnected')
    : selected?.reason ? t(selected.reason)
    : !rows?.length && query ? t('workloads.noMatchingTabs')
    : !rows?.some(row => !row.reason) ? t('workloads.noIdleTabs') : undefined;

  return { destination, ready: !existing || !!destination, picker: <section className="recovery-picker">
    <div className="recovery-switch" role="group" aria-label={t('workloads.recoveryDestination')}>
      <button type="button" aria-pressed={!existing} onClick={() => setExisting(false)}>{t('workloads.autoRunner')}</button>
      <button type="button" aria-pressed={existing} onClick={() => setExisting(true)}>{t('workloads.existingRunner')}</button>
    </div>
    {!existing ? <p>{t('workloads.autoRunnerHint')}</p> : <>
      <input type="search" aria-label={searchLabel} placeholder={searchLabel} value={search}
        onChange={event => setSearch(event.target.value)} />
      {feedback && <p role="status">{feedback}</p>}
      {!!rows?.length && <div className="recovery-tabs" role="radiogroup" aria-label={t('workloads.existingRunner')}>
        {rows.map(row => {
          const { tab, connection, mode, account, reason } = row;
          return <label key={tab} data-runner-id={tab}>
            <input type="radio" name="recovery-tab" disabled={!!reason || !connection}
              checked={!!current && selected === row && !reason} onChange={() => connection && choose({ tab, connection })} />
            <span className="recovery-identity" title={row.name}><RunnerTabContent runner={row} context={row.productLabel} /></span>
            <span className="recovery-account">
              {mode && <><WorkloadIcon name={modeIcon(mode)} />{runModeLabel(mode)}</>}
              {account && <span title={account}>{account}</span>}
            </span>
            {reason && <small>{t(reason)}</small>}
          </label>;
        })}
      </div>}
    </>}
  </section>, summary: destination && selected && <span className="recovery-target" title={selected.name}>
    {selected.name}{selected.account && ' · ' + selected.account}
  </span> };
}
