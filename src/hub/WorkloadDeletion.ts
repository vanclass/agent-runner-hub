import { t } from './i18n';
import type { DeletionState, Residual } from './workloadManagement';

function reason(row: Residual) {
  if (row.winerror === 32 || row.winerror === 33 || row.errno === 16) return t('workloads.occupied');
  if (row.winerror === 5 || row.errno === 13 || row.errno === 1) return t('workloads.accessDenied');
  if (row.resource_kind === 'git_branch') return t('workloads.branchFailure');
  if (row.resource_kind === 'git_registration') return t('workloads.registrationFailure');
  if (row.resource_kind === 'directory') return t('workloads.directoryFailure');
  return row.native_detail || row.failure_code;
}

// Expand serialized command evidence only for display. State comes from the structured result.
export function diagnosticLines(value: unknown, indent = ''): string {
  if (typeof value === 'string' && /^\s*[{[]/.test(value)) {
    try { value = JSON.parse(value); } catch { /* Keep the native message verbatim. */ }
  }
  if (value === null || typeof value !== 'object') return String(value);
  const fields = Object.entries(value);
  if (!fields.length) return JSON.stringify(value);
  return fields.map(([key, item]) => {
    const detail = diagnosticLines(item, indent + '  ');
    return indent + key + (typeof item === 'object' && item !== null || detail.includes('\n')
      ? ':\n' : ': ') + detail;
  }).join('\n');
}

export function residualText(state: DeletionState) {
  const causes = new Map<string, number>();
  for (const row of state.unresolved ?? []) {
    const label = reason(row);
    if (label !== row.native_detail && label !== row.failure_code) causes.set(label, (causes.get(label) ?? 0) + 1);
  }
  const summary = [...causes].map(([cause, count]) => t('workloads.causeCount', { cause, count })).join(' · ');
  const resources = state.unresolved?.map(row => {
    const { observation_failure, ...original } = row;
    return [
      row.resource_kind + ' · ' + t('workloads.removalFailure') + ' · ' + reason(row),
      [row.path, row.repository, row.workspace, row.branch].filter(Boolean).join('\n'),
      observation_failure && t('workloads.observationFailure') + '\n' + diagnosticLines(observation_failure),
      t('workloads.originalDiagnostics') + '\n' + diagnosticLines(original),
    ].filter(Boolean).join('\n');
  }).join('\n\n');
  return [summary, resources].filter(Boolean).join('\n\n');
}
