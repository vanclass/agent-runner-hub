import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useContext, useImperativeHandle } from 'react';
import { ShortcutContext } from './shortcuts';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { readText } from '@tauri-apps/plugin-clipboard-manager';
import { HubDialog } from './HubDialog';
import { copyManagementText } from './ProjectDiagnostic';
import { useHubTranslation } from './i18n';
import { isWorkCompletionTrigger, normalizeWorkCompletionUrl, type BrowserActionOutcome,
  type WorkCompletionTrigger, type WorkCompletionUrl } from './workCompletionUrl';

export function WorkCompletionUrlSettings({ owner, lastTrigger, saveTrigger, scheduleOpenPage, readOnly }: {
  readOnly?: boolean;
  scheduleOpenPage: <T>(open: () => Promise<T>) => Promise<T>;
  owner: { readonly workCompletionUrl?: WorkCompletionUrl; setWorkCompletionUrl(value: WorkCompletionUrl): void };
  lastTrigger: WorkCompletionTrigger;
  saveTrigger: (trigger: WorkCompletionTrigger) => void;
}) {
  const { t } = useHubTranslation();
  const [draft, setDraft] = useState<WorkCompletionUrl>();
  const [invalid, setInvalid] = useState(false);
  const [feedback, setFeedback] = useState<'copied' | 'copyFailed' | 'pasteFailed' | 'openFailed' | 'openInterrupted'>();
  const urlId = useId();
  const urlInput = useRef<HTMLInputElement>(null);
  const focusUrlInput = useCallback(() => {
    urlInput.current?.focus();
    urlInput.current?.select();
  }, []);
  const label = t('completionUrl.title');
  const saved = owner.workCompletionUrl;
  const openUrl = draft && normalizeWorkCompletionUrl(draft.url, 'none');
  const urlCharacters = Array.from(draft?.url ?? '');
  const urlTailStart = Math.max(0, urlCharacters.length - 16);
  const copyLabel = t(feedback === 'copied' ? 'operations.copied' : 'completionUrl.copy');
  const pasteLabel = t('completionUrl.paste');
  const openLabel = t('completionUrl.openPage');
  const triggerLabel = (trigger: WorkCompletionTrigger) =>
    t(trigger === 'send-revision' ? 'completionUrl.sendRevision' : 'completionUrl.none');

  const context = useContext(ShortcutContext);
  const bindings = context?.shortcuts;
  const title = [
    saved?.url ? `${saved.url}\n${triggerLabel(saved.trigger)}` : label,
    bindings?.bookmark && `${t('shortcuts.bookmark')} (${bindings.bookmark})`,
    bindings?.openUrl && `${t('shortcuts.openUrl')} (${bindings.openUrl})`,
  ].filter(Boolean).join('\n');
  useImperativeHandle(context?.url, () => ({
    bookmark: open,
    openUrl() {
      const value = owner.workCompletionUrl;
      const url = value && normalizeWorkCompletionUrl(value.url, 'none');
      if (url) void openPage(url);
      else showDraft(value, Boolean(value?.url.trim()));
    },
  }));

  function open() {
    const value = saved ?? initialValue();
    if (!saved && !readOnly) owner.setWorkCompletionUrl(value);
    showDraft(value);
  }

  function initialValue(): WorkCompletionUrl {
    return { url: '', trigger: readOnly ? 'none' : lastTrigger };
  }

  function showDraft(value = initialValue(), invalidUrl = false) {
    setInvalid(invalidUrl);
    setFeedback(undefined);
    setDraft(value);
  }

  function close() {
    setDraft(undefined);
  }

  useEffect(() => {
    if (feedback !== 'copied') return;
    const timer = window.setTimeout(() => setFeedback(undefined), 1800);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  async function copyUrl(url: string) {
    const input = urlInput.current;
    setFeedback(undefined);
    try {
      await copyManagementText(url);
      if (urlInput.current === input) setFeedback('copied');
    } catch {
      if (urlInput.current === input) setFeedback('copyFailed');
    }
  }

  async function pasteUrl() {
    const input = urlInput.current;
    setFeedback(undefined);
    try {
      const url = isTauri() ? await readText() : await navigator.clipboard.readText();
      if (urlInput.current !== input) return;
      setInvalid(false);
      setDraft(current => current && { ...current, url });
    } catch {
      if (urlInput.current === input) setFeedback('pasteFailed');
    }
  }

  async function openPage(url: string) {
    const input = urlInput.current;
    setFeedback(undefined);
    try {
      const result = await scheduleOpenPage(() =>
        invoke<BrowserActionOutcome>('work_completion_url', { url, action: 'open_new_tab' }));
      if (result.outcome === 'interrupted' && urlInput.current === input) setFeedback('openInterrupted');
    } catch {
      if (urlInput.current === input) setFeedback('openFailed');
    }
  }

  return <>
    <button type="button" className={`work-url-bookmark${saved?.url ? ' configured' : ''}`}
      aria-label={label} aria-haspopup="dialog" title={title}
      onClick={open}>
      <svg width="19" height="19" viewBox="0 0 16 16" aria-hidden="true">
        <path d="M4 2.5h8v11L8 11l-4 2.5z" stroke="currentColor" strokeLinejoin="round" fill="none" />
      </svg>
    </button>
    {!draft && feedback === 'openFailed' && <span role="alert">{t('completionUrl.openFailed')}</span>}
    {!draft && feedback === 'openInterrupted' && <span role="status">{t('completionUrl.openInterrupted')}</span>}
    {draft && <HubDialog className="work-url-dialog" title={label} showCloseButton={false}
      initialFocus={focusUrlInput} onClose={close}>
      <form noValidate onSubmit={event => {
        event.preventDefault();
        if (readOnly) return;
        const url = normalizeWorkCompletionUrl(draft.url, draft.trigger);
        if (url === undefined) { setInvalid(true); return; }
        owner.setWorkCompletionUrl({ url, trigger: draft.trigger });
        saveTrigger(draft.trigger);
        close();
      }}>
        <div className="work-url-field">
          <label htmlFor={urlId}>{t('completionUrl.url')}</label>
          <div className="work-url-control">
            <div className="work-url-editor">
              <input id={urlId} ref={urlInput} readOnly={readOnly} type="url" value={draft.url} title={draft.url || undefined}
                aria-invalid={invalid} spellCheck={false} aria-describedby={invalid ? 'work-url-error' : undefined}
                onChange={event => { setInvalid(false); setFeedback(undefined); setDraft({ ...draft, url: event.target.value }); }} />
              <div className="work-url-display" aria-hidden="true">
                <span>{urlCharacters.slice(0, urlTailStart).join('')}</span>
                <span>{urlCharacters.slice(urlTailStart).join('')}</span>
              </div>
            </div>
            <button type="button" title={copyLabel} aria-label={copyLabel} disabled={!draft.url.trim()}
              onClick={() => void copyUrl(draft.url)}>
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                {feedback === 'copied'
                  ? <path d="m3.5 8 3 3 6-6" />
                  : <>
                    <rect x="5.5" y="5.5" width="7.5" height="7.5" rx="1.5" />
                    <path d="M10.5 3H4.5A1.5 1.5 0 0 0 3 4.5v6" />
                  </>}
              </svg>
            </button>
            <button type="button" disabled={readOnly} title={pasteLabel} aria-label={pasteLabel} onClick={() => void pasteUrl()}>
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <rect x="5.5" y="1.5" width="5" height="3" rx="1" />
                <path d="M5.5 3H4a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V4a1 1 0 0 0-1-1h-1.5M8 6v5m-2-2 2 2 2-2" />
              </svg>
            </button>
            <button type="button" title={openLabel} aria-label={openLabel} disabled={!openUrl}
              onClick={() => { if (openUrl) void openPage(openUrl); }}>
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M8 4H4.5A1.5 1.5 0 0 0 3 5.5v6A1.5 1.5 0 0 0 4.5 13h6a1.5 1.5 0 0 0 1.5-1.5V8m-4 0 5-5m-4 0h4v4" />
              </svg>
            </button>
          </div>
        </div>
        <label>{t('completionUrl.trigger')}
          <select value={readOnly && !saved ? '' : draft.trigger} disabled={readOnly} onChange={event => {
            const trigger = event.target.value;
            if (isWorkCompletionTrigger(trigger)) { setInvalid(false); setDraft({ ...draft, trigger }); }
          }}>
            {readOnly && !saved && <option value="">{t('quick.unset')}</option>}
            <option value="none">{triggerLabel('none')}</option>
            <option value="send-revision">{triggerLabel('send-revision')}</option>
          </select>
        </label>
        {invalid && <p id="work-url-error" role="alert">
          {t(draft.trigger === 'send-revision' ? 'completionUrl.invalidConversation' : 'completionUrl.invalidUrl')}
        </p>}
        <span className="work-url-copy-status" role="status">{feedback === 'copied' ? copyLabel : ''}</span>
        {(feedback === 'copyFailed' || feedback === 'openFailed') && <p role="alert">
          {t(feedback === 'copyFailed' ? 'preview.copyFailed' : 'completionUrl.openFailed')}
        </p>}
        {feedback === 'pasteFailed' && <p role="alert">{t('composer.pasteFailed')}</p>}
        {feedback === 'openInterrupted' && <p role="status">{t('completionUrl.openInterrupted')}</p>}
        <div className="work-url-actions">
          <button type="button" disabled={readOnly} onClick={() => {
            setInvalid(false);
            setFeedback(undefined);
            setDraft({ ...draft, url: '' });
            urlInput.current?.focus();
          }}>
            {t('completionUrl.reset')}
          </button>
          <button type="button" onClick={close}>{t('menu.cancel')}</button>
          <button type="submit" disabled={readOnly} data-hub-primary>{t('completionUrl.save')}</button>
        </div>
      </form>
    </HubDialog>}
  </>;
}
