export type WorkCompletionTrigger = 'none' | 'send-revision';
export type BrowserActionOutcome = { outcome: 'completed'; diagnostic?: unknown }
  | { outcome: 'message_registered'; diagnostic?: unknown; reason?: unknown; submission_uncertain?: boolean }
  | { outcome: 'interrupted'; reason: 'departed' | 'check_conversation'; baseline?: unknown; diagnostic?: unknown };

const stages = ['request', 'worker', 'automation', 'direct_launch',
  'destination', 'navigation', 'renderer', 'composer', 'focus', 'revision_entry', 'send', 'registration'];
const conditions = ['incomplete', 'rejected', 'unavailable', 'not_found', 'timeout', 'departed',
  'identity_mismatch',
  'editing', 'missing', 'ambiguous', 'navigation_mismatch', 'not_ready', 'action_unavailable', 'generating',
  'not_acquired', 'lost', 'draft', 'not_observed', 'empty', 'not_enabled', 'unconfirmed', 'changed'];
const browserCodes = ['ORIGIN', 'URL', 'MESSAGE', 'UIA', 'LAUNCH', 'TARGET', 'DOCUMENT', 'READY',
  'FOCUS', 'DRAFT', 'SEND_READY', 'INPUT', 'SUBMIT'].map(code => 'WORK_POPUP_BROWSER_' + code);

function known(value: unknown, allowed: string[]) {
  return typeof value === 'string' && allowed.includes(value) ? value : 'unknown';
}

const checks = ['foreground', 'selection', 'window', 'traversal', 'unique_tab', 'tab', 'address_bar',
  'documents', 'empty_host', 'empty_set', 'ancillary_only', 'editing', 'conversation', 'address', 'page',
  'unique_page', 'document', 'composer', 'editor', 'ready', 'focus', 'set_focus', 'draft', 'buttons',
  'entry', 'content', 'invoke', 'enabled', 'pattern', 'registration'];

function observation(input: unknown) {
  if (!input || typeof input !== 'object') return 'unknown';
  const data = input as Record<string, unknown>;
  const count = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n <= 99999 ? n : 'u';
  const flags = ['document', 'editor', 'foreground', 'window', 'selected', 'tab', 'address', 'page', 'retained', 'focus']
    .map(key => data[key] === true ? '1' : data[key] === false ? '0' : 'u').join('');
  return `${count(data.raw)}:${count(data.eligible)}:${flags}`;
}

function revisionEvidence(detail?: Record<string, unknown>) {
  const data = detail?.evidence as Record<string, unknown> | undefined;
  const terminal = data?.terminal as Record<string, unknown> | undefined;
  const follow = data?.follow as Record<string, unknown> | undefined;
  let recovery = known(data?.recovery, ['absent', 'departed', 'same', 'replaced']);
  if ((recovery === 'same' || recovery === 'replaced') && (terminal?.document !== true
    || follow?.document !== true || follow.page !== true || follow.retained !== (recovery === 'same'))) {
    recovery = 'unknown';
  }
  const build = typeof detail?.build === 'number' && Number.isInteger(detail.build)
    && detail.build >= 0 && detail.build <= 0xffffffff ? detail.build.toString(16) : 'unknown';
  return `build/${build} phase/${known(data?.phase, ['pre', 'post'])} check/${known(terminal?.check, checks)}`
    + ` last/${observation(data?.last)} end/${observation(terminal)}`
    + (follow ? ` follow/${recovery}/${observation(follow)}/${known(follow.check, checks)}` : '');
}

// Only closed vocabulary reaches Hub Log, including when the bridge rejects with arbitrary data.
export function registrationDiagnostic(value: Extract<BrowserActionOutcome, { outcome: 'message_registered' }>) {
  const detail = value.diagnostic as Record<string, unknown> | undefined;
  const route = known(detail?.route, ['dispatched', 'reused']);
  return {
    operation: 'completion-url', code: 'WORK_POPUP_BROWSER_OBSERVED',
    cause: `revision registration/observed route/${route} delivery/unknown`, evidence: revisionEvidence(detail),
  };
}

export function browserDiagnostic(action: 'settings' | 'url' | 'revision', value: unknown, interrupted: boolean) {
  const result = value as { code?: unknown; diagnostic?: Record<string, unknown>;
    reason?: unknown; submission_uncertain?: unknown } | null;
  const detail = result?.diagnostic;
  const stage = known(detail?.stage, stages);
  const condition = known(detail?.condition, conditions);
  const route = known(detail?.route, ['none', 'dispatched', 'reused']);
  const review = result?.reason === 'check_conversation' || result?.submission_uncertain === true
    || (action === 'revision' && interrupted && result?.reason !== 'departed');
  const code = interrupted ? 'WORK_POPUP_BROWSER_INTERRUPTED'
    : typeof result?.code === 'string' && browserCodes.includes(result.code) ? result.code : 'WORK_POPUP_BROWSER_FAILED';
  return {
    operation: action === 'settings' ? 'open-page' : 'completion-url',
    code, review, evidence: action === 'revision' ? revisionEvidence(detail) : undefined,
    cause: `${action} ${stage}/${condition} route/${route}`
      + (detail?.timeout === true ? ' timeout' : '') + (review ? ' check_conversation' : ''),
  };
}

// An absent value is uninitialized. An initialized owner can have an empty URL.
export type WorkCompletionUrl = Readonly<{ url: string; trigger: WorkCompletionTrigger }>;

export function isWorkCompletionTrigger(value: unknown): value is WorkCompletionTrigger {
  return value === 'none' || value === 'send-revision';
}

export function normalizeWorkCompletionUrl(value: string, trigger: WorkCompletionTrigger): string | undefined {
  const text = value.trim();
  if (!text) return '';
  if (!/^https?:\/\//i.test(text) || /[\s\u0000-\u001f\u007f\\]/u.test(text)) return;
  try {
    const url = new URL(text);
    if (url.username || url.password) return;
    if (trigger === 'send-revision' && (url.origin !== 'https://chatgpt.com'
      || !/^\/(?:g\/g-p-[\w-]+\/)?c\/[\w-]+\/?$/.test(url.pathname))) return;
    return url.href;
  } catch { return; }
}

export function restoreWorkCompletionUrl(value: unknown): WorkCompletionUrl | undefined {
  if (!value || typeof value !== 'object' || !('url' in value) || !('trigger' in value)
    || typeof value.url !== 'string' || !isWorkCompletionTrigger(value.trigger)) return;
  const url = normalizeWorkCompletionUrl(value.url, value.trigger);
  return url === undefined ? undefined : { url, trigger: value.trigger };
}
