import { useState } from 'react';
import { WorkloadIcon } from './WorkloadIcons';
import { agentDisplayName } from './runnerConfigContract';
import { HubContextMenu, type ContextMenuAnchor } from './HubContextMenu';
import { useHubTranslation, type MessageKey } from './i18n';
import type { PresentedWorkload } from './WorkloadInventoryList';
import { kindLabels, kinds, statusLabels, supportsScope,
  type Catalog, type WorkloadCatalog, type Destination, type DiscoveryFilter, type Kind, type Target } from './workloadManagement';

const discoveryLabels: Record<DiscoveryFilter, MessageKey> = {
  history: 'workloads.allHistory', recover: 'workloads.recoveryCandidates', reissue: 'workloads.reissueCandidates',
  settle: 'workloads.forcePublishCandidates', cleanup: 'workloads.cleanupTargets',
};
const filters: DiscoveryFilter[] = ['history', 'recover', 'reissue', 'settle', 'cleanup'];

const statusGroups = [
  { key: 'classification', label: 'workloads.classification', read: (row: PresentedWorkload) => row.classification },
  { key: 'eligibility', label: 'workloads.actionEligibility', read: (row: PresentedWorkload) => row.eligibility },
  { key: 'reservation', label: 'workloads.cleanupReservation', read: (row: PresentedWorkload) => row.reservation?.state },
] as const;
const statusValue = (group: string, state: string) => `${group}:${state}`;

export function filterWorkloadRows(rows: PresentedWorkload[], { status, search }: { status: string; search: string }, language: string) {
  const statuses = statusGroups.map(({ key, label, read }) => ({
    key, label, read, states: [...new Set(rows.map(read).filter((state): state is string => !!state))],
  })).filter(group => group.states.length > 0);
  const active = statuses.find(group => group.states.some(state => statusValue(group.key, state) === status));
  const query = search.trim().toLocaleLowerCase(language);
  const visible = rows.filter(row => {
    const state = active?.read(row);
    return (!active || (!!state && statusValue(active.key, state) === status)) &&
      (!query || [row.title, row.identity, row.inventory?.title, row.candidate?.title, row.tag, row.origin?.project,
        row.facts.project, row.facts.product, row.facts.concepts, row.facts.domain, row.facts.execution,
        row.facts.operation, row.facts.stage].some(value => value?.toLocaleLowerCase(language).includes(query)));
  });
  return { statuses, activeStatus: active ? status : '', visible };
}

export function useWorkloadDiscovery(connection: WorkloadCatalog | undefined) {
  const [selection, setSelection] = useState<{ kind: Kind; filter: DiscoveryFilter; status: string }>(
    { kind: 'direct-run', filter: 'history', status: '' });
  const [projectIndex, setProjectIndex] = useState(0);
  const [roleIndex, setRoleIndex] = useState(0);
  const [search, setSearch] = useState('');
  const availableKinds = connection ? kinds.filter(kind => connection.catalog.kinds.some(item => item.kind === kind)) : kinds;
  const kind = availableKinds.includes(selection.kind) ? selection.kind : availableKinds[0] ?? selection.kind;
  const supports = (filter: DiscoveryFilter, kind: Kind) => {
    if (filter === 'history') return true;
    if (!supportsScope(filter, kind)) return false;
    if (filter === 'cleanup') return !connection || !!connection.catalog.kinds.find(item => item.kind === kind)?.cleanup;
    return !connection || connection.methods.includes('actions.discover');
  };
  const availableFilters = filters.filter(filter => supports(filter, kind));
  const filter = availableFilters.includes(selection.filter) ? selection.filter : 'history';

  const setStatus = (status: string) => setSelection(previous => ({ ...previous, status }));
  const choose = (next: Pick<typeof selection, 'kind' | 'filter'>) => setSelection({ ...next, status: '' });
  function navigate({ page }: Destination) {
    if (!page) return;
    const next = page === 'manage' || page === 'export' ? 'history' : page;
    setSelection(previous => {
      if (previous.filter === next) return previous;
      return { filter: next, status: '', kind: supportsScope(page, previous.kind) ? previous.kind
        : next === 'reissue' ? 'issue_runs' : next === 'settle' ? 'task-run' : 'direct-run' };
    });
  }

  return { kind, filter, projectIndex, roleIndex, status: selection.status, search, availableKinds, availableFilters, navigate, setStatus, setSearch,
    chooseKind: (next: Kind) => choose({ kind: next, filter: supports(filter, next) ? filter : 'history' }),
    chooseFilter: (filter: DiscoveryFilter) => choose({ kind, filter }),
    chooseProject: (index: number) => { setProjectIndex(index); setStatus(''); },
    chooseRole: (index: number) => { setRoleIndex(index); setStatus(''); },
  };
}

export function WorkloadKinds({ kind, options, choose }: { kind: Kind; options: readonly Kind[]; choose: (kind: Kind) => void }) {
  const { t } = useHubTranslation();
  const groups: Kind[][] = [
    ['direct-run', 'task-run', 'issue_runs', 'subagent-run'],
    ['design-run', 'art-run'],
    ['runner-session'],
  ];
  return <nav className="workload-scopes" aria-label={t('workloads.scopes')}>
    {groups.map(group => group.filter(item => options.includes(item))).filter(group => group.length)
      .map(group => <div key={group[0]}>
        {group.map(item => <button key={item} type="button" aria-current={item === kind}
          title={t(kindLabels[item])} aria-label={t(kindLabels[item])}
          onClick={() => choose(item)}><WorkloadIcon name={item} /><span>{t(kindLabels[item])}</span></button>)}
      </div>)}
  </nav>;
}

export function WorkloadCleanup({ bulk, cancel, onCleanup, onCancel }: {
  bulk: boolean; cancel: boolean; onCleanup: (policy: 'default' | 'extended') => void; onCancel: () => void;
}) {
  const { t } = useHubTranslation();
  const [anchor, setAnchor] = useState<ContextMenuAnchor>();
  if (!bulk && !cancel) return null;
  const label = t('workloads.cleanupMenu');
  return <>
    <button type="button" aria-label={label} title={label} aria-haspopup="menu" aria-expanded={!!anchor}
      onClick={event => {
        const invoker = event.currentTarget;
        const bounds = invoker.getBoundingClientRect();
        setAnchor({ invoker, x: bounds.left, y: bounds.bottom });
      }}><WorkloadIcon name="delete" />{label}<WorkloadIcon name="expand" /></button>
    {anchor && <HubContextMenu anchor={anchor} label={label} onDismiss={() => setAnchor(undefined)} groups={[
      bulk ? [
        { id: 'scope', label: t('workloads.cleanScope'), icon: <WorkloadIcon name="delete" />, select: () => onCleanup('default') },
        { id: 'extended', label: t('workloads.cleanExtended'), icon: <WorkloadIcon name="delete" />, select: () => onCleanup('extended') },
      ] : [],
      cancel ? [{ id: 'cancel', label: t('workloads.cancelProject'), icon: <WorkloadIcon name="cancel" />, select: onCancel }] : [],
    ]} />}
  </>;
}

type FilterProps = {
  discovery: Pick<ReturnType<typeof useWorkloadDiscovery>, 'kind' | 'filter' | 'availableFilters' | 'projectIndex' |
    'roleIndex' | 'search' | 'chooseFilter' | 'chooseProject' | 'chooseRole' | 'setStatus' | 'setSearch'>;
  projects?: Target[];
  roles?: Catalog['roles'];
  statuses: ReturnType<typeof filterWorkloadRows>['statuses'];
  activeStatus: string;
  refreshing: boolean;
  refresh: () => void;
  children: React.ReactNode;
};

export function WorkloadFilters({ discovery, projects, roles, statuses, activeStatus, refreshing, refresh, children }: FilterProps) {
  const { t } = useHubTranslation();
  const { kind, filter, availableFilters, projectIndex, roleIndex, search,
    chooseFilter, chooseProject, chooseRole, setStatus, setSearch } = discovery;
  return <div className="workload-toolbar">
    <div className="workload-filters">
      <select aria-label={t('workloads.discovery')} value={filter} onChange={event => chooseFilter(event.target.value as DiscoveryFilter)}>
        {availableFilters.map(item => <option key={item} value={item}>{t(discoveryLabels[item])}</option>)}
      </select>
      {kind === 'task-run' && <select aria-label={t('workloads.project')} disabled={!projects?.length}
        value={projectIndex} onChange={event => chooseProject(Number(event.target.value))}>
        {!projects?.length && <option value={0}>{t('workloads.project')}</option>}
        {projects?.map((project, index) => <option key={index} value={index}>
          {project.owner === 'Workspace' ? t('project.workspace') : project.project}
        </option>)}
      </select>}
      {kind === 'subagent-run' && <select aria-label={t('workloads.role')} disabled={!roles?.length}
        value={roleIndex} onChange={event => chooseRole(Number(event.target.value))}>
        {!roles?.length && <option value={0}>{t('workloads.role')}</option>}
        {roles?.map((role, index) => <option key={role.role_id} value={index}>
          {agentDisplayName(role.role_id, role.name)}
        </option>)}
      </select>}
      <select aria-label={t('workloads.status')} disabled={!statuses.length} value={activeStatus}
        onChange={event => setStatus(event.target.value)}>
        <option value="">{t('workloads.allStatuses')}</option>
        {statuses.map(({ key, label, states }) => <optgroup key={key} label={t(label)}>
          {states.map(state => <option key={state} value={statusValue(key, state)}>
            {Object.hasOwn(statusLabels, state) ? t(statusLabels[state]) : state}
          </option>)}
        </optgroup>)}
      </select>
    </div>
    <input type="search" aria-label={t('workloads.search')} placeholder={t('workloads.search')} value={search}
      onChange={event => setSearch(event.target.value)} />
    <div className="workload-tools">
      <button type="button" onClick={refresh} disabled={refreshing} aria-label={t('workloads.refresh')}
        title={t('workloads.refresh')}><WorkloadIcon name="refresh" /></button>
      {children}
    </div>
  </div>;
}
