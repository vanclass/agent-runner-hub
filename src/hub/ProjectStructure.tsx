import { useEffect, useState } from 'react';
import { errorText, useHubTranslation } from './i18n';
import { DiagnosticDetails, Review } from './ProjectDiagnostic';
import { managementRequest, type Json, type SettingsView, type UserAction } from './projectManagement';
import { asRecord } from './projectManagementResults';

type Input = Extract<UserAction, { kind: 'input' }>;
type Edit = (method: string, params: Record<string, unknown>) => void;
const paths = [
  ['shared', 'project.shared'],
  ['retain', 'project.retain'],
  ['adapt', 'project.adapt'],
] as const;

export function StructureInput({ action, promote, disabled, edit, initial, remember }: {
  action: Input; promote: boolean; disabled: boolean; edit: Edit;
  initial?: string; remember: (text: string) => void;
}) {
  const { t } = useHubTranslation();
  const [values, set] = useState<Record<string, string>>(() => initial ? JSON.parse(initial) : {});
  function update(key: string, text: string) {
    const next = { ...values, [key]: text };
    set(next);
    remember(JSON.stringify(next));
  }
  const lists = paths.filter(([key]) => action.path_lists?.includes(key) && !(promote && key === 'retain'));
  return <form className="management-input structure-input" onSubmit={event => {
    event.preventDefault();
    const value = { child: promote ? null : values.child,
      ...Object.fromEntries(lists.map(([key]) => [key, (values[key] ?? '').split('\n').map(s => s.trim()).filter(Boolean)])) };
    edit(action.continuation, { value });
  }}>
    <strong>{t('project.structure')}</strong>
    {promote ? <p>{t('project.promote')}</p> : <label>{t('project.child')}
      <input required disabled={disabled} value={values.child ?? ''} onChange={e => update('child', e.target.value)} />
    </label>}
    <small>{t('project.onePath')}</small>
    {lists.map(([key, label]) => <label key={key}>{t(label)}
      <textarea disabled={disabled} value={values[key] ?? ''} onChange={e => update(key, e.target.value)} />
    </label>)}
    <button type="submit" disabled={disabled}>{t('project.review')}</button>
  </form>;
}

type Accounts = { agent_id: string | null; profiles: string[]; preferred?: string; warnings?: Json };
function loadAccounts() {
  return managementRequest<Accounts>('settings.migration_accounts');
}
export type AccountRequest = ReturnType<typeof loadAccounts>;

export function StructureReview({ view, methods, accounts, disabled, edit }: {
  view: SettingsView; methods: string[]; accounts: Map<string, AccountRequest>; disabled: boolean; edit: Edit;
}) {
  const { t, tr } = useHubTranslation();
  const plan = asRecord(asRecord(view.review).structure);
  const dependencies = asRecord(plan.dependencies);
  const execution = view.execution;
  const apply = view.entries.find(row => row.id === 'apply');
  const required = execution?.account_required;
  const supported = !!view.review_id && execution?.review_id === view.review_id &&
    execution.continuation === 'settings.apply' && methods.includes('settings.apply') &&
    (required === false || (required && execution.accounts_method === 'settings.migration_accounts' &&
      methods.includes(execution.accounts_method)));
  const [response, setResponse] = useState<Awaited<AccountRequest>>();
  const [error, setError] = useState<ReturnType<typeof errorText>>();
  const [profile, select] = useState('');
  const [retry, reload] = useState(0);
  const reviewKey = JSON.stringify([view.workerId, view.draft_id, view.review_id]);
  const needsAccounts = supported && required && apply?.enabled;
  useEffect(() => {
    if (!needsAccounts) return;
    let active = true;
    const pending = accounts.get(reviewKey) ?? loadAccounts();
    accounts.set(reviewKey, pending);
    pending.then(reply => { if (active) setResponse(reply); },
      reason => { if (active) setError(errorText(reason)); });
    return () => { active = false; };
  }, [accounts, reviewKey, needsAccounts, retry]);
  const catalog = response?.result;
  const account = required && catalog?.agent_id && catalog.profiles.includes(profile)
    ? { agent_id: catalog.agent_id, profile_name: profile } : undefined;
  const local = Object.entries(asRecord(plan.local));
  const mappings = [...Object.entries(asRecord(plan.directories)), ...Object.entries(asRecord(plan.tracked)),
    ...local.map(([path, data]) => [path, asRecord(data).target])];
  return <section className="management-review structure-review">
    <h3>{t('project.structure')} · {String(plan.project)}</h3>
    {plan.warnings && <div role="alert"><Review value={plan.warnings} /></div>}
    <table className="review-comparison">
      <caption>{t('project.moves')} ({mappings.length})</caption>
      <thead><tr><th scope="col">{t('project.originalPath')}</th>
        <th scope="col">{t('project.destinationPath')}</th></tr></thead>
      <tbody>
        <tr><td><strong><Review value={plan.source} /></strong></td><td><strong><Review value={plan.destination} /></strong></td></tr>
        {mappings.map(([path, to], index) => <tr key={index}>
          <td><Review value={path} /></td><td><Review value={to} /></td>
        </tr>)}
      </tbody>
    </table>
    <p>{t('project.reviewFields.branch')} · {String(plan.mode)} / {String(plan.branch)} @ {String(plan.base)}</p>
    <h4>{t('project.retain')}</h4><Review value={plan.retained} />
    <h4>{t('project.shared')}</h4><Review value={asRecord(plan.selection).shared} />
    <h4>{t('project.dependencies')}</h4><Review value={dependencies.literal} />
    {local.map(([name, data]) => {
      const { changes, target, package: pkg } = asRecord(data);
      return (changes || pkg) && <div key={name}>{String(target)} · {String(pkg ?? '')}<Review value={changes} /></div>;
    })}
    <h4>{t('project.agentScope')}</h4><Review value={dependencies.semantic} />
    <details><summary>{t('project.reviewFields.details')}</summary>
      <Review value={plan} />
    </details>
    {!supported ? <p role="alert">{t('project.unsupportedConversion')}</p>
      : !required ? <p>{t('project.noAgent')}</p> : <>
        <p>{t('project.migrationAccount')} · {catalog?.agent_id} · {execution?.conflict_role}</p>
        {catalog?.warnings && <Review value={catalog.warnings} />}
        {response?.diagnostic && <DiagnosticDetails diagnostic={response.diagnostic} />}
        {error && <p role="alert">{tr(error)}</p>}
        {needsAccounts && (catalog?.profiles.length ? <label>{t('project.migrationAccount')}
          <select value={profile} disabled={disabled} onChange={event => select(event.target.value)}>
            <option value="" disabled>—</option>
            {catalog.profiles.map(name => <option key={name}>{name}</option>)}
          </select></label> : response || error ? <div>{t('project.noAccounts')}
          <button disabled={disabled} onClick={() => {
            accounts.delete(reviewKey);
            setResponse(undefined);
            setError(undefined);
            reload(value => value + 1);
          }}>{t('project.loadAccounts')}</button></div> : <p role="status">{t('project.working')}</p>)}
      </>}
    {apply && <div data-entry-id={apply.id}><button disabled={disabled || !apply.enabled || !supported || (required && !account)}
      onClick={() => edit('settings.apply', { review_id: view.review_id, ...(account && { account }) })}>
      {apply.label}</button></div>}
  </section>;
}
