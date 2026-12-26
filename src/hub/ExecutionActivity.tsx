import { memo, useCallback, useLayoutEffect, useMemo, useReducer, useRef, useSyncExternalStore } from 'react';
import { elapsedSeconds, type ActivitySample, type ActivityStore } from './runnerStructuredActivity';
import { executionTree, type Branch } from './executionTree';
import { i18n, t, useHubTranslation, type MessageKey } from './i18n';
import './executionActivity.css';

type Source = Pick<ActivityStore, 'getSnapshot' | 'subscribe' | 'mount'>;
type Disclosure = { stream: string; primary?: string; open: boolean; closed: Set<string> };
const disclosures = new WeakMap<Source, Disclosure>();

function elapsedClock() {
  const labels = new Set<() => void>();
  let timer: number | undefined;
  const tick = () => labels.forEach(update => update());
  function visibility() {
    window.clearInterval(timer);
    if (!document.hidden) {
      tick();
      timer = window.setInterval(tick, 1000);
    }
  }
  return (update: () => void) => {
    labels.add(update);
    if (labels.size === 1) {
      document.addEventListener('visibilitychange', visibility);
      visibility();
    }
    return () => {
      labels.delete(update);
      if (!labels.size) {
        window.clearInterval(timer);
        document.removeEventListener('visibilitychange', visibility);
      }
    };
  };
}
const subscribeClock = elapsedClock();
// Scroll-clipped rows resume from their receipt basis, without catching up on missed ticks.
const visibleLabels = new Map<Element, (visible: boolean) => void>();
const visibilityObserver = new IntersectionObserver(entries => {
  for (const entry of entries) visibleLabels.get(entry.target)?.(entry.isIntersecting);
});

function Duration({ sample }: { sample: ActivitySample }) {
  const label = useRef<HTMLSpanElement>(null);
  const subscribe = useCallback((update: () => void) => {
    const element = label.current;
    if (!element || !sample.elapsed?.running) return () => {};
    let stop: (() => void) | undefined;
    visibleLabels.set(element, visible => {
      if (visible && !stop) {
        stop = subscribeClock(update);
        update();
      } else if (!visible) {
        stop?.();
        stop = undefined;
      }
    });
    visibilityObserver.observe(element);
    return () => {
      visibilityObserver.unobserve(element);
      visibleLabels.delete(element);
      stop?.();
    };
  }, [sample.elapsed?.running]);
  const seconds = useSyncExternalStore(subscribe,
    () => Math.floor(elapsedSeconds(sample) ?? -1));
  if (seconds < 0) return <span className="execution-time" aria-label={t('executionActivity.unknown')}>—</span>;
  const minutes = Math.floor(seconds / 60);
  const pad = (n: number) => String(n).padStart(2, '0');
  return <span ref={label} className="execution-time">
    {minutes >= 60 && Math.floor(minutes / 60) + ':'}{pad(minutes % 60)}:{pad(seconds % 60)}
  </span>;
}

function RoleIcon({ kind, name }: ActivitySample) {
  const role = name.toLowerCase();
  const path = kind === 'work_group' ? 'M3 4h7l2 3h9v13H3z'
    : role.includes('research') ? 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6'
    : role.includes('review') ? 'M12 2 3 6v6q1 6 9 10 8-4 9-10V6zM8 12l3 3 5-6'
    : role.includes('worker') ? 'M8 6l-6 6 6 6M16 6l6 6-6 6M14 4l-4 16'
    : kind === 'specialist' ? 'M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 21a8 7 0 0 1 16 0'
    : kind === 'operation' ? 'M2 12h5l3-8 4 16 3-8h5'
    : 'M4 5h16v14H4zM8 9l3 3-3 3M14 15h3';
  return <svg className="execution-icon" data-kind={kind} viewBox="0 0 24 24" aria-hidden="true">
    <path d={path} />
  </svg>;
}

function statusText(sample: ActivitySample) {
  const key = ('executionActivity.' + sample.status) as MessageKey;
  const status = i18n.exists(key) ? t(key) : sample.status.replaceAll('_', ' ');
  return sample.settlement === 'unsettled' && sample.status !== 'unsettled'
    ? status + ' · ' + t('executionActivity.unsettled') : status;
}

function identity({ kind, associations }: ActivitySample) {
  if (kind === 'issue' && associations.run_id) return t('executionActivity.issue', { id: associations.run_id });
  if (associations.task_number) return t('executionActivity.task', { id: associations.task_number });
  return '';
}

type RowProps = {
  branch: Branch; depth: number; expanded?: boolean; toggle?: () => void;
  summary?: { partial: boolean; separate: Branch[] };
};

function Row({ branch, depth, expanded, toggle, summary }: RowProps) {
  const { sample, active, unresolved } = branch;
  const { name, detail, status } = sample;
  const id = identity(sample);
  const heading = summary && expanded;
  const label = heading ? t('executionActivity.label') : name || id || t('executionActivity.label');
  const count = t('executionActivity.active', { count: active });
  const state = statusText(sample);
  const peers = summary?.separate;
  const peer = peers?.length === 1 ? peers[0].sample.name + ' · ' + t('executionActivity.running')
    : peers?.length ? t('executionActivity.separate', { count: peers.length }) : '';
  const title = [label, id !== label && id, detail, state, active && count, peer].filter(Boolean).join(' · ');
  const Tag = toggle ? 'button' : 'div';
  return <Tag className="execution-row" title={title} aria-expanded={expanded} onClick={toggle}
    style={{ '--depth': depth } as React.CSSProperties} data-child={depth > 0}>
    <span className="execution-chevron" aria-hidden="true">
      {toggle && <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5">
        <path d={expanded ? 'M2 4l4 4 4-4' : 'M4 2l4 4-4 4'} />
      </svg>}
    </span>
    <RoleIcon {...sample} />
    <strong>{label}</strong>
    {id && id !== label && <span className="execution-id">{id}</span>}
    {unresolved && <span className="execution-warning">{t('executionActivity.unresolved')}</span>}
    {summary?.partial && <span className="execution-warning">{t('executionActivity.partial')}</span>}
    {(summary || branch.children.length > 0) && <span className="execution-count">{count}</span>}
    {!heading && detail && <span className="execution-detail">{detail}</span>}
    {peer && <span className="execution-peer">{peer}</span>}
    <span className="execution-state" data-status={status}>{state}</span>
    <Duration sample={sample} />
  </Tag>;
}

export const ExecutionActivity = memo(function ExecutionActivity({ activity }: { activity: Source }) {
  useHubTranslation();
  const snapshot = useSyncExternalStore(activity.subscribe, activity.getSnapshot);
  useLayoutEffect(() => activity.mount(), [activity]);
  const tree = useMemo(() => snapshot && executionTree(snapshot.records), [snapshot]);
  const [, refresh] = useReducer(n => n + 1, 0);
  const saved = disclosures.get(activity);
  const sameStream = saved && saved.stream === snapshot?.stream;
  const view: Disclosure = {
    stream: snapshot?.stream ?? '',
    primary: tree?.primary?.sample.activity_id,
    open: !!(sameStream && saved.open && saved.primary && snapshot?.records.has(saved.primary)),
    closed: sameStream ? saved.closed : new Set(),
  };

  useLayoutEffect(() => {
    if (!snapshot?.records.size) {
      disclosures.delete(activity);
      return;
    }
    for (const id of view.closed) if (!snapshot.records.has(id)) view.closed.delete(id);
    disclosures.set(activity, view);
  }, [activity, snapshot, view]);

  if (!tree?.primary || !snapshot || snapshot.presenting === false) return null;
  function rows(branches: Branch[], depth: number): React.ReactNode {
    return branches.map(branch => {
      const id = branch.sample.activity_id;
      const open = !view.closed.has(id);
      const toggle = branch.children.length ? () => {
        if (open) view.closed.add(id);
        else view.closed.delete(id);
        refresh();
      } : undefined;
      return <li key={id}>
        <Row branch={branch} depth={depth} expanded={toggle && open} toggle={toggle} />
        {toggle && open && <ul>{rows(branch.children, depth + 1)}</ul>}
      </li>;
    });
  }
  const expandable = snapshot.records.size > 1;
  return <section className="execution-activity" aria-label={t('executionActivity.label')}>
    <Row branch={tree.primary} depth={0} expanded={expandable ? view.open : undefined}
      summary={{ partial: snapshot.coverage !== 'complete', separate: tree.separate }}
      toggle={expandable ? () => { view.open = !view.open; refresh(); } : undefined} />
    {expandable && view.open && <ul className="execution-tree">{rows(tree.roots, 0)}</ul>}
  </section>;
});
