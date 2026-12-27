import { useEffect, useState } from 'react';
import { Channel, invoke } from '@tauri-apps/api/core';
import type { ExternalWorkerRestarts, WorkerRestart } from './ExternalWorkerRestarts';
import type { HubOperation, ReviseHubOperation } from './HubOperations';
import { msg, type MessageKey } from './i18n';
import { projectManagementAvailable } from './projectManagement';
import { methodLabels, type ExternalWorkBinding } from './workloadManagement';

export type ExternalUsage = {
  capacity: number; assigned: number; starting: number; idle: number;
  idleWithLeases: number; retiring: number; unavailable: number; waiting: number;
};

type Job = {
  key: { owner: string; id: string };
  method: string;
  presentation?: ExternalWorkBinding | null;
};
export type ActiveExternalJob = Job & (
  { state: 'queued' } | { state: 'assigned'; workerId: number }
);
type Terminal = Job & {
  state: 'completed' | 'cancelled' | 'failed';
  failure?: { kind: string; detail: string } | null;
  diagnostic?: { code?: string; reason?: string; nextAction?: string } | null;
};
type Observation = ExternalUsage & { jobs: ActiveExternalJob[]; terminal: Terminal[]; restarts: WorkerRestart[] };

const projectLabels: Record<string, MessageKey> = {
  'projects.list': 'operations.projectList',
  'godot.manage': 'godot.title',
  'godot.product': 'godot.choose',
  'projects.order.capture': 'operations.projectOrder',
  'projects.order.apply': 'operations.projectOrder',
  'registration.capabilities': 'operations.projectCatalog',
  'registration.recovery': 'operations.projectCatalog',
  'settings.open': 'operations.projectSettings',
  'settings.view': 'operations.projectSettings',
  'operations.list': 'project.operations',
  'operations.get': 'project.operations',
};
const workloadLabels: Record<string, MessageKey> = {
  scopes: 'operations.workloadCatalog', projects: 'operations.projectList',
  'actions.discover': 'workloads.inspectCandidates', 'tag.read': 'workloads.editTag',
};

export const externalOperationId = (job: Job) => job.presentation?.operationId ?? job.key.owner + ':' + job.key.id;
const projectJob = (job: Job) => job.method.startsWith('project.');
const domain = (job: Job) => projectJob(job) ? 'project.title' : 'workloads.title';

function rowFor(job: Job): HubOperation {
  const project = projectJob(job);
  const method = job.method.slice(job.method.indexOf('.') + 1);
  const label = project ? projectLabels[method] ??
    (method.startsWith('settings.') ? 'operations.projectSettings' : 'project.title')
    : workloadLabels[method] ?? methodLabels[method];
  return {
    id: externalOperationId(job), name: label ? msg(label) : method,
    target: msg(domain(job)), fullTarget: job.method, status: 'pending', label: msg('workloads.queued'),
  };
}

export function withExternalState(job: ActiveExternalJob, row = rowFor(job)): HubOperation {
  if (row.status === 'decision' || row.status === 'problem' || row.domainProgress) return row;
  return { ...row, status: job.state === 'queued' ? 'pending' : 'running',
    label: msg(job.state === 'queued' ? 'workloads.queued' : 'workloads.running'),
    cancel: row.cancelWhileQueued && job.state !== 'queued' ? undefined : row.cancel };
}

export function useExternalWorkObservation(revise: ReviseHubOperation, restarts: ExternalWorkerRestarts) {
  const [observation, setObservation] = useState<Observation>();
  useEffect(() => {
    if (!projectManagementAvailable()) return;
    const channel = new Channel<Observation>(payload => {
      if (!Array.isArray(payload?.jobs) || !Array.isArray(payload.terminal)) return;
      if (payload.restarts) restarts.observe(payload.restarts);
      for (const job of payload.terminal) {
        // Bound workload rows have their own receipt, including preparation and late results.
        if (job.presentation && !projectJob(job)) continue;
        if (job.state === 'completed') {
          revise(externalOperationId(job), previous => previous?.externalFailure ? undefined : previous);
          continue;
        }
        if (job.state !== 'failed') continue;
        const row = rowFor(job);
        const detail = [job.failure?.detail, job.diagnostic?.code, job.diagnostic?.reason,
          job.diagnostic?.nextAction].filter(Boolean).join(' · ');
        revise(row.id, previous => previous?.status === 'problem' ? previous : {
          ...row, ...previous, status: 'problem', label: msg('workloads.failed'),
          externalFailure: true,
          detail: msg(projectJob(job) ? 'operations.projectFailure' : 'operations.workloadFailure',
            { method: job.method, detail }),
          cancel: undefined,
        });
      }
      setObservation(payload);
    });
    let live = true;
    void invoke('external_work_observe', { updates: channel }).catch(error => {
      if (live) restarts.disconnected(error);
    });
    return () => { live = false; channel.onmessage = () => {}; };
  }, [revise, restarts]);
  return observation;
}
