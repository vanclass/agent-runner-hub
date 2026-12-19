import { invoke } from '@tauri-apps/api/core';
import { t } from '../i18n';

export type ProcessTab = { id: string; name: string };
type Usage = { cpu: number | null; memory: number | null };
type Process = Usage & { pid: number; name: string | null };
type Group = { session: string | null; tab: string | null; complete: boolean; processes: Process[] };
// PC-wide readings. Memory capacity is usable physical memory in bytes.
export type System = { cpu: number | null; memoryCapacity: number | null; memoryUsed: number | null };
export type Snapshot = {
  memoryKind: 'privateWorkingSet' | 'resident';
  system: System; native: Process; webview: Group; runners: Group[] | null;
};

export function sample(generation: string, fresh: boolean) {
  return invoke<Snapshot | null>('hub_process_snapshot', { generation, fresh });
}

export type Metric = { value: number | null; partial: boolean };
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
  return group('total', t('processManagement.hubFamily'), [
    hub, ...visible,
    group('pool', t('processManagement.pool'), standby, snapshot.runners !== null),
  ]);
}
