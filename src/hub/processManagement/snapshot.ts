import { invoke } from '@tauri-apps/api/core';
import { t, type MessageKey } from '../i18n';

export type ProcessTab = { id: string; name: string };
type Usage = { cpu: number | null; memory: number | null };
type Role = 'browser' | 'renderer' | 'gpu' | 'utility' | 'sandboxHelper' | 'ppapiPlugin' | 'ppapiBroker' | 'unknown';
// Hub views served by a WebView2 process, from frame evidence. Shared readings are never divided.
type Views = { kind: 'window' | 'shared' | 'unidentified' | 'unavailable'; windows?: string[] };
// Path is the verified image path. Created is the creation time in Unix milliseconds.
type Process = Usage & {
  pid: number; name: string | null; path?: string; created?: number; role?: Role; views?: Views;
};
type Group = {
  session: string | null; tab: string | null; complete: boolean; root?: number; processes: Process[];
};
type WorkerState = 'starting' | 'idle' | 'busy' | 'retiring';
type Worker = { id: number; state: WorkerState; complete: boolean; root?: number; processes: Process[] };
// PC-wide readings. Memory capacity is usable physical memory in bytes.
export type System = { cpu: number | null; memoryCapacity: number | null; memoryUsed: number | null };
export type Snapshot = {
  memoryKind: 'privateWorkingSet' | 'resident';
  system: System; native: Process; webview: Group; runners: Group[] | null; workers?: Worker[] | null;
};

export function sample(generation: string, fresh: boolean) {
  return invoke<Snapshot | null>('hub_process_snapshot', { generation, fresh });
}

export type Details = { parent: number | null; parentRunning: boolean | null; path: string | null; purpose: string | null };

// A remounted row shares the request already in flight for the same process.
const pendingDetails = new Map<string, Promise<Details | null>>();

export function details(generation: string, pid: number, created: number) {
  const key = `${generation}/${pid}/${created}`;
  let request = pendingDetails.get(key);
  if (!request) {
    request = invoke<Details | null>('hub_process_details', { generation, pid, created })
      .finally(() => pendingDetails.delete(key));
    pendingDetails.set(key, request);
  }
  return request;
}

export type Metric = { value: number | null; partial: boolean };
export type Row = {
  key: string; label: string; pid?: number; created?: number; children: Row[];
  cpu: Metric; memory: Metric;
  // Secondary identification shown after the label, such as a role or Runner root.
  tag?: string;
  // Pinned rows stay ahead of their sorted siblings.
  pinned?: boolean;
};

function processRow(process: Process, tag?: string): Row {
  return {
    key: process.created === undefined ? String(process.pid) : `${process.pid}@${process.created}`,
    label: process.name ?? t('processManagement.unavailable'),
    pid: process.pid, created: process.created, children: [], tag,
    cpu: { value: process.cpu, partial: false },
    memory: { value: process.memory, partial: false },
  };
}

function group(key: string, label: string, children: Row[], complete = true, tag?: string): Row {
  function total(metric: keyof Usage): Metric {
    let value: number | null = children.length === 0 && complete ? 0 : null;
    let partial = !complete;
    for (const child of children) {
      const reading = child[metric];
      // An empty pool displays zero locally, but supplies no observed measurement.
      if (reading.value !== null && (child.pid !== undefined || child.children.length > 0)) {
        value = (value ?? 0) + reading.value;
      }
      if (reading.partial || reading.value === null) partial = true;
    }
    return { value, partial };
  }
  return { key, label, children, tag, cpu: total('cpu'), memory: total('memory') };
}

function folder(path: string) {
  const parts = path.split(/[\\/]/);
  return parts.at(-2) ?? '';
}

// The verified root comes first. Repeated instances of one image path share an expandable row.
function members(scope: string, processes: Process[], root: number | undefined, rootTag: string): Row[] {
  const rows: Row[] = [];
  const images = new Map<string, Process[]>();
  for (const process of processes) {
    if (process.pid === root) rows.push({ ...processRow(process, rootTag), pinned: true });
    else if (process.path) {
      const image = process.path.toLowerCase();
      const same = images.get(image);
      if (same) same.push(process);
      else images.set(image, [process]);
    } else rows.push(processRow(process));
  }
  const names = new Map<string, number>();
  for (const [first] of images.values()) names.set(first.name ?? '', (names.get(first.name ?? '') ?? 0) + 1);
  for (const [image, same] of images) {
    const name = same[0].name ?? t('processManagement.unavailable');
    // Distinguish different executables with the same file name by their folder.
    const location = (names.get(same[0].name ?? '') ?? 0) > 1 ? folder(same[0].path!) : undefined;
    rows.push(same.length === 1 ? processRow(same[0], location)
      : group(`${scope}/${image}`, `${name} (${same.length})`, same.map(process => processRow(process)), true, location));
  }
  return rows;
}

const roles: Record<Role, MessageKey> = {
  browser: 'processManagement.role.browser',
  renderer: 'processManagement.role.renderer',
  gpu: 'processManagement.role.gpu',
  utility: 'processManagement.role.utility',
  sandboxHelper: 'processManagement.role.sandboxHelper',
  ppapiPlugin: 'processManagement.role.ppapiPlugin',
  ppapiBroker: 'processManagement.role.ppapiBroker',
  unknown: 'processManagement.role.unknown',
};

function webviewTag({ role, views }: Process) {
  if (!role) return undefined;
  const windows = views?.windows ?? [];
  const association = views?.kind === 'window' ? windows[0]
    : views?.kind === 'shared' ? (windows.length
      ? t('processManagement.views.sharedBy', { windows: windows.join(', ') }) : t('processManagement.views.shared'))
      : views?.kind === 'unidentified' ? t('processManagement.views.unidentified')
        : t('processManagement.views.unavailable');
  return `${t(roles[role])} · ${association}`;
}

const workerStates: Record<WorkerState, MessageKey> = {
  starting: 'processManagement.workerState.starting',
  idle: 'processManagement.workerState.idle',
  busy: 'processManagement.workerState.busy',
  retiring: 'processManagement.workerState.retiring',
};

export function processTree(snapshot: Snapshot, tabs: readonly ProcessTab[]): Row {
  const names = new Map(tabs.map(tab => [tab.id, tab.name]));
  const visible: Row[] = [];
  const standby: Row[] = [];
  for (const runner of snapshot.runners ?? []) {
    const name = (runner.tab && names.get(runner.tab)) || `${t('processManagement.runner')} ${runner.session}`;
    const key = 'session-' + runner.session;
    const children = members(key, runner.processes, runner.root, t('processManagement.runnerRoot'));
    (runner.tab === null ? standby : visible).push(group(key, name, children, runner.complete));
  }
  const hub = group('hub', 'Agent Runner Hub', [
    group('native', t('processManagement.native'), [processRow(snapshot.native)]),
    // Even a successful WebView2 inventory excludes Crashpad. WKWebView has no helper inventory.
    group('webview', 'WebView', snapshot.webview.processes.map(process => processRow(process, webviewTag(process))), false),
  ]);
  // Hub-owned management Workers are counted only where their contained jobs are available.
  const workers = snapshot.workers ? [group('workers', t('processManagement.workers'), snapshot.workers.map(worker => {
    const key = `worker-${worker.id}`;
    return group(key, `${t('processManagement.worker')} ${worker.id}`,
      members(key, worker.processes, worker.root, t('processManagement.workerRoot')), worker.complete,
      t(workerStates[worker.state]));
  }))] : [];
  return group('total', t('processManagement.hubFamily'), [
    hub, ...workers, ...visible,
    group('pool', t('processManagement.pool'), standby, snapshot.runners !== null),
  ]);
}
