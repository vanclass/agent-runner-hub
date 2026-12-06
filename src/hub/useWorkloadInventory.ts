import { useEffect, useRef, useState } from 'react';
import type { Diagnostic } from './projectManagement';
import {
  candidateAction, candidateKey, identityKey, workloadDiagnostic, workloadResult,
  type Candidates, type Connection, type Inventory, type Kind, type Page, type Scope, type Target, type WorkloadChange,
} from './workloadManagement';

type Observation = Inventory | Candidates;
type Entry<T> = { value?: T; issue?: Diagnostic };
type Discovery = { scope: Scope; source: ReturnType<typeof candidateAction> | 'export' | 'cleanup' };
type Pending = { connectionId: number; changes: WorkloadChange[] };

function projectChange(observation: Observation, source: Discovery['source'], change: WorkloadChange): Observation {
  if ('diagnostics' in observation) {
    const rows = observation.rows.filter(row => change.kind === 'candidate'
      ? source !== change.action || candidateKey(row) !== change.key
      : change.kind !== 'removed' || !row.workload || !change.identities.has(identityKey(row.workload)));
    return rows.length === observation.rows.length ? observation : { ...observation, rows };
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

export function useWorkloadInventory(connection: Connection | undefined, page: Page, kind: Kind,
  projectIndex: number, roleIndex: number) {
  const [entries, setEntries] = useState(new Map<string, Entry<Observation>>());
  const [projects, setProjects] = useState<Entry<Target[]>>({});
  const projectsRequest = useRef<number>();
  const pending = useRef(new Map<string, Pending>());
  const project = projects.value?.[projectIndex];
  const role = connection?.catalog.roles[roleIndex];
  const scope: Scope | undefined = kind === 'task-run' ? project && { kind, project }
    : kind === 'subagent-run' ? role && { kind, role_id: role.role_id } : { kind };
  const action = candidateAction(page);
  const view = page === 'cleanup' ? 'cleanup' : 'export';
  const source = action ?? view;
  const key = scope && JSON.stringify({ scope, source } satisfies Discovery);
  const entry = key ? entries.get(key) : undefined;

  function loadProjects(link: Connection) {
    if (projectsRequest.current === link.id) return;
    projectsRequest.current = link.id;
    void workloadResult<{ projects: Target[] }>(link.id, 'projects').then(
      result => { if (projectsRequest.current === link.id) setProjects({ value: result.projects }); },
      error => { if (projectsRequest.current === link.id) setProjects({ issue: workloadDiagnostic(error) }); },
    ).finally(() => {
      if (projectsRequest.current === link.id) projectsRequest.current = undefined;
    });
  }

  function load(link: Connection, requestKey: string, selection: Scope) {
    if (pending.current.get(requestKey)?.connectionId === link.id) return;
    const request: Pending = { connectionId: link.id, changes: [] };
    pending.current.set(requestKey, request);
    void workloadResult<Observation>(link.id, action ? 'actions.discover' : 'inventory',
      action ? { scope: selection, action } : { scope: selection, view }).then(result => {
      if (pending.current.get(requestKey) !== request) return;
      const value = request.changes.reduce((value, change) => projectChange(value, source, change), result);
      setEntries(previous => new Map(previous).set(requestKey, { value }));
    }, error => {
      if (pending.current.get(requestKey) !== request) return;
      setEntries(previous => new Map(previous).set(requestKey,
        { value: previous.get(requestKey)?.value, issue: workloadDiagnostic(error) }));
    }).finally(() => {
      if (pending.current.get(requestKey) === request) pending.current.delete(requestKey);
    });
  }

  useEffect(() => {
    if (connection && kind === 'task-run' && !projects.value && !projects.issue) loadProjects(connection);
  }, [connection, kind, projects]);

  useEffect(() => {
    if (connection && key && scope && !entry) load(connection, key, scope);
  }, [connection, key, entry]);

  function refresh(link: Connection) {
    if (kind === 'task-run' && !projects.value) loadProjects(link);
    else if (key && scope) load(link, key, scope);
  }

  function apply(change: WorkloadChange) {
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
    key, scope, view, action, observation,
    inventory: observation && 'bulk_cleanup' in observation ? observation : undefined,
    candidates: observation && 'diagnostics' in observation ? observation : undefined,
    projects: projects.value, issue: (kind === 'task-run' ? projects.issue : undefined) ?? entry?.issue,
    refresh, apply,
  };
}
