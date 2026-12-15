export type WorkCompletionTrigger = 'none' | 'send-revision';
export type BrowserActionOutcome = { outcome: 'completed' }
  | { outcome: 'interrupted'; reason: 'departed' | 'check_conversation'; diagnostic?: unknown };

const stages = ['request', 'worker', 'automation', 'initial_inventory', 'reuse', 'direct_launch',
  'destination', 'navigation', 'renderer', 'composer', 'focus', 'revision_entry', 'send'];
const conditions = ['incomplete', 'rejected', 'unavailable', 'not_found', 'timeout', 'departed',
  'window_missing', 'identity_mismatch', 'unselected_addition', 'competing_additions', 'unexpected_addition',
  'editing', 'missing', 'ambiguous', 'navigation_mismatch', 'not_ready', 'action_unavailable', 'generating',
  'not_acquired', 'lost', 'draft', 'not_observed', 'empty', 'not_enabled', 'unconfirmed'];
const browserCodes = ['ORIGIN', 'URL', 'MESSAGE', 'UIA', 'LAUNCH', 'TARGET', 'DOCUMENT', 'READY',
  'FOCUS', 'DRAFT', 'SEND_READY', 'INPUT', 'SUBMIT'].map(code => 'WORK_POPUP_BROWSER_' + code);

function known(value: unknown, allowed: string[]) {
  return typeof value === 'string' && allowed.includes(value) ? value : 'unknown';
}

// Only closed vocabulary reaches Hub Log, including when the bridge rejects with arbitrary data.
export function browserDiagnostic(action: 'settings' | 'url' | 'revision', value: unknown, interrupted: boolean) {
  const result = value as { code?: unknown; diagnostic?: Record<string, unknown>;
    reason?: unknown; submission_uncertain?: unknown } | null;
  const detail = result?.diagnostic;
  const stage = known(detail?.stage, stages);
  const condition = known(detail?.condition, conditions);
  const route = known(detail?.route, ['none', 'dispatched', 'reused']);
  const review = result?.reason === 'check_conversation' || result?.submission_uncertain === true;
  const code = interrupted ? 'WORK_POPUP_BROWSER_INTERRUPTED'
    : typeof result?.code === 'string' && browserCodes.includes(result.code) ? result.code : 'WORK_POPUP_BROWSER_FAILED';
  return {
    operation: action === 'settings' ? 'open-page' : 'completion-url',
    code, review,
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
