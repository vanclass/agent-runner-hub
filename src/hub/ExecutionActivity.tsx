import { memo, useCallback, useLayoutEffect, useMemo, useReducer, useRef, useSyncExternalStore } from 'react';
import { elapsedSeconds, type ActivitySample, type ActivityStore } from './runnerStructuredActivity';
import { executionTree, type Branch } from './executionTree';
import { t, useHubTranslation } from './i18n';
import { executionText } from './executionText';
import { RoleIcon } from './ExecutionIcons';
import { ActivityResize } from './ActivityResize';
import './executionActivity.css';

type Source = Pick<ActivityStore, 'getSnapshot' | 'subscribe' | 'mount'>;
type Disclosure = { stream: string; primary?: string; open: boolean; closed: Set<string> };
const disclosures = new WeakMap<Source, Disclosure>();

function elapsedClock() {
  const labels = new Set<() => void>();
  let timer: number | undefined;
  const tick = () => labels.forEach(update => update());
  let visible = false;
  function refresh() {
    window.clearInterval(timer);
    if (visible && labels.size) {
      tick();
      timer = window.setInterval(tick, 1000);
    }
  }
  function subscribe(update: () => void) {
    labels.add(update);
    if (labels.size === 1) refresh();
    return () => {
      labels.delete(update);
      if (!labels.size) window.clearInterval(timer);
    };
  }
  function setVisible(next: boolean) {
    if (visible === next) return;
    visible = next;
    refresh();
  }
  return { subscribe, setVisible };
}
const clock = elapsedClock();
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
        stop = clock.subscribe(update);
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

type RowProps = {
  resume?: (sample: ActivitySample) => import('./GroupResumes').ResumeView | undefined;
  version: number;
  branch: Branch; depth: number; expanded?: boolean; toggle?: () => void;
  summary?: { partial: boolean; separate: Branch[] };
};

function Row({ branch, depth, expanded, toggle, summary, version, resume }: RowProps) {
  const { sample, unresolved } = branch;
  const { title: label, identity: id, progress: detail, state, tooltip, subject, tone } = executionText(branch, version);
  const peers = expanded ? undefined : summary?.separate;
  const single = peers?.length === 1 ? peers[0] : undefined;
  const peerText = single && executionText(single, version);
  const peer = peerText ? peerText.tooltip
    : peers?.length ? t('executionActivity.separate', { count: peers.length }) : '';
  const title = [tooltip, unresolved && t('executionActivity.unresolved'),
    summary?.partial && t('executionActivity.partial'), peer].filter(Boolean).join(' · ');
  const group = resume?.(sample);
  const action = group?.action;
  const Tag = toggle && !action ? 'button' : 'div';
  const hint = action && t('executionActivity.resumeGroup', { group: sample.associations.work_group_id });
  return <Tag className="execution-row" title={title} aria-expanded={action ? undefined : expanded}
    onClick={action ? undefined : toggle} style={{ '--depth': depth } as React.CSSProperties} data-child={depth > 0}>
    {toggle && action && <button className="execution-disclosure" aria-label={title}
      aria-expanded={expanded} onClick={toggle} />}
    <svg className="execution-node" aria-hidden="true" viewBox="0 0 14 14">
      {toggle ? <>
        <circle cx="7" cy="7" r="6.25" fill="none" stroke="currentColor" />
        <path d={expanded ? 'M4 7h6' : 'M4 7h6 M7 4v6'} stroke="currentColor" />
      </> : <circle cx="7" cy="7" r="2.5" fill="currentColor" />}
    </svg>
    {expanded && branch.children.length > 0 && <span className="execution-stem" aria-hidden="true" />}
    <RoleIcon kind={sample.kind} subject={subject} />
    <strong>{label}</strong>
    {id && id !== label && <span className="execution-id">{id}</span>}
    {unresolved && <span className="execution-warning">{t('executionActivity.unresolved')}</span>}
    {summary?.partial && <span className="execution-warning">{t('executionActivity.partial')}</span>}
    {detail && <span className="execution-detail">{detail}</span>}
    {peer && <span className="execution-peer" data-status={single?.sample.status} data-tone={peerText?.tone}>{peer}</span>}
    {action && <button type="button" className="execution-resume" title={hint} aria-label={hint}
      disabled={group.disabled} onClick={action}>
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <circle cx="10" cy="10" r="8.5" stroke="currentColor" fill="none" strokeWidth="1.5" />
        <path d="M8 5.8 14.4 10 8 14.2Z" fill="currentColor" />
      </svg>
    </button>}
    {(state || group?.label) && <span className="execution-state" data-status={sample.status}
      title={group?.capacity ? t('executionActivity.capacity') : undefined}
      data-tone={group?.label ? 'transition' : tone}>
      {group?.loading && <span className="execution-spinner" aria-hidden="true" />}
      {group?.label ? t(group.label) : state}
    </span>}
    <Duration sample={sample} />
  </Tag>;
}

export const ExecutionActivity = memo(function ExecutionActivity({ activity, minimized, resume, presentation }: {
  presentation?: import('./runnerControl').RunnerControl['activityPresentation'];
  resume?: RowProps['resume'];
  activity: Source; minimized: boolean;
}) {
  useHubTranslation();
  const snapshot = useSyncExternalStore(activity.subscribe, activity.getSnapshot);
  useLayoutEffect(() => activity.mount(), [activity]);
  const records = snapshot?.records;
  const tree = useMemo(() => records && executionTree(records, presentation), [records, presentation]);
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

  const visible = !!tree?.primary && snapshot?.presenting !== false;
  const list = useRef<HTMLUListElement>(null);
  const showTree = visible && !!snapshot && snapshot.records.size > 1 && view.open;
  useLayoutEffect(() => {
    const element = list.current;
    const panel = element?.parentElement;
    if (!element || !panel) return;
    const align = () => panel.style.setProperty('--scrollbar', `${element.offsetWidth - element.clientWidth}px`);
    align();
    const observer = new ResizeObserver(align);
    observer.observe(element);
    return () => {
      observer.disconnect();
      panel.style.removeProperty('--scrollbar');
    };
  }, [showTree]);
  useLayoutEffect(() => {
    if (!visible) return;
    const sync = () => clock.setVisible(!minimized && !document.hidden);
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => {
      document.removeEventListener('visibilitychange', sync);
      clock.setVisible(false);
    };
  }, [visible, minimized]);

  if (!tree?.primary || !snapshot || !visible) return null;
  const version = snapshot.version;
  function rows(branches: Branch[], depth: number): React.ReactNode {
    return branches.map((branch, index) => {
      const id = branch.sample.activity_id;
      const open = !view.closed.has(id);
      const toggle = branch.children.length ? () => {
        if (open) view.closed.add(id);
        else view.closed.delete(id);
        refresh();
      } : undefined;
      return <li key={id} style={{ '--depth': depth } as React.CSSProperties}
        className={depth > 0 && index < branches.length - 1 ? 'execution-continuing' : undefined}>
        <Row branch={branch} version={version} depth={depth} expanded={toggle && open} toggle={toggle} resume={resume} />
        {toggle && open && <ul>{rows(branch.children, depth + 1)}</ul>}
      </li>;
    });
  }
  const expandable = snapshot.records.size > 1;
  return <section className="execution-activity" aria-label={t('executionActivity.label')}
    style={{ '--levels': Math.max(1, tree.maxDepth) } as React.CSSProperties}>
    {expandable && view.open && <ActivityResize key={JSON.stringify([view.stream, view.primary])} session={activity} />}
    <Row branch={tree.primary} version={version} depth={0} expanded={expandable ? view.open : undefined} resume={resume}
      summary={{ partial: snapshot.coverage !== 'complete', separate: tree.separate }}
      toggle={expandable ? () => { view.open = !view.open; refresh(); } : undefined} />
    {showTree && <ul ref={list} className="execution-tree">
      {rows(tree.primary.children, 1)}
      {rows(tree.others, 0)}
    </ul>}
  </section>;
});
