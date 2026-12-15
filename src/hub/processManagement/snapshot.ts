import { invoke } from '@tauri-apps/api/core';
import { t } from '../i18n';

export type ProcessTab = { id: string; name: string };
type Usage = { cpu: number | null; memory: number | null };
type Process = Usage & { pid: number; name: string | null };
type Group = { session: string | null; tab: string | null; complete: boolean; processes: Process[] };
export type Snapshot = {
  memoryKind: 'privateWorkingSet' | 'resident';
  native: Process; webview: Group; runners: Group[] | null;
};

let draining: Promise<void> | undefined;

export function monitorProcesses() {
  const generation = crypto.randomUUID();
  const change = (active: boolean) => invoke<void>('hub_process_monitor', { generation, active });
  let started = false;
  let closed = false;
  let pending: Promise<Snapshot | undefined> | undefined;

  async function acquire() {
    if (!started) {
      await draining;
      if (closed) return;
      await change(true);
      started = true;
      if (closed) return void change(false).catch(() => {});
    }
    if (!closed) return invoke<Snapshot>('hub_process_snapshot', { generation });
  }

  return {
    sample() {
      return pending ??= acquire().finally(() => { pending = undefined; });
    },
    close() {
      closed = true;
      if (started) void change(false).catch(() => {});
      if (pending) draining = pending.then(() => {}, () => {});
    },
  };
}

type Metric = { value: number | null; partial: boolean };
export type Row = {
  key: string; label: string; pid?: number; children: Row[];
  cpu: Metric; memory: Metric;
};

function processRow(process: Process): Row {
  return {
    key: String(process.pid), label: process.name ?? t('processManagement.unavailable'),
    pid: process.pid, children: [],
    cpu: { value: process.cpu, partial: false },
    memory: { value: process.memory, partial: false },
  };
}

function group(key: string, label: string, children: Row[], complete = true): Row {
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
  return { key, label, children, cpu: total('cpu'), memory: total('memory') };
}

export function processTree(snapshot: Snapshot, tabs: readonly ProcessTab[]): Row {
  const names = new Map(tabs.map(tab => [tab.id, tab.name]));
  const visible: Row[] = [];
  const standby: Row[] = [];
  for (const runner of snapshot.runners ?? []) {
    const name = (runner.tab && names.get(runner.tab)) || `${t('processManagement.runner')} ${runner.session}`;
    const row = group('session-' + runner.session, name, runner.processes.map(processRow), runner.complete);
    (runner.tab === null ? standby : visible).push(row);
  }
  const hub = group('hub', 'Agent Runner Hub', [
    group('native', t('processManagement.native'), [processRow(snapshot.native)]),
    // Even a successful WebView2 inventory excludes Crashpad. WKWebView has no helper inventory.
    group('webview', 'WebView', snapshot.webview.processes.map(processRow), false),
  ]);
  return group('total', t('processManagement.observed'), [
    hub, ...visible,
    group('pool', t('processManagement.pool'), standby, snapshot.runners !== null),
  ]);
}
