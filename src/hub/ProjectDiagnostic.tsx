import { useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { writeText } from '@tauri-apps/plugin-clipboard-manager';
import { useHubTranslation, type MessageKey } from './i18n';
import type { Diagnostic, Json } from './projectManagement';

const evidenceFields = new Set([
  'status', 'state', 'outcome', 'stage', 'phase', 'project_id', 'target_project', 'project_folder', 'project_root',
  'project_identity', 'renamed_from', 'identity',
  'registration_state', 'registration_removed', 'reactivated', 'project_type', 'product_name', 'scm', 'path', 'branch', 'revision',
  'operations', 'operation', 'action', 'effect_id', 'component_id', 'component_operations', 'effects',
  'component', 'child', 'disposition', 'operation_id', 'expected_condition', 'refresh_error',
  'completed_effect_ids', 'remaining_effect_ids', 'completed_side_effect_ids', 'pending_side_effect_ids',
  'completed_checkpoints', 'completed_operations', 'written_paths', 'missing_configuration',
  'entry_point_publication', 'final_git_publication', 'initial_build', 'publication', 'output_path',
  'commit_created', 'published', 'failure_code', 'actual_result', 'recommended_next_action', 'diagnostic',
  'report_path', 'artifact_path', 'child_failure_code', 'child_actual_result', 'child_recommended_next_action',
  'details', 'payload', 'cause', 'error', 'errors', 'diagnostics', 'setup', 'new_source_completion',
  'failed_step', 'step', 'failed_path', 'repository_path', 'settings_path', 'destination',
  'reason', 'failure_reason', 'next_action', 'consumer_precondition',
  'code', 'message', 'failure_detail', 'expected_result', 'retryable', 'underlying_code',
  'child_code', 'child_reason', 'child_operation', 'child_path', 'child_step',
  'child_expected_result', 'child_failure_detail', 'child_details', 'secondary_diagnostics',
  'native_detail', 'native_error', 'native_classification', 'native_result_error',
  'exception_type', 'primary_exception_type', 'underlying_exception', 'exception_chain',
  'errno', 'winerror', 'filename', 'filename2', 'returncode', 'cause_errno', 'remote_code', 'remote_detail',
  'traceback', 'function', 'line', 'decode_position', 'decode_line', 'decode_column', 'decode_end',
  'input_chars', 'input_bytes', 'encoding', 'capture_limitation', 'attempts', 'max_attempts',
  'retry_count', 'retry_classification', 'failed_predicates', 'relevant_path',
  'unity_setup', 'unity_template_failure', 'deployment_verification', 'development_tool_provisioning',
  'release_diagnostic', 'failed_operation', 'guidance', 'presentation_diagnostic', 'presentation_diagnostics',
  'entry_point', 'failed_stage', 'native_detail_truncated', 'traceback_truncated',
  'request_id', 'draft_revision', 'owner_presence', 'cancellation_requested',
]);

function record(value: Json | undefined) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function displayEvidence(value: Json): Json | undefined {
  if (value == null) return;
  if (Array.isArray(value)) {
    const items = value.map(displayEvidence).filter((item): item is Json => item !== undefined);
    return items.length ? items : undefined;
  }
  if (typeof value !== 'object') return value;
  const fields: [string, Json][] = [];
  for (const [key, item] of Object.entries(value)) {
    if (!evidenceFields.has(key)) continue;
    const display = key === 'effects' && record(item) === item ? Object.keys(record(item)) : displayEvidence(item);
    if (display !== undefined) fields.push([key, display]);
  }
  return fields.length ? Object.fromEntries(fields) : undefined;
}

export function ResultEvidence({ value }: { value: Json }) {
  const content = displayEvidence(value);
  return content !== undefined ? <Review value={content} /> : null;
}

export function evidenceText(value: Json) {
  const evidence = displayEvidence(value);
  return evidence === undefined ? '' : JSON.stringify(evidence, null, 2);
}

const reviewFields: Readonly<Record<string, MessageKey>> = {
  status: 'project.reviewFields.status',
  state: 'project.reviewFields.state',
  selected_package: 'project.reviewFields.selected_package',
  receipts: 'project.reviewFields.receipts',
  version: 'project.reviewFields.version',
  source_available: 'project.reviewFields.source_available',
  build_targets: 'project.reviewFields.build_targets',
  pending_side_effect_ids: 'project.reviewFields.pending_side_effect_ids',
  secret: 'project.reviewFields.secret',
  present: 'project.reviewFields.present',
  readiness: 'project.reviewFields.readiness',
  disposition: 'project.reviewFields.disposition',
  notice: 'project.reviewFields.notice',
  buildweave: 'project.reviewFields.buildweave',
  buildweave_failure: 'project.reviewFields.buildweave_failure',
  path_relocation: 'project.reviewFields.path_relocation',
  source: 'project.reviewFields.source',
  destination: 'project.reviewFields.destination',
  blocked: 'project.reviewFields.blocked',
  license_validation_warning: 'project.reviewFields.license_validation_warning',
  license_document_warning: 'project.reviewFields.license_document_warning',
  failure: 'project.reviewFields.failure',
  publication: 'project.reviewFields.publication',
  completed_side_effect_ids: 'project.reviewFields.completed_side_effect_ids',
  completed_owned_write_paths: 'project.reviewFields.completed_owned_write_paths',
  setting_id: 'project.reviewFields.setting_id',
  setting_changes: 'project.reviewFields.setting_changes',
  display_name: 'project.reviewFields.display_name',
  scope: 'project.reviewFields.scope',
  before: 'project.reviewFields.before',
  after: 'project.reviewFields.after',
  protected: 'project.reviewFields.protected',
  replacement: 'project.reviewFields.replacement',
  project_identity: 'project.reviewFields.project_identity',
  project_type_read_only: 'project.reviewFields.project_type_read_only',
  changes: 'project.reviewFields.changes',
  resource: 'project.reviewFields.resource',
  configuration: 'project.reviewFields.configuration',
  component_operations: 'project.reviewFields.component_operations',
  component: 'project.reviewFields.component',
  child: 'project.reviewFields.child',
  action: 'project.reviewFields.action',
  project_id: 'project.reviewFields.project_id',
  project_folder: 'project.reviewFields.project_folder',
  organization_name: 'project.reviewFields.organization_name',
  product_name: 'project.reviewFields.product_name',
  project_type: 'project.reviewFields.project_type',
  scm: 'project.reviewFields.scm',
  repository: 'project.reviewFields.repository',
  versioning: 'project.reviewFields.versioning',
  enabled: 'project.reviewFields.enabled',
  baseline: 'project.reviewFields.baseline',
  automatic_classification_mode: 'project.reviewFields.automatic_classification_mode',
  build_release: 'project.reviewFields.build_release',
  feature_access: 'project.reviewFields.feature_access',
  recovered_pending: 'project.reviewFields.recovered_pending',
  operation: 'project.reviewFields.operation',
  missing_configuration: 'project.reviewFields.missing_configuration',
  id: 'project.reviewFields.id',
  path: 'project.reviewFields.path',
  branch: 'project.reviewFields.branch',
  revision: 'project.reviewFields.revision',
  origin: 'project.reviewFields.origin',
  repository_uuid: 'project.reviewFields.repository_uuid',
  structure: 'project.structure',
  backend: 'project.reviewFields.backend',
  management_mode: 'project.reviewFields.management_mode',
  transport: 'project.reviewFields.transport',
  repository_name: 'project.reviewFields.repository_name',
  root_branch: 'project.reviewFields.root_branch',
  default_branch: 'project.reviewFields.default_branch',
  visibility: 'project.reviewFields.visibility',
  github_owner: 'project.reviewFields.github_owner',
  github_token: 'project.reviewFields.github_token',
  private_key_path: 'project.reviewFields.private_key_path',
  auto_commit_publish: 'project.reviewFields.auto_commit_publish',
  repository_id: 'project.reviewFields.repository_id',
  settings_generation: 'project.reviewFields.settings_generation',
  root: 'project.reviewFields.root',
  selection: 'project.reviewFields.selection',
  sections: 'project.reviewFields.sections',
  title: 'project.reviewFields.title',
  rows: 'project.reviewFields.rows',
  label: 'project.reviewFields.label',
  value: 'project.reviewFields.value',
};

export function reviewFieldLabel(key: string): MessageKey | undefined {
  return Object.hasOwn(reviewFields, key) ? reviewFields[key] : undefined;
}

function sameValue(left: Json, right: Json): boolean {
  if (left === right) return true;
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false;
  if (Array.isArray(left)) return Array.isArray(right) && left.length === right.length &&
    left.every((item, index) => sameValue(item, right[index]));
  return !Array.isArray(right) && Object.keys(left).length === Object.keys(right).length &&
    Object.entries(left).every(([key, item]) => Object.hasOwn(right, key) && sameValue(item, right[key]));
}

function operationFields(operation: Record<string, Json>) {
  const fields = { ...operation };
  if (fields.disposition === fields.action) delete fields.disposition;
  if (!fields.child) delete fields.child;
  if (!fields.resource) delete fields.resource;
  if (Array.isArray(fields.configuration) && !fields.configuration.length) delete fields.configuration;
  return fields;
}

export function settingsReview(value: Json): Json {
  const review = record(value);
  if (value !== review) return value;
  const result = { ...review };
  const changes = Array.isArray(review.changes) ? review.changes.map(record) : [];
  const operations = Array.isArray(review.component_operations) ? review.component_operations.map(record) : [];
  const edits = Array.isArray(review.setting_changes) ? review.setting_changes.map(record) : [];
  const remaining = edits.filter(edit => !changes.some(change => change.setting_id === edit.setting_id &&
    (change.protected || Object.entries(edit).every(([key, item]) => sameValue(item, change[key])))));
  if (remaining.length) result.setting_changes = remaining;
  else delete result.setting_changes;
  const rows = changes.map(change => {
    const index = operations.findIndex(({ component, child, action, disposition }) =>
      change.setting_id === 'operation.' + component + (child ? ' / ' + child : '') &&
      (change.after === disposition || change.after === action || change.before !== 'Applied state'));
    if (index < 0) return change;
    const fields = operationFields(operations.splice(index, 1)[0]);
    if (change.after === fields.action) delete fields.action;
    if (change.after === fields.disposition) delete fields.disposition;
    if (fields.component === change.display_name) delete fields.component;
    return { ...change, ...fields };
  });
  if (rows.length) result.changes = rows;
  else delete result.changes;
  if (operations.length) result.component_operations = operations.map(operationFields);
  else delete result.component_operations;
  return result;
}

const componentValues: Readonly<Record<string, MessageKey>> = {
  'Applied state': 'project.reviewFields.appliedState',
  Add: 'project.reviewFields.add',
  Remove: 'project.reviewFields.remove',
  Update: 'project.reviewFields.update',
  Verify: 'project.reviewFields.verify',
  MetadataRefresh: 'project.reviewFields.metadataRefresh',
  'Metadata refresh': 'project.reviewFields.metadataRefresh',
};

export function ReviewTable({ children }: { children: React.ReactNode }) {
  const { t } = useHubTranslation();
  return <table className="review-comparison">
    <thead><tr>
      <th scope="col">{t('project.comparisonSetting')}</th>
      <th scope="col">{t('project.reviewFields.before')}</th>
      <th scope="col">{t('project.reviewFields.after')}</th>
    </tr></thead>
    <tbody>{children}</tbody>
  </table>;
}

export function changeValue(row: Record<string, Json>, value: Json) {
  if (row.protected !== true) return value;
  const status = Object.entries(record(value)).filter(([key, item]) =>
    ['present', 'replacement', 'configured'].includes(key) && typeof item === 'boolean');
  return status.length ? Object.fromEntries(status) : null;
}

export function Review({ value, settingLabels, localizeFields }: {
  value: Json; settingLabels?: Record<string, string>; localizeFields?: boolean;
}) {
  const { t } = useHubTranslation();
  const child = (item: Json) => <Review value={item} settingLabels={settingLabels} localizeFields={localizeFields} />;
  if (Array.isArray(value)) return <ul>{value.map((item, index) => <li key={index}>{child(item)}</li>)}</ul>;
  if (value && typeof value === 'object') {
    const label = typeof value.setting_id === 'string' && settingLabels &&
      Object.hasOwn(settingLabels, value.setting_id) && settingLabels[value.setting_id];
    const operation = typeof value.setting_id === 'string' && value.setting_id.startsWith('operation.')
      || typeof value.component === 'string' && typeof value.action === 'string';
    function changes(items: Json[]) {
      const rows = items.map(record);
      if (!rows.some(row => typeof row.setting_id === 'string' &&
        Object.hasOwn(row, 'before') && Object.hasOwn(row, 'after'))) return child(items);
      return <ReviewTable>{rows.map((row, index) => {
        const { setting_id: id, display_name: name, before, after, ...extra } = row;
        if (typeof id !== 'string' || !Object.hasOwn(row, 'before') || !Object.hasOwn(row, 'after')) {
          return <tr key={index}><td colSpan={3}>{child(items[index])}</td></tr>;
        }
        const title = name && settingLabels && Object.hasOwn(settingLabels, id) ? settingLabels[id] : name;
        const cell = (value: Json) => {
          const item = changeValue(row, value);
          return id.startsWith('operation.') && typeof item === 'string' && Object.hasOwn(componentValues, item)
            ? t(componentValues[item]) : child(item);
        };
        return <tr key={index}><th scope="row"><span>{title ? child(title) : id}</span>
          {title && title !== id && <small>{id}</small>}
          {!!Object.keys(extra).length && <div className="review-context">{child(extra)}</div>}
        </th><td>{cell(before)}</td><td>{cell(after)}</td></tr>;
      })}</ReviewTable>;
    }
    return <dl>{Object.entries(value).map(([key, item]) => {
      const heading = localizeFields && reviewFieldLabel(key);
      const translated = localizeFields && operation && ['before', 'after', 'action', 'disposition'].includes(key)
        && typeof item === 'string' && Object.hasOwn(componentValues, item) && componentValues[item];
      const content = key === 'display_name' && label ? label : translated ? t(translated)
        : ['before', 'after', 'value', 'actual', 'approved'].includes(key) ? changeValue(value, item) : item;
      return <div key={key}><dt>{heading ? t(heading) : key.replaceAll('_', ' ')}</dt>
        <dd>{localizeFields && (key === 'changes' || key === 'setting_changes') && Array.isArray(item)
          ? changes(item) : child(content)}</dd></div>;
    })}</dl>;
  }
  return <>{typeof value === 'string' ? value : value == null ? '—' : JSON.stringify(value)}</>;
}

export function diagnosticText(diagnostic: Diagnostic | undefined) {
  if (!diagnostic) return '';
  return [diagnostic.guidance, diagnostic.failure_code, diagnostic.actual_result, diagnostic.recommended_next_action]
    .filter(value => typeof value === 'string' && value).join('\n');
}

export function copyManagementText(text: string) {
  return isTauri() ? writeText(text) : navigator.clipboard.writeText(text);
}

export function distinctDiagnostics(items: (Diagnostic | undefined)[], shown: (Diagnostic | undefined)[] = []) {
  const seen = shown.map(item => item && displayEvidence(item as Json));
  return items.filter((item): item is Diagnostic => {
    if (!item) return false;
    const evidence = displayEvidence(item as Json);
    if (!evidence || seen.some(other => other && sameValue(other, evidence))) return false;
    seen.push(evidence);
    return true;
  });
}

export function PresentationDiagnostics({ items, openLog }: { items: Diagnostic[]; openLog?: () => void }) {
  const { t } = useHubTranslation();
  return items.length ? <div className="management-presentation">
    <strong>{t('project.presentationIssue')}</strong>
    {items.map((item, index) => <DiagnosticDetails key={index} diagnostic={item} openLog={openLog} />)}
  </div> : null;
}

export function DiagnosticDetails({ diagnostic, openLog }: { diagnostic: Diagnostic; openLog?: () => void }) {
  const { t } = useHubTranslation();
  const [copy, setCopy] = useState<'ok' | 'failed'>();
  const evidence = displayEvidence(diagnostic as Json);
  return <section className="management-diagnostic" role="alert">
    {diagnostic.guidance && <p>{diagnostic.guidance}</p>}
    {diagnostic.failure_code && <strong aria-label={t('project.diagnosticCode')}>{diagnostic.failure_code}</strong>}
    {typeof diagnostic.actual_result === 'string' && <p aria-label={t('project.actualResult')}>{diagnostic.actual_result}</p>}
    {typeof diagnostic.recommended_next_action === 'string' &&
      <p>{t('project.nextAction')} · {diagnostic.recommended_next_action}</p>}
    {evidence !== undefined && <details><summary>{t('project.diagnostics')}</summary><Review value={evidence} /></details>}
    <div className="management-buttons">
      {evidence !== undefined && <button type="button" onClick={() => {
        void copyManagementText(JSON.stringify(evidence, null, 2)).then(() => setCopy('ok'), () => setCopy('failed'));
      }}>{t('project.copy')}</button>}
      {openLog && <button type="button" onClick={openLog}>{t('project.openLog')}</button>}
    </div>
    {copy && <small role="status">{t(copy === 'ok' ? 'project.copied' : 'preview.copyFailed')}</small>}
  </section>;
}

