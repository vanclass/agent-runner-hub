import { useCallback, useRef, useState } from 'react';
import { HubDialog } from './HubDialog';
import { useHubTranslation } from './i18n';
import { isWorkCompletionTrigger, normalizeWorkCompletionUrl, type WorkCompletionTrigger, type WorkCompletionUrl } from './workCompletionUrl';

export function WorkCompletionUrlSettings({ owner, lastTrigger, saveTrigger }: {
  owner: { readonly workCompletionUrl?: WorkCompletionUrl; setWorkCompletionUrl(value: WorkCompletionUrl): void };
  lastTrigger: WorkCompletionTrigger;
  saveTrigger: (trigger: WorkCompletionTrigger) => void;
}) {
  const { t } = useHubTranslation();
  const [draft, setDraft] = useState<WorkCompletionUrl>();
  const [invalid, setInvalid] = useState(false);
  const urlInput = useRef<HTMLInputElement>(null);
  const focusUrlInput = useCallback(() => {
    urlInput.current?.focus();
    urlInput.current?.select();
  }, []);
  const label = t('completionUrl.title');
  const saved = owner.workCompletionUrl;
  const triggerLabel = (trigger: WorkCompletionTrigger) =>
    t(trigger === 'send-revision' ? 'completionUrl.sendRevision' : 'completionUrl.none');

  function open() {
    const value = saved ?? { url: '', trigger: lastTrigger };
    if (!saved) owner.setWorkCompletionUrl(value);
    setInvalid(false);
    setDraft(value);
  }

  function close() {
    // Close while the modal is still mounted so the browser restores opener focus.
    urlInput.current?.closest('dialog')?.close();
    setDraft(undefined);
  }

  return <>
    <button type="button" className={`work-url-bookmark${saved?.url ? ' configured' : ''}`}
      aria-label={label} aria-haspopup="dialog" title={saved?.url ? `${saved.url}\n${triggerLabel(saved.trigger)}` : label}
      onClick={open}>
      <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
        <path d="M4 2.5h8v11L8 11l-4 2.5z" stroke="currentColor" strokeLinejoin="round" fill="none" />
      </svg>
    </button>
    {draft && <HubDialog className="work-url-dialog" title={label} showCloseButton={false}
      initialFocus={focusUrlInput} onClose={close}>
      <form noValidate onSubmit={event => {
        event.preventDefault();
        const url = normalizeWorkCompletionUrl(draft.url, draft.trigger);
        if (url === undefined) { setInvalid(true); return; }
        owner.setWorkCompletionUrl({ url, trigger: draft.trigger });
        saveTrigger(draft.trigger);
        close();
      }}>
        <label>{t('completionUrl.url')}
          <input ref={urlInput} type="url" value={draft.url} aria-invalid={invalid} spellCheck={false}
            aria-describedby={invalid ? 'work-url-error' : undefined}
            onChange={event => { setInvalid(false); setDraft({ ...draft, url: event.target.value }); }} />
        </label>
        <label>{t('completionUrl.trigger')}
          <select value={draft.trigger} onChange={event => {
            const trigger = event.target.value;
            if (isWorkCompletionTrigger(trigger)) { setInvalid(false); setDraft({ ...draft, trigger }); }
          }}>
            <option value="none">{triggerLabel('none')}</option>
            <option value="send-revision">{triggerLabel('send-revision')}</option>
          </select>
        </label>
        {invalid && <p id="work-url-error" role="alert">
          {t(draft.trigger === 'send-revision' ? 'completionUrl.invalidConversation' : 'completionUrl.invalidUrl')}
        </p>}
        <div className="retention-actions">
          <button type="button" onClick={() => {
            setInvalid(false);
            setDraft({ ...draft, url: '' });
            urlInput.current?.focus();
          }}>
            {t('completionUrl.reset')}
          </button>
          <button type="submit">{t('completionUrl.save')}</button>
        </div>
      </form>
    </HubDialog>}
  </>;
}
