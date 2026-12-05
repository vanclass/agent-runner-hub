import { useEffect, useState, type ReactNode } from 'react';
import type { RunnerReferenceSelection, Candidate } from './referenceSelection';
import { t, tr } from './i18n';
import { LocalPreviewViewer } from './LocalPreviewViewer';
import { attachmentName, previewFormat } from './previewCatalog';
import { WorkloadConfirmation } from './WorkloadActionPresentation';

function referenceState(state: Candidate['phase']) {
  switch (state) {
    case 'capturing': return t('references.state.capturing');
    case 'staged': return t('references.state.staged');
    case 'registering': return t('references.state.registering');
    case 'removing': return t('references.state.removing');
    case 'removed': return t('references.state.removed');
    case 'cancelled': return t('references.state.cancelled');
    case 'queued': return t('references.state.queued');
    case 'pending-interaction': return t('references.state.interaction');
    case 'registered': return t('references.state.registered');
    case 'rejected': return t('references.state.rejected');
    case 'failed': return t('references.state.failed');
    case 'outcome-unknown': return t('references.state.unknown');
  }
}

export function ComposerAttachments({ selection, disabled, restoreDraft, draftEmpty, chooseFiles, children }: {
  selection: RunnerReferenceSelection; disabled: boolean; children: ReactNode;
  restoreDraft?: () => void; draftEmpty?: boolean; chooseFiles?: boolean;
}) {
  const [focusedKey, setFocusedKey] = useState<number>();
  const available = !disabled && selection.available;
  const items = selection.candidates.filter(item => !item.submitted && selection.state(item) !== 'cancelled'
    && (selection.state(item) !== 'removed' || !item.cancelRequested));
  const focused = items.find(item => item.key === focusedKey);
  useEffect(() => { if (!focused) setFocusedKey(undefined); }, [focused]);
  const focusedCategory = focused && previewFormat(focused.path)?.category;
  const focusedTransientKey = focusedCategory === 'pdf' || focusedCategory === 'archive' ? focused?.key : undefined;
  useEffect(() => {
    if (focusedTransientKey !== undefined) return () => selection.previews.release(focusedTransientKey);
  }, [selection, focusedTransientKey]);
  const focusedThumbnail = focused && selection.thumbnail(focused);
  const content = focusedThumbnail ? { kind: 'image' as const, url: focusedThumbnail }
    : focused && selection.previews.get(focused.key) || { kind: 'unavailable' as const, reason: 'unsupported' };
  return <div className="composer attachment-composer"
    onPaste={event => {
      if (event.defaultPrevented || !available || event.clipboardData.getData('text/plain')) return;
      const image = Array.from(event.clipboardData.items).find(item => item.type.startsWith('image/'))?.getAsFile();
      if (!image) return;
      event.preventDefault();
      void selection.captureImage(image);
    }}>
    <div className="composer-reference-content">
    {selection.interactiveRequest !== undefined && <section aria-label={t('attachments.runnerChoice')}>
      {selection.interaction
        ? <WorkloadConfirmation key={selection.interaction.interaction_id} interaction={selection.interaction}
          pending={selection.interactionBusy} respond={action => void selection.continueInteraction(action)} />
        : <button type="button" disabled={selection.interactionBusy}
          onClick={() => void selection.continueInteraction()}>{t('attachments.runnerChoice')}</button>}
      {selection.interactionDetail && <p role="status">{tr(selection.interactionDetail)}</p>}
    </section>}
    {chooseFiles && <button type="button" className="attachment-pick" disabled={!available}
      onClick={() => void selection.choose(false)}>{t('attachments.chooseFiles')}</button>}
    {restoreDraft && <button type="button" disabled={!available || !draftEmpty || selection.hasDraft}
      onClick={restoreDraft}>{t('composer.restoreFailedDraft')}</button>}
    {!!items.length && <ul className="pending-attachments" aria-label={t('attachments.pending')}>
      {items.map(item => { const state = selection.state(item), thumbnail = selection.thumbnail(item);
        const name = item.image ? t('references.clipboardNumber', { index: item.key }) : attachmentName(item.path);
        return <li className="attachment-chip" key={item.key}>
        <button type="button" className="attachment-open" title={item.path}
          aria-label={t('preview.open', { name: attachmentName(item.path) || t('references.clipboardNumber', { index: item.key }) })}
          onClick={() => {
            if (!item.image && previewFormat(item.path)) selection.previews.load(item.key, item.path);
            setFocusedKey(item.key);
          }}>
          {thumbnail && <img src={thumbnail} alt={item.image ? t('references.clipboardPreview', { index: item.key }) : name} />}
          <span>{name}</span>
        </button>
        {item.intent && state === 'staged' && <select value={item.intent} disabled={!available}
          aria-label={t('attachments.intent', { name })}
          onChange={event => {
            const value = event.currentTarget.value;
            if (value === 'file' || value === 'interactive' || value === 'full') selection.setIntent(item, value);
          }}>
          <option value="file">{t('attachments.asFile')}</option>
          <option value="interactive" disabled={!selection.supportsMedia('interactive')}>{t('attachments.asMedia')}</option>
          <option value="full" disabled={!selection.supportsMedia('full')}>{t('attachments.asFullMedia')}</option>
        </select>}
        {(state !== 'staged' || item.detail) && <span role="status">{referenceState(state)} {item.detail && tr(item.detail)}</span>}
        <button type="button" className="attachment-remove" disabled={!available || !!item.cancelRequested} aria-label={t('attachments.remove', { name: item.path || item.key })}
          onClick={() => void selection.cancel(item.key)}>×</button>
        {['registered', 'removed', 'failed', 'rejected'].includes(selection.state(item)) && <button type="button" disabled={!available}
          onClick={() => void selection.reconcile(item.key)}>{t('attachments.reconcile')}</button>}
        {(item.cancelRequested || state === 'outcome-unknown') && <button type="button" disabled={!available}
          onClick={() => void selection.refresh()}>{t('references.reconcile')}</button>}
      </li>; })}
    </ul>}
    {selection.otherPending.length > 0 && <div role="alert">{t('references.otherHelp')}
      <ul>{selection.otherPending.map(item => <li key={item.reference_id}>{item.display_name}</li>)}</ul>
      <button type="button" disabled={!available} onClick={() => selection.reviewOtherPending()}>{t('references.includeOthers')}</button>
    </div>}
    {selection.error && <p role="alert">{tr(selection.error)}</p>}
    </div>
    {children}
    {focused && <LocalPreviewViewer key={focused.key} name={attachmentName(focused.path) || undefined}
      content={content} onDismiss={() => setFocusedKey(undefined)} />}
  </div>;
}
