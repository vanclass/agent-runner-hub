export type WorkCompletionTrigger = 'none' | 'send-revision';
export type BrowserActionOutcome = { outcome: 'completed' }
  | { outcome: 'interrupted'; reason: 'departed' | 'check_conversation' };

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
