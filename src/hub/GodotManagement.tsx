import { useContext, useEffect, useRef, useState } from 'react';
import { useHubTranslation } from './i18n';
import { GodotContext, useEngineAction, type Action, type Godot, type Origin, type Product } from './useGodot';
import './godot.css';

type Session = ReturnType<typeof useEngineAction>;
type Run = (action: Action, confirmation?: NonNullable<Session['review']>['confirmation']) => void;

function Activity({ session, run }: { session: Session; run: Run }) {
  const { t } = useHubTranslation();
  const { godot: { log, busy }, error, status, review } = session;
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (review) dialog.current?.showModal();
    else dialog.current?.close();
  }, [review]);
  const target = review && ('engine' in review.confirmation ? review.confirmation.engine : review.confirmation);
  return <>
    <dialog className="hub-dialog engine-review" ref={dialog} aria-label={t('godot.confirm')}
      onCancel={event => { event.preventDefault(); event.stopPropagation(); run({ operation: 'cancel' }); }}>
      {target && review && <>
        <h2>{t(`godot.${target.operation}`)}</h2>
        <strong>{[target.tag, target.edition].filter(Boolean).join(' · ')}</strong>
        <p>{target.path}</p>
        {target.clears_default && <p role="alert">{t('godot.clears')}</p>}
        <div className="engine-actions">
          <button autoFocus onClick={() => run({ operation: 'cancel' })}>{t('godot.cancel')}</button>
          <button data-engine-confirm onClick={() => run(review.action, review.confirmation)}>
            {t(`godot.${target.operation}`)}
          </button>
        </div>
      </>}
    </dialog>
    {busy ? <p role="status" className="engine-progress">{t(`godot.${busy}`)} · {t('godot.loading')}…</p>
      : error ? <p role="alert">{error}</p>
      : status && <p role="status">{t(status === 'existing' ? 'godot.existing'
        : status === 'cancelled' ? 'godot.cancelled' : 'godot.done')}</p>}
    {!!log.length && <details className="engine-log">
      <summary>{t('godot.log')}</summary>
      <pre>{log.join('\n')}</pre>
    </details>}
  </>;
}

function AddEngine({ godot, run }: { godot: Godot; run: Run }) {
  const { t } = useHubTranslation();
  const [tag, setTag] = useState('');
  const [edition, setEdition] = useState('standard');
  const [path, setPath] = useState('');
  const { catalog } = godot;
  const release = catalog?.tags.includes(tag) ? tag : catalog?.tags[0];
  return <div className="engine-add">
    <h3>{t('godot.add')}</h3>
    <div className="engine-actions">
      {catalog && <>
        <select aria-label={t('godot.version')} value={release} onChange={e => setTag(e.target.value)}>
          {catalog.tags.map(value => <option key={value}>{value}</option>)}
        </select>
        <select aria-label={t('godot.edition')} value={edition} onChange={e => setEdition(e.target.value)}>
          {Object.entries(catalog.editions).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
        <button data-engine-install className="engine-primary"
          onClick={() => run({ operation: 'install', tag: release, edition })}>{t('godot.install')}</button>
      </>}
      <button data-engine-catalog onClick={() => run({ operation: 'catalog', refresh: true })}>
        {t(catalog ? 'godot.refresh' : 'godot.catalog')}
      </button>
    </div>
    {catalog?.stale && <p>{t('godot.stale')}</p>}
    <div className="engine-actions">
      <input data-engine-path aria-label={t('godot.executable')} placeholder={t('godot.executable')}
        value={path} onChange={event => setPath(event.target.value)} />
      <button disabled={!path.trim()} data-engine-register
        onClick={() => run({ operation: 'register', path })}>{t('godot.register')}</button>
    </div>
  </div>;
}

const templateStatus = {
  missing: 'godot.templateStatus.missing',
  installed: 'godot.templateStatus.installed',
  changed: 'godot.templateStatus.changed',
  shared: 'godot.templateStatus.shared',
  independent: 'godot.templateStatus.independent',
  conflict: 'godot.templateStatus.conflict',
  unverified: 'godot.templateStatus.unverified',
} as const;

export function GodotManagement({ godot }: { godot: Godot }) {
  const { t } = useHubTranslation();
  const session = useEngineAction(godot);
  const [key, setKey] = useState('');
  const [path, setPath] = useState<string>();
  const data = godot.inventory;
  const current = data?.engines.find(item => item.key === data.default);
  const selected = data?.engines.find(item => item.key === key) ?? current ?? data?.engines[0];
  const templates = selected?.templates;
  const action = templates?.action;
  const label = (item: NonNullable<typeof selected>) => item.tag + ' · ' + data?.editions[item.edition];
  const run: Run = async (action, confirmation) => {
    const result = await session.run(action, confirmation);
    if (!result) return;
    if (result.key) setKey(result.key);
    if (result.status === 'success' && ['move', 'keep'].includes(action.operation)) setPath(undefined);
  };
  useEffect(() => { if (!data) run({ operation: 'view' }); }, []);
  const destination = path ?? data?.root ?? '';
  return <section className="management-content engine-management" aria-busy={!!godot.busy}>
    <Activity session={session} run={run} />
    <fieldset disabled={!!godot.busy}>
      <div className="engine-actions">
        <label htmlFor="engine-root">{t('godot.root')}</label>
        <input id="engine-root" value={destination} onChange={event => setPath(event.target.value)} />
        <button data-engine-refresh onClick={() => { setPath(undefined); run({ operation: 'view' }); }}>
          {t('godot.refresh')}
        </button>
      </div>
      {data && <>
        <div className="engine-actions">
          {(['keep', 'move'] as const).map(operation => <button key={operation} data-engine-action={operation}
            disabled={!destination.trim() || destination === data.root}
            onClick={() => run({ operation, path: destination })}>{t(`godot.${operation}`)}</button>)}
        </div>
        <div className="engine-actions engine-default">
          <strong>{t('godot.current')}</strong>
          <span title={current?.executable}>{current ? label(current) : t('godot.none')}</span>
          <button data-engine-action="default" disabled={!selected || selected === current}
            onClick={() => selected && run({ operation: 'default', key: selected.key })}>{t('godot.default')}</button>
        </div>
        <div className="engine-columns">
          <div>
            {data.engines.map(item => <button key={item.key} className="engine-item"
              aria-pressed={selected === item} title={item.executable} onClick={() => setKey(item.key)}>
              <strong>{label(item)}</strong>
              <small>{t(item.external ? 'godot.external' : 'godot.managed')}
                {current === item ? ' · ' + t('godot.current') : ''}</small>
            </button>)}
            {selected && <button className="engine-remove" data-engine-action={selected.removal}
              onClick={() => run({ operation: selected.removal, key: selected.key })}>{t(`godot.${selected.removal}`)}</button>}
            <AddEngine godot={godot} run={run} />
          </div>
          <div className="engine-details">
            <h2>{t('godot.details')}</h2>
            {selected ? <>
              <strong>{label(selected)}</strong>
              <p>{selected.version}</p>
              <p>{selected.executable}</p>
              {templates && <>
                <h3>{t('godot.templates')} {templates.version}</h3>
                <p data-template-status={templates.status}>
                  {templateStatus[templates.status] ? t(templateStatus[templates.status]) : templates.status}
                </p>
                {templates.path && <p>{templates.path}</p>}
                {action && action.key === selected.key &&
                  (action.operation === 'install_templates' || action.operation === 'delete_templates') &&
                  <button data-engine-action={action.operation}
                    onClick={() => run({ operation: action.operation, key: selected.key })}>
                    {t(action.operation === 'install_templates' ? 'godot.install_templates' : 'godot.delete_templates')}
                  </button>}
              </>}
              <div className="engine-actions">
                {(['open', 'reinstall'] as const).filter(action => selected.actions.includes(action)).map(operation =>
                  <button key={operation} onClick={() => run({ operation, key: selected.key })}>{t(`godot.${operation}`)}</button>)}
              </div>
            </> : <p>{t('godot.empty')}</p>}
          </div>
        </div>
      </>}
    </fieldset>
  </section>;
}

type EngineFields = { view: Origin; disabled: boolean; selected: (ids: string[]) => void };
const engineFields = ['version', 'edition'].map(name => 'component.Godot.Engine.Requirement.option.' + name);

export function ProductEngine({ active, ...props }: EngineFields & { active: boolean }) {
  const godot = useContext(GodotContext);
  const { view } = props;
  if (!active || !godot || view.closed || view.review || view.user_action ||
      !engineFields.every(id => view.entries.some(row => row.id === id && row.kind !== 'disabled'))) return null;
  return <EnginePicker key={view.interaction_id} godot={godot} {...props} />;
}

function EnginePicker({ godot, view, disabled, selected }: EngineFields & { godot: Godot }) {
  const { t } = useHubTranslation();
  const session = useEngineAction(godot, view);
  const [engine, setEngine] = useState<Product>();
  const dialog = useRef<HTMLDialogElement>(null);
  const run: Run = async (action, confirmation) => {
    const result = await session.run(action, confirmation);
    if (result?.engine) setEngine(result.engine);
    if (result?.selected) selected(engineFields);
    if (result?.selected || result?.status === 'cancelled' || action.operation === 'cancel') dialog.current?.close();
  };
  return <div className="engine-product">
    <button type="button" data-engine-choose disabled={disabled}
      onClick={() => { dialog.current?.showModal(); run({ operation: 'view' }); }}>{t('godot.choose')}</button>
    <dialog ref={dialog} className="hub-dialog engine-picker" aria-label={t('godot.choose')}
      onCancel={event => { event.preventDefault(); if (!godot.busy) run({ operation: 'cancel' }); }}>
      <h2>{t('godot.choose')}</h2>
      <Activity session={session} run={run} />
      <fieldset disabled={disabled || !!godot.busy}>
        {engine && <>
          <p>{[engine.tag, engine.edition, t(`godot.${engine.status as 'missing' | 'installed' | 'incomplete' | 'unavailable'}`)]
            .filter(Boolean).join(' · ')}</p>
          {engine.status === 'missing' && <button data-engine-required onClick={() => run({ operation: 'required' })}>
            {t('godot.required')}</button>}
          {engine.choices.map(item => <button key={item.key} className="engine-item"
            aria-pressed={item.tag === engine.tag && item.edition === engine.edition}
            onClick={() => run({ operation: 'select', key: item.key })}>
            {t('godot.select')} · {item.tag} · {item.edition}</button>)}
          <AddEngine godot={godot} run={run} />
        </>}
        <div className="engine-actions">
          <button onClick={() => run({ operation: 'view' })}>{t('godot.refresh')}</button>
          <button data-engine-cancel onClick={() => run({ operation: 'cancel' })}>{t('godot.cancel')}</button>
        </div>
      </fieldset>
    </dialog>
  </div>;
}
