import { isDigest, record } from './runnerConfigContract';

export type RunCapability = { version: 1; operations: string[]; run_modes?: string[] };
export type RunRequest = { operation: 'run.invoke'; api_version: 1; text?: string }
  | { operation: 'run.status'; api_version: 1; invocation_request_id: number };
export type Applicability = {
  purposes: string[];
  shared: Record<string, string>;
  exceptions: Record<string, string>[];
  document: string;
};
export type DesignObservation = {
  concept_id?: string;
  applicability?: Applicability | null;
  inheritance_source?: string | null;
  proposal?: { scope_only: boolean; changes: Record<string, Applicability> } | null;
  discussion_run_id?: string | null;
  target: { project: string; generation: string | null; product?: string; product_id?: string } | null;
  operation?: string | null;
  domain: string; registered: boolean; concept: string | null; revision: string | null;
  reference_integrity: { concept_id?: string; path: string; purpose: string; expected: string; observed: string | null; status: string }[];
};
export function checkpointId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
}

export function readyProduct(view?: import('./runnerControl').RunnerObservation) {
  if (!view || !isDesignMode(view.run_mode)) return;
  const art = view.run_mode === 'art-run';
  const subject = art ? selectedArt(view) : view.design_run;
  const binding = subject?.target;
  if (view.target.owner === 'Project' && view.target.binding_state === 'bound'
    && binding?.project === view.target.project && binding?.product?.trim() && binding.product_id?.trim()
    && conceptIdentity(subject) !== null && subject?.domain?.trim() && (art ? ['inspect', 'inspect-with-correction'] : ['new', 'fresh', 'modify'])
      .includes(subject.operation ?? '')) return subject;
}

export function productCheckpoint(view: import('./runnerControl').RunnerObservation) {
  const subject = readyProduct(view);
  const generation = subject?.target?.generation;
  if ((generation === null || typeof generation === 'string') && checkpointId(subject?.discussion_run_id))
    return subject.discussion_run_id;
}

export type ArtObservation = DesignObservation & {
  concepts?: string[];
  related_concepts?: string[];
  stage: 'domain' | 'operation';
  operation: string | null;
  workload_id?: string;
  pending?: string | null;
  completed?: string[];
  inspection?: string | null;
  correction?: string | null;
  publication_revision?: string | null;
  result_path?: string;
  outcome?: string | null;
};

export function conceptId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z][a-z0-9_-]*$/.test(value);
}

export function validConcepts(ids: unknown): ids is string[] {
  return Array.isArray(ids) && ids.length > 0 && ids.every(conceptId) && new Set(ids).size === ids.length;
}

export function conceptIdentity(subject?: DesignObservation | ArtObservation | null) {
  if (!subject) return;
  if ('concepts' in subject && subject.concepts !== undefined)
    return validConcepts(subject.concepts) ? [...subject.concepts].sort().join(' + ') : null;
  if (subject.concept_id !== undefined)
    return conceptId(subject.concept_id) ? subject.concept_id : null;
}

export function matchesArt(result: ArtObservation, selected?: ArtObservation) {
  return !!selected && result.domain === selected.domain && result.operation === selected.operation
    && conceptIdentity(result) !== null && conceptIdentity(result) === conceptIdentity(selected)
    && result.target?.project === selected.target?.project && result.target?.generation === selected.target?.generation
    && result.target?.product === selected.target?.product && result.target?.product_id === selected.target?.product_id
    && (!selected.workload_id || result.workload_id === selected.workload_id);
}

export function isDesignMode(mode?: string | null): mode is 'design-run' | 'art-run' {
  return mode === 'design-run' || mode === 'art-run';
}

export function selectedArt(observation?: import('./runnerControl').RunnerObservation) {
  if (observation?.run_mode !== 'art-run') return;
  const { art_run, target } = observation;
  if (target.owner === 'Project' && target.binding_state === 'bound'
    && art_run?.target?.project === target.project) return art_run;
}

export type RunObservation = {
  repository_execution?: { requested: boolean; execution_id: string | null; mutation: string; publication_token: string | null };
  art?: ArtObservation;
  design?: DesignObservation; publication_revision?: string;
  presentation_disposition?: unknown;
  revision?: number;
  invocation_request_id: number; request_status: 'accepted';
  initiation_status: 'pending' | 'started' | 'not_started' | 'unknown';
  dispatch_status: 'dispatching' | 'returned' | 'unknown';
  issue_run_id: string; authority_digest: string; state_revision: number;
  lifecycle_status: string; lifecycle_terminal: boolean; terminal_reason: string;
  outcome: string; owner_status: string; outcome_unknown: boolean;
  user_input_required?: boolean; code?: string;
};
export function supportsRun(cap?: RunCapability | null, operation: RunRequest['operation'] = 'run.invoke') {
  return cap?.version === 1 && cap.operations.includes(operation);
}
export function isRunReceipt(reply: unknown, original: number): reply is { receipt: 'request_accepted'; run: RunObservation } {
  return record(reply) && reply.receipt === 'request_accepted' && isRunObservation(reply.run, original);
}
export function isRunObservation(v: unknown, original: number): v is RunObservation {
  if (!record(v) || v.invocation_request_id !== original || !Number.isSafeInteger(original) || original < 1
    || v.request_status !== 'accepted' || !['dispatching', 'returned', 'unknown'].includes(String(v.dispatch_status))
    || typeof v.outcome_unknown !== 'boolean' || typeof v.lifecycle_terminal !== 'boolean'
    || !['issue_run_id', 'authority_digest', 'lifecycle_status', 'terminal_reason', 'outcome', 'owner_status'].every(k => typeof v[k] === 'string')
    || v.user_input_required !== undefined && typeof v.user_input_required !== 'boolean'
    || v.code !== undefined && typeof v.code !== 'string'
    || v.revision !== undefined && (!Number.isSafeInteger(v.revision) || Number(v.revision) < 1)) return false;
  if (v.design != null && (!record(v.design) || typeof v.design.domain !== 'string'
    || v.design.concept_id !== undefined && !conceptId(v.design.concept_id)
    || typeof v.design.registered !== 'boolean' || !Array.isArray(v.design.reference_integrity))) return false;
  if (v.art != null && (!record(v.art) || typeof v.art.domain !== 'string'
    || v.art.concepts !== undefined && !validConcepts(v.art.concepts)
    || v.art.operation !== null && typeof v.art.operation !== 'string' || v.design != null)) return false;
  if (v.initiation_status === 'started' && record(v.art)) {
    return v.dispatch_status === 'returned' && !v.outcome_unknown && record(v.art.target)
      && v.issue_run_id === '' && v.authority_digest === '' && v.state_revision === 0
      && v.lifecycle_status === '' && !v.lifecycle_terminal;
  }
  if (v.initiation_status === 'started' && record(v.design)) {
    const evidence = v.repository_execution;
    const allocated = record(evidence) && evidence.requested === true
      && typeof evidence.execution_id === 'string' && /^[a-f0-9]{32}$/.test(evidence.execution_id);
    const publication = v.outcome === 'published' || v.outcome === 'unchanged';
    return v.dispatch_status === 'returned' && !v.outcome_unknown
      && v.issue_run_id === '' && v.authority_digest === '' && v.state_revision === 0
      && v.lifecycle_status === '' && !v.lifecycle_terminal
      && !!v.design.domain && record(v.design.target)
      && (publication ? v.owner_status === 'SUCCESS' && v.design.registered === true
        && typeof v.publication_revision === 'string' && !!v.publication_revision
        && typeof v.design.concept === 'string' && !!v.design.concept : allocated);
  }
  if (v.initiation_status === 'started') return !!v.issue_run_id && String(v.issue_run_id).length <= 256
    && !/[\x00-\x1f\x7f]/.test(String(v.issue_run_id)) && isDigest(v.authority_digest)
    && Number.isSafeInteger(v.state_revision) && Number(v.state_revision) > 0 && !!v.lifecycle_status;
  return v.issue_run_id === '' && v.authority_digest === '' && v.state_revision === 0
    && v.lifecycle_status === '' && !v.lifecycle_terminal && (v.initiation_status === 'pending'
      ? v.dispatch_status === 'dispatching' && !v.outcome_unknown : v.initiation_status === 'not_started'
        ? v.dispatch_status === 'returned' && !v.outcome_unknown : v.initiation_status === 'unknown' && v.outcome_unknown);
}
