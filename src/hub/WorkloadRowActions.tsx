import { type ContextMenuItem } from './HubContextMenu';
import { t, type MessageKey } from './i18n';
import { WorkloadIcon } from './WorkloadIcons';
import type { PresentedWorkload } from './WorkloadInventoryList';
import {
  actionDelivery, actionLabels, discarded, retryable, identityKey, supportsScope,
  type Action, type Candidate, type Identity, type Scope, type Selector, type WorkloadCatalog,
} from './workloadManagement';

export type WorkloadTarget = { target: Selector & { workload: Identity }; label: string; folder?: string; retry?: boolean };
export type RowCommand =
  | { kind: 'details'; row: PresentedWorkload }
  | { kind: 'folder' | 'export' | 'delete' | 'cancel'; targets: WorkloadTarget[] }
  | { kind: 'tag'; item: WorkloadTarget; tag: string }
  | { kind: 'resolve'; action: Action; targets: WorkloadTarget[] }
  | { kind: 'deliver'; action: Action; scope: Scope; choose?: boolean; candidates: { candidate: Candidate; label: string }[] };

function exactTargets(rows: PresentedWorkload[], scope: Scope, source: (row: PresentedWorkload) => PresentedWorkload['inventory']) {
  const targets = new Map<string, WorkloadTarget>();
  for (const row of rows) {
    const record = source(row);
    if (!record) continue;
    const key = identityKey(record.workload);
    if (!targets.has(key)) targets.set(key, { target: { scope, workload: record.workload },
      label: row.title ?? record.workload.identity, retry: discarded(record), folder: discarded(record) ? undefined : record.folder });
  }
  return [...targets.values()];
}

export function rowActionGroups(rows: PresentedWorkload[], context: {
  connection?: WorkloadCatalog; scope?: Scope; action?: Action; actionReady: boolean;
}, dispatch: (command: RowCommand) => void) {
  const { connection, scope, action, actionReady } = context;
  const information: ContextMenuItem[] = [];
  const runner: ContextMenuItem[] = [];
  const exports: ContextMenuItem[] = [];
  const cleanup: ContextMenuItem[] = [];
  const item = (id: Parameters<typeof WorkloadIcon>[0]['name'], key: MessageKey, command: RowCommand, disabled?: boolean) => ({
    id, label: t(key), icon: <WorkloadIcon name={id} />, select: () => dispatch(command), disabled,
  });
  const row = rows.length === 1 ? rows[0] : undefined;
  if (row) information.push(item('details', 'workloads.details', { kind: 'details', row }));
  const info = { heading: t('workloads.infoGroup'), items: information };
  if (!connection || !scope) return [info];
  const allows = (method: string) => connection.methods.includes(method);
  const targets = exactTargets(rows, scope, row => row.inventory);
  const history = exactTargets(rows, scope, row => row.history);
  const folders = targets.filter(target => target.folder);
  if (folders.length) information.push(item('folder', 'workloads.openFolder', { kind: 'folder', targets: folders }));
  if (history.length && allows('export.prepare') && allows('export.start'))
    exports.push(item('export', 'workloads.exportZip', { kind: 'export', targets: history }));
  if (row?.history && targets.length && scope.kind === 'direct-run' && allows('tag.write'))
    information.push(item('tag', 'workloads.editTag', { kind: 'tag', item: targets[0], tag: row.tag ?? '' }));
  for (const next of ['recover', 'reissue', 'settle'] as const) {
    if (next === action) {
      const candidates = rows.flatMap(row => !discarded(row.inventory) && row.candidate && actionDelivery(next, row.candidate)
        ? [{ candidate: row.candidate, label: row.title || row.identity || t('workloads.noTitle') }] : []);
      if (candidates.length)
        runner.push(item(next, actionLabels[next], { kind: 'deliver', action: next, scope, candidates }, !actionReady));
      if (row && next === 'recover' && candidates.length)
        runner.push({ ...item(next, 'workloads.chooseRunner', { kind: 'deliver', action: next, scope, candidates, choose: true },
          !actionReady), id: 'choose-runner' });
    } else if (history.length && supportsScope(next, scope.kind) && allows('actions.resolve')) {
      const resolvable = exactTargets(rows, scope, row => row.history && row.inventory);
      runner.push(item(next, actionLabels[next], { kind: 'resolve', action: next, targets: resolvable }));
    }
  }
  const capability = connection.catalog.kinds.find(entry => entry.kind === scope.kind);
  const deletable = exactTargets(rows, scope, row =>
    discarded(row.inventory) && (row.reservation || !retryable(row.inventory)) ? undefined : row.inventory);
  if (deletable.length && capability?.cleanup && allows('cleanup.start'))
    cleanup.push(item('delete', deletable.every(item => item.retry) ? 'workloads.retryDeletion' : 'workloads.cleanSelected',
      { kind: 'delete', targets: deletable }));
  const waiting = exactTargets(rows, scope, row => row.reservation?.can_cancel ? row.inventory : undefined);
  if (waiting.length && allows('cleanup.cancel'))
    cleanup.push(item('cancel', 'workloads.cancelWaiting', { kind: 'cancel', targets: waiting }));
  return [info, { heading: t('workloads.manageGroup'), items: runner },
    { heading: t('workloads.exportGroup'), items: exports }, cleanup];
}
