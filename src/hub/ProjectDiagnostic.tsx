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
  'release_diagnostic', 'failed_operation', 'guidance', 'presentation_diagnostic',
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

export function Review({ value, settingLabels, localizeFields }: {
  value: Json; settingLabels?: Record<string, string>; localizeFields?: boolean;
}) {
  const { t } = useHubTranslation();
  const child = (item: Json) => <Review value={item} settingLabels={settingLabels} localizeFields={localizeFields} />;
  if (Array.isArray(value)) return <ul>{value.map((item, index) => <li key={index}>{child(item)}</li>)}</ul>;
  if (value && typeof value === 'object') {
    const label = typeof value.setting_id === 'string' && settingLabels &&
      Object.hasOwn(settingLabels, value.setting_id) && settingLabels[value.setting_id];
    return <dl>{Object.entries(value).map(([key, item]) => {
      const heading = localizeFields && reviewFieldLabel(key);
      return <div key={key}><dt>{heading ? t(heading) : key.replaceAll('_', ' ')}</dt>
        <dd>{child(key === 'display_name' && label ? label : item)}</dd></div>;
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

