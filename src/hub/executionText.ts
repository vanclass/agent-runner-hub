import type { Branch } from './executionTree';
import { t, type MessageKey } from './i18n';

type Label = Extract<MessageKey, `executionActivity.${string}`>;
const join = (...parts: string[]) => parts.filter(Boolean).join(' · ');

const roles = new Map(Object.entries({
  interpreter: 'Interpreter', issue_interpreter: 'Interpreter',
  planner: 'Planner', worker: 'Worker', reviewer: 'Reviewer',
  reviewer_plan: 'Plan Reviewer', plan_reviewer: 'Plan Reviewer', reviewer_revision: 'Revision Reviewer',
  revision_reviewer: 'Revision Reviewer', merge_resolver: 'Merge Resolver', reporter: 'Reporter',
  research: 'Researcher', researcher: 'Researcher', artist: 'Artist', art_director: 'Art Director',
  art_surveyor: 'Art Surveyor', language_director: 'Language Director', language_writer: 'Language Writer',
  design_advisor: 'Design Advisor', language_advisor: 'Language Advisor', balance_analyst: 'Balance Analyst',
}));
const operations = new Map<string, Label>([
  ['workloads', 'executionActivity.workloads'], ['workload_export', 'executionActivity.exportTask'], ['project_initialization', 'executionActivity.initProject'],
  ['new_project_initialization', 'executionActivity.initNewProject'], ['project_settings', 'executionActivity.projectSettings'],
  ['project_settings_apply', 'executionActivity.applySettings'], ['project_update', 'executionActivity.applySettings'],
  ['usage', 'executionActivity.usage'], ['settings_validation', 'executionActivity.settings'], ['settings', 'executionActivity.settings'],
  ['recovery', 'executionActivity.recovery'], ['auto_resume', 'executionActivity.autoResume'],
]);
const directActions = new Map<string, Label>([
  ['preparing', 'executionActivity.prepareSession'], ['sending', 'executionActivity.sendMessage'], ['running', 'executionActivity.generateResponse'],
  ['verified_live', 'executionActivity.generateResponse'],
]);
const recoveryPhases = new Map<string, Label>([
  ['Discovering recoverable IssueRuns', 'executionActivity.checkTarget'],
  ['Validating selected Direct Run', 'executionActivity.checkConditions'],
  ['선택한 Direct Run 검증 중', 'executionActivity.checkConditions'],
  ['Discovering recoverable Tasks', 'executionActivity.checkTarget'], ['복구 가능한 작업 검색 중', 'executionActivity.checkTarget'],
  ['Discovering retained Direct Runs', 'executionActivity.checkTarget'], ['보존된 Direct Run 검색 중', 'executionActivity.checkTarget'],
  ['Revalidating recovered Task', 'executionActivity.checkConditions'], ['복구된 작업 재검증 중', 'executionActivity.checkConditions'],
  ['Recovered Task validation', 'executionActivity.checkConditions'], ['복구 작업 검증', 'executionActivity.checkConditions'],
  ['Recovered Task restoration', 'executionActivity.restoreEnvironment'], ['복구 작업 복원', 'executionActivity.restoreEnvironment'],
  ['Restoring historical presentation', 'executionActivity.restoreHistory'], ['과거 표시 기록 복원 중', 'executionActivity.restoreHistory'],
]);
// V1/V2 carry Issue phase captions in detail. Match only complete Runner catalog
// entries for display, leaving the pending status and eligibility untouched.
const pendingPhases = new Map<string, Label>();
for (const [key, en, ko] of [
  ['executionActivity.verifying', 'Worker result verification', 'Worker 결과 검증'],
  ['executionActivity.reviewVerification', 'Candidate review verification', '후보 검토 결과 검증'],
  ['executionActivity.candidateValidation', 'Candidate validation', '후보 검증'],
  ['executionActivity.planValidation', 'Plan validation', '계획 검증'],
  ['executionActivity.revising', 'Plan revision', '계획 수정'],
  ['executionActivity.reviewPreparation', 'Candidate review preparation', '후보 검토 준비'],
  ['executionActivity.validationPreparation', 'Candidate verification preparation', '후보 검증 준비'],
  ['executionActivity.nextStage', 'Next cycle preparation', '다음 주기 준비'],
  ['executionActivity.groupPreparation', 'Work Group execution preparation', '작업 그룹 실행 준비'],
] as const) {
  for (const caption of [en, ko, 'Pending: ' + en, ko + ' 대기']) {
    pendingPhases.set(caption, key);
  }
}

const states = new Map<string, MessageKey>([
  ['admitted', 'executionActivity.admitted'],
  ['starting', 'executionActivity.starting'],
  ['preparing', 'executionActivity.preparing'],
  ['running', 'executionActivity.running'],
  ['verified_live', 'executionActivity.verified_live'],
  ['pending', 'executionActivity.pending'],
  ['waiting', 'executionActivity.waiting'],
  ['waiting_for_delegated_results', 'executionActivity.waiting_for_delegated_results'],
  ['waiting_for_input', 'executionActivity.waiting_for_input'],
  ['waiting_result', 'executionActivity.waiting_result'],
  ['checking', 'executionActivity.checking'],
  ['waiting_for_retry', 'executionActivity.waiting_for_retry'],
  ['resume_ready', 'executionActivity.resume_ready'],
  ['resuming', 'executionActivity.resuming'],
  ['interrupt_pending', 'executionActivity.interrupt_pending'],
  ['stopping', 'executionActivity.stopping'],
  ['paused', 'executionActivity.paused'],
  ['suspended', 'executionActivity.suspended'],
  ['blocked', 'executionActivity.blocked'],
  ['unverified', 'executionActivity.unverified'],
  ['unsettled', 'executionActivity.unsettled'],
  ['settling', 'executionActivity.settling'],
  ['terminated', 'executionActivity.terminated'],
  ['sending', 'executionActivity.sending'],
  ['requested', 'executionActivity.requested'],
  ['eligible', 'executionActivity.eligible'],
  ['claimed', 'executionActivity.claimed'],
  ['ready', 'executionActivity.resume_ready'],
  ['selected', 'executionActivity.selected'],
  ['checkpointed', 'executionActivity.checkpointed'],
  ['writing', 'executionActivity.sending'],
  ['continued', 'executionActivity.running'],
  ['resumed', 'executionActivity.running'],
  ['released', 'executionActivity.released'],
  ['authorization_required', 'executionActivity.authorization'],
  ['expired', 'executionActivity.expired'],
  ['exited', 'executionActivity.exited'],
  ['completed', 'executionActivity.completed'],
  ['failed', 'executionActivity.failed'],
  ['cancelled', 'executionActivity.cancelled'],
  ['aborted', 'executionActivity.aborted'],
  ['interrupted', 'executionActivity.interrupted'],
  ['stopped', 'executionActivity.stopped'],
  ['settled', 'executionActivity.settled'],
  ['retired', 'executionActivity.retired'],
]);
const internal = /^(?:runner|codex|claude|main|task[_-]run|issue[_-]run|(?:pure[_ -])?direct(?:[_ -]run)?|subagent[_-]run|operation|specialist|issue_role|work_group)$/i;

function statusTone({ kind, settlement, associations }: Branch['sample'], status: string, recovering: boolean) {
  if (status === 'failed') return 'failure';
  if (status === 'completed' && settlement === 'unsettled') return 'transition';
  if (recovering) return 'transition';
  switch (status) {
    case 'running': case 'verified_live': case 'continued': case 'resumed': case 'completed':
      return 'success';
    case 'starting': case 'preparing': case 'resuming': case 'settling': case 'sending':
    case 'checking': case 'waiting_result': case 'waiting_for_delegated_results':
    case 'writing': case 'selected': case 'checkpointed':
      return 'transition';
    case 'stopping':
      // Auto-resume also stops for independent account exhaustion.
      return associations.operation_category === 'auto_resume' ? 'neutral' : 'control';
    case 'waiting_for_input': case 'paused': case 'interrupt_pending': case 'aborted':
      return 'control';
    case 'cancelled':
      // A specialist can also be revoked automatically when its parent ends.
      return kind === 'specialist' ? 'neutral' : 'control';
    case 'interrupted':
    case 'blocked': case 'unverified': case 'unsettled': case 'terminated':
    case 'authorization_required': case 'expired':
      return 'exception';
    default: return states.has(status) || status === 'retained' ? 'neutral' : 'exception';
  }
}

function actor(value: string) {
  // Discard display decoration. Only a structured field can supply a repeat number.
  const name = value.replace(/^(?:Agent:\s*|Subagent\s+)/i, '').replace(/\s+#\d+$/, '');
  return roles.get(name.toLowerCase().replaceAll(' ', '_')) ?? name;
}

function suffix({ sample }: Branch, version: number) {
  const { kind, associations, invocation_ordinal: ordinal } = sample;
  if (kind === 'work_group') {
    const generation = associations.candidate_generation_id;
    if (generation && /^[1-9]\d*$/.test(generation) && generation !== '1') return ' #' + generation;
  }
  if (kind === 'issue_role' && version === 2 && ordinal !== undefined &&
      Number.isSafeInteger(ordinal) && ordinal > 1) return ' #' + ordinal;
  return '';
}

export function executionText(branch: Branch, version: number) {
  const { sample, ancestorGroup, ancestorTask, ancestorIssue } = branch;
  const { kind, name, detail, status, settlement, associations: a } = sample;
  const category = a.operation_category ?? name;
  const group = a.work_group_id ?? '';
  const recovery = (kind === 'operation' || kind === 'issue' || kind === 'task') &&
    (category === 'recovery' || category === 'auto_resume');
  const task = a.task_number && (!recovery || /^\d+$/.test(a.task_number))
    ? t('executionActivity.task', { id: a.task_number }) : '';
  const issue = a.run_id?.trim() && (kind === 'issue' || a.run_mode === 'issue-run')
    ? t('executionActivity.issue', { id: a.run_id }) : '';
  const role = kind === 'agent' || kind === 'issue_role' || kind === 'specialist' || kind === 'subagent_run';
  const direct = kind === 'direct' || kind === 'operation' && category === 'direct';
  const materials = kind === 'subagent_run' &&
    ['Finding and validating role inputs', '역할 입력 검색 및 검증 중'].includes(detail);
  const target = recovery ? issue || task : '';
  const action = direct ? directActions.get(status) : operations.get(category);
  const raw = actor(name.trim());
  const display = internal.test(raw) || raw.includes('_') ? '' : raw;
  let identity = join(group !== ancestorGroup ? group : '', a.task_number !== ancestorTask ? task : '');
  let title: string;
  if (target) title = target;
  else if (kind === 'task') title = task || t('executionActivity.taskFallback');
  else if (kind === 'issue') title = issue || t('executionActivity.issueFallback');
  else if (kind === 'work_group') title = group || display || t('executionActivity.group');
  else if (role) title = display || t(materials ? 'executionActivity.materials' : 'executionActivity.agent');
  else if (action) title = t(action);
  else if (direct) title = t('workloads.direct');
  else title = !a.operation_category && display ? display : t('executionActivity.operation');

  if (kind === 'task' || kind === 'work_group') identity = '';
  else if (target) identity = join(group !== ancestorGroup ? group : '',
    issue && a.task_number !== ancestorTask ? task : '');
  else if (kind !== 'issue' && a.run_id !== ancestorIssue) identity = join(issue, identity);
  const base = title;
  title += suffix(branch, version);
  const recovering = recovery && ['running', 'verified_live', 'resuming'].includes(status);
  // Direct's retained ExecRun maps consumed desktop authorization to waiting_for_input.
  const displayStatus = direct && a.execution_id && status === 'waiting_for_input' ? 'authorization_required' : status;
  const details = detail.split(' · ').map(part => part.trim());
  const phase = status === 'pending' && ['issue', 'work_group', 'issue_role'].includes(kind)
    ? pendingPhases.get(details.at(-1) ?? '') : undefined;
  if (phase) details.pop();
  const tone = phase ? 'transition' : statusTone(sample, displayStatus, recovering);
  const statusLabel = phase ?? (recovering ? 'executionActivity.recovering'
    : (kind === 'issue' || kind === 'work_group') && status === 'interrupted' ? 'executionActivity.disrupted'
    : states.get(displayStatus) ?? 'executionActivity.unverified');
  const current = status === 'retained' ? '' : t(statusLabel);
  const pendingCleanup = settlement === 'unsettled' && status !== 'unsettled' &&
    (status === 'completed' || (tone !== 'transition' && tone !== 'success'));
  const state = pendingCleanup && current ? join(current, t('executionActivity.cleanupPending')) : current;

  const redundant = new Set([title, base, group, ancestorGroup, task, issue, current, state]);
  if (role && (status === 'running' || status === 'verified_live')) {
    redundant.add('Turn execution');
    redundant.add('턴 실행');
  }
  for (const number of [a.task_number, ancestorTask]) {
    if (!number) continue;
    redundant.add('Task ' + number);
    redundant.add('작업 ' + number);
  }
  for (const id of [issue && a.run_id, ancestorIssue]) {
    if (!id) continue;
    redundant.add('IssueRun ' + id);
    redundant.add('Issue ' + id);
    redundant.add('이슈 ' + id);
  }
  if (status === 'settling') {
    for (const caption of ['Settling', '정리 중', 'Role settlement pending', '역할 실행 정산 대기 중']) redundant.add(caption);
  }
  if (status === 'waiting_result') {
    redundant.add('Checking result');
    redundant.add('결과 확인 중');
  }
  const parts = details.filter(part => {
    if (!part || redundant.has(part) || part === a.operation_category) return false;
    if (part === 'Agent: Main' || internal.test(part) && kind !== 'work_group') return false;
    if (role && actor(part) === base) return false;
    if (role && ancestorGroup && part.replace(/\s+#\d+$/, '') === ancestorGroup) return false;
    if ((kind === 'work_group' || kind === 'issue') && part.startsWith('Agent: ') &&
      branch.children.some(child => child.sample.kind === 'issue_role' && actor(child.sample.name) === actor(part))) return false;
    if (direct && ['Direct Turn preparation', 'Direct 턴 준비'].includes(part)) return false;
    if (status === 'waiting_for_input' && ['Waiting for required user action', '필수 사용자 작업 대기 중'].includes(part))
      return false;
    return true;
  });
  if ((recovery || kind === 'issue' && !issue && parts[0] === 'Discovering recoverable IssueRuns') && parts.length) {
    const phase = recoveryPhases.get(parts[0]);
    if (phase && target) parts[0] = t(phase);
    else if (phase) {
      title = t(phase);
      parts.shift();
    }
  }
  if (target && category === 'auto_resume') parts.unshift(t('executionActivity.autoResume'));
  if (recovery && !target && status === 'resuming') title = t('executionActivity.resumeWork');
  if (kind === 'work_group' && task) {
    // Runner puts the project before any phase in the group detail.
    parts.splice(Math.min(1, parts.length), 0, task);
  }
  const progress = parts.map(part => part.startsWith('Agent: ') ? actor(part) : part).join(' · ');
  const targetKind = issue ? 'issue' : 'task';
  const subject = direct ? 'direct' : role ? raw : target ? targetKind : kind;
  return { title, identity, progress, state, subject, tone, tooltip: join(title, identity, progress, state === title ? '' : state) };
}
