import { useEffect, useState, type ReactNode } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { readText } from '@tauri-apps/plugin-clipboard-manager';
import type { RunnerReferenceSelection, Candidate } from './referenceSelection';
import { t, msg } from './i18n';
import { LocalPreviewViewer } from './LocalPreviewViewer';
import { attachmentName, previewFormat } from './previewCatalog';
import { AttachmentIcon } from './AttachmentIcon';

export function ComposerAttachments({ selection, disabled, children, controls }: {
  controls?: ReactNode;
  selection: RunnerReferenceSelection; disabled: boolean;
  children: (readClipboardText: () => Promise<string | undefined>) => ReactNode;
}) {
  const [focusedKey, setFocusedKey] = useState<number>();
  async function readClipboardText() {
    try {
      return isTauri() ? await readText() : await navigator.clipboard.readText();
    } catch {
      selection.report(msg('composer.pasteFailed'));
    }
  }
  const available = !disabled && selection.available;
  const items = selection.candidates;
  const focused = items.find(item => item.key === focusedKey);
  useEffect(() => { if (!focused) setFocusedKey(undefined); }, [focused]);
  const focusedCategory = focused && !focused.folder ? previewFormat(focused.path)?.category : undefined;
  const focusedTransientKey = focusedCategory === 'pdf' || focusedCategory === 'archive' ? focused?.key : undefined;
  useEffect(() => {
    if (focusedTransientKey !== undefined) return () => selection.previews.release(focusedTransientKey);
  }, [selection, focusedTransientKey]);
  const focusedThumbnail = focused?.thumbnail;
  const content = focusedThumbnail ? { kind: 'image' as const, url: focusedThumbnail,
    mimeType: focused.image?.type, byteLength: focused.image?.size }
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
    {controls}
    {!!items.length && <ul className="pending-attachments" aria-label={t('attachments.pending')}>
      {items.map(item => { const thumbnail = selection.thumbnail(item);
        const name = item.image ? t('references.clipboardNumber', { index: item.key }) : attachmentName(item.path);
        return <li className="attachment-chip" key={item.key}>
        <div className="attachment-tile">
        <button type="button" className="attachment-open" title={item.path}
          aria-label={t('preview.open', { name: attachmentName(item.path) || name })}
          onClick={() => {
            if (!item.image && !item.folder && previewFormat(item.path)) selection.previews.load(item.key, item.path);
            setFocusedKey(item.key);
          }}>
          {thumbnail ? <img src={thumbnail} alt={item.image ? t('references.clipboardPreview', { index: item.key }) : name} />
            : <AttachmentIcon item={item} />}
          <span className="attachment-name" title={name}>{name}</span>
        </button>
        <button type="button" className="attachment-remove" disabled={!available || item.phase === 'outcome-unknown'} aria-label={t('attachments.remove', { name: item.path || item.key })}
          onClick={() => void selection.cancel(item.key)}>×</button>
        </div>
      </li>; })}
    </ul>}
    </div>
    {children(readClipboardText)}
    {focused && <LocalPreviewViewer key={focused.key}
      name={focused.source === 'clipboard' ? t('images.clipboard') : attachmentName(focused.path) || undefined}
      content={content} onDismiss={() => setFocusedKey(undefined)} />}
  </div>;
}
