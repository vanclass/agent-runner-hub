import { useEffect, useMemo, useRef, useState } from 'react';
import type { Diagnostic } from './projectManagement';
import {
  candidateKey, discarded, discoverWorkloadActions, identityKey, workloadDiagnostic, workloadResult,
  type Action, type Candidates, type DiscoveryFilter, type Inventory, type Kind, type Scope, type Target, type WorkloadCatalog, type WorkloadChange,
} from './workloadManagement';

type Observation = Inventory | Candidates;
type Entry<T> = { value?: T; issue?: Diagnostic };
type Discovery = { scope: Scope; source: Action | 'export' | 'cleanup' };
type Pending = { changes: WorkloadChange[]; repeat?: boolean };

function indexInventory(value: Observation | undefined) {
  return new Map((value && 'bulk_cleanup' in value ? value.rows : []).map(row => [identityKey(row.workload), row]));
}

function projectChange(observation: Observation, source: Discovery['source'], change: WorkloadChange): Observation {
  if ('diagnostics' in observation) {
    const rows = observation.rows.filter(row => change.kind === 'candidate'
      ? source !== change.action || candidateKey(row) !== change.key
      : (change.kind !== 'removed' && change.kind !== 'discarded') || !row.workload || !change.identities.has(identityKey(row.workload)));
    return rows.length === observation.rows.length ? observation : { ...observation, rows };
  }
  if (change.kind === 'discarded') {
    const { remaining_count, unresolved } = change.result;
    return { ...observation, rows: observation.rows.map(row => {
      if (!change.identities.has(identityKey(row.workload))) return row;
      // A receipt cannot grant retry until inventory confirms current actions and reservations.
      return { ...row, deletion_state: 'deletion_incomplete', remaining_count, unresolved,
        reservation: null, actions: [], retry_available: false };
    }) };
  }
  if (change.kind === 'removed') {
    const rows = observation.rows.filter(row => !change.identities.has(identityKey(row.workload)));
    return rows.length === observation.rows.length ? observation : { ...observation, rows };
  }
  if (change.kind === 'tag' && observation.rows.some(row => identityKey(row.workload) === change.identity)) {
    return { ...observation, rows: observation.rows.map(row => identityKey(row.workload) === change.identity
      ? { ...row, tag: change.tag } : row) };
  }
  return observation;
}

function reconcile(cached: Inventory, observed: Inventory): Inventory {
  const rows = indexInventory(cached);
  const fresh = indexInventory(observed);
  for (const [id, row] of rows) {
    if (discarded(row) && !fresh.has(id)) {
      if (observed.complete) rows.delete(id);
      else rows.set(id, { ...row, retry_available: false, actions: [] });
    }
  }
  for (const [id, row] of fresh) {
    const prior = rows.get(id);
    if (discarded(row) || discarded(prior)) rows.set(id, row);
    else if (prior) rows.set(id, {
      ...prior,
      last_used: row.last_used === undefined ? prior.last_used : row.last_used,
      display: row.display === undefined ? prior.display : row.display,
    });
  }
  return { ...cached, rows: [...rows.values()] };
}

export function useWorkloadInventory(catalog: WorkloadCatalog | undefined, filter: DiscoveryFilter, kind: Kind,
  projectIndex: number, roleIndex: number, opening: number,
  onInventory: (scope: Scope, value: Inventory) => void) {
  const [entries, setEntries] = useState(new Map<string, Entry<Observation>>());
  const [projects, setProjects] = useState<Entry<Target[]>>({});
  const projectsLoading = useRef(false);
  const pending = useRef(new Map<string, Pending>());
  const project = projects.value?.[projectIndex];
  const role = catalog?.catalog.roles[roleIndex];
  const scope: Scope | undefined = kind === 'task-run' ? project && { kind, project }
    : kind === 'subagent-run' ? role && { kind, role_id: role.role_id } : { kind };
  const view = filter === 'cleanup' ? 'cleanup' : 'export';
  const action = filter === 'history' || filter === 'cleanup' ? undefined : filter;
  const source = action ?? view;
  const key = scope && JSON.stringify({ scope, source } satisfies Discovery);
  const entry = key ? entries.get(key) : undefined;
  const historyKey = scope && JSON.stringify({ scope, source: 'export' } satisfies Discovery);
  const cleanupKey = scope && JSON.stringify({ scope, source: 'cleanup' } satisfies Discovery);
  const records = useMemo(() => ({
    history: indexInventory(historyKey ? entries.get(historyKey)?.value : undefined),
    cleanup: indexInventory(cleanupKey ? entries.get(cleanupKey)?.value : undefined),
  }), [entries, historyKey, cleanupKey]);

  function loadProjects() {
    if (projectsLoading.current) return;
    projectsLoading.current = true;
    void workloadResult<{ projects: Target[] }>('projects').then(
      result => setProjects({ value: result.projects }),
      error => setProjects({ issue: workloadDiagnostic(error) }),
    ).finally(() => { projectsLoading.current = false; });
  }

  function load(requestKey: string, selection: Scope, source: Discovery['source']) {
    const action = source === 'export' || source === 'cleanup' ? undefined : source;
    if (!action) {
      // The two views share deletion state. Only the latest observation can change it.
      const other = source === 'export' ? 'cleanup' : 'export';
      pending.current.delete(JSON.stringify({ scope: selection, source: other }));
    }
    if (pending.current.has(requestKey)) return;
    const request: Pending = { changes: [] };
    pending.current.set(requestKey, request);
    const result = action ? discoverWorkloadActions(selection, action) : workloadResult<Inventory>('inventory', { scope: selection, view: source });
    void result.then(result => {
      if (pending.current.get(requestKey) !== request) return;
      if (request.repeat) return;
      const value = request.changes.reduce((value, change) => projectChange(value, source, change), result);
      if ('diagnostics' in value) {
        setEntries(previous => new Map(previous).set(requestKey, { value }));
        return;
      }
      const rows = indexInventory(value);
      const observed = { ...value, rows: [...rows.values()] };
      onInventory(selection, observed);
      const discardedIds = new Set(observed.rows.filter(discarded).map(row => identityKey(row.workload)));
      for (const [key, pendingRequest] of pending.current) {
        const discovery = JSON.parse(key) as Discovery;
        if (discovery.source === 'cleanup' || discovery.source === 'export') continue;
        pendingRequest.changes.push({ kind: 'removed', identities: discardedIds });
      }
      setEntries(previous => {
        const next = new Map(previous);
        for (const [key, entry] of previous) {
          if (!entry.value || key === requestKey) continue;
          const cached = entry.value;
          if ('diagnostics' in cached) {
            const value = projectChange(cached, source, { kind: 'removed', identities: discardedIds });
            if (value !== cached) next.set(key, { ...entry, value });
          } else if (JSON.stringify(JSON.parse(key).scope) === JSON.stringify(selection)) {
            next.set(key, { ...entry, value: reconcile(cached, observed) });
          }
        }
        const prior = previous.get(requestKey)?.value;
        if (!observed.complete && prior && 'bulk_cleanup' in prior) {
          const missing = prior.rows.filter(row => discarded(row) && !rows.has(identityKey(row.workload)));
          const retained = missing.map(row => ({ ...row, retry_available: false, actions: [] }));
          return next.set(requestKey, { value: { ...observed, rows: [...observed.rows, ...retained] } });
        }
        return next.set(requestKey, { value: observed });
      });
    }, error => {
      if (pending.current.get(requestKey) !== request) return;
      setEntries(previous => new Map(previous).set(requestKey,
        { value: previous.get(requestKey)?.value, issue: workloadDiagnostic(error) }));
    }).finally(() => {
      if (pending.current.get(requestKey) !== request) return;
      pending.current.delete(requestKey);
      if (request.repeat) load(requestKey, selection, source);
    });
  }

  useEffect(() => {
    if (catalog && kind === 'task-run' && !projects.value && !projects.issue) loadProjects();
  }, [catalog, kind, projects]);

  useEffect(() => {
    if (catalog && key && scope && (!action || !entry)) load(key, scope, source);
  }, [catalog, key, opening]);

  function refresh() {
    if (kind === 'task-run' && !projects.value) loadProjects();
    else if (key && scope) {
      pending.current.delete(key);
      load(key, scope, source);
    }
  }

  function apply(change: WorkloadChange) {
    if (change.kind === 'reconcile') {
      const selection = change.scope;
      const view = source === 'cleanup' && JSON.stringify(selection) === JSON.stringify(scope) ? 'cleanup' : 'export';
      const requestKey = JSON.stringify({ scope: selection, source: view });
      const current = pending.current.get(requestKey);
      if (current) current.repeat = true;
      else load(requestKey, selection, view);
      return;
    }
    // A refresh that started before the receipt must also reflect that receipt.
    for (const request of pending.current.values()) request.changes.push(change);
    setEntries(previous => {
      const next = new Map(previous);
      for (const [key, entry] of previous) {
        if (!entry.value) continue;
        const { source } = JSON.parse(key) as Discovery;
        const value = projectChange(entry.value, source, change);
        if (value !== entry.value) next.set(key, { ...entry, value });
      }
      return next;
    });
  }

  const observation = entry?.value;
  return {
    key, scope, action, observation, records,
    inventory: observation && 'bulk_cleanup' in observation ? observation : undefined,
    candidates: observation && 'diagnostics' in observation ? observation : undefined,
    projects: projects.value, issue: (kind === 'task-run' ? projects.issue : undefined) ?? entry?.issue,
    refresh, apply,
  };
}
