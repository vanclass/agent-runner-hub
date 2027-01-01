import { useLayoutEffect, useState, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { HubContextMenu, type ContextMenuAnchor, type ContextMenuItem } from './HubContextMenu';
import type { useOriginalFile } from './OriginalFile';
import { t, type MessageKey } from './i18n';

type Target = ContextMenuAnchor & {
  modal: HTMLDialogElement;
  entry?: { name: string; path: string };
  selection?: string;
};

export function usePreviewMenu(file: ReturnType<typeof useOriginalFile>, title: string, text: string | undefined,
  notify: (notice: { key: MessageKey; error?: boolean }) => void) {
  const [target, setTarget] = useState<Target>();
  useLayoutEffect(() => setTarget(undefined), [file.path, text]);

  function open(event: MouseEvent<HTMLDialogElement>) {
    const element = event.target as HTMLElement;
    const modal = event.currentTarget;
    if (element.closest('dialog') !== modal || element.closest('input, textarea, .focused-image-viewport')) return;
    event.preventDefault();
    event.stopPropagation();
    const row = element.closest<HTMLElement>('[data-archive-path]');
    const content = element.closest('.preview-content');
    const range = window.getSelection();
    const selection = text !== undefined && content && range && !range.isCollapsed &&
      content.contains(range.anchorNode) && content.contains(range.focusNode) ? range.toString() : undefined;
    file.inspect();
    setTarget({
      modal, x: event.clientX, y: event.clientY, selection,
      invoker: element.closest<HTMLElement>('summary, button, [tabindex]') ?? modal,
      entry: row && { name: row.dataset.archiveName!, path: row.dataset.archivePath! } || undefined,
    });
  }

  function copy(id: string, key: MessageKey, value: string): ContextMenuItem {
    return {
      id, label: t(key), icon: file.item('copyFile').icon,
      select: async () => {
        try {
          await navigator.clipboard.writeText(value);
          notify({ key: 'imageInfo.copied' });
        } catch { notify({ key: 'preview.copyFailed', error: true }); }
      },
    };
  }

  if (!target) return { open };
  const { entry, selection, modal } = target;
  const [first, ...rest] = file.groups;
  const groups = entry ? [
    { heading: entry.name, items: [
      copy('entryName', 'preview.entryName', entry.name),
      copy('entryPath', 'preview.entryPath', entry.path),
    ] },
    { heading: title, items: first }, ...rest,
  ] : [...file.groups, [
    ...(selection ? [copy('selectedText', 'preview.selectedText', selection)] : []),
    ...(text !== undefined ? [copy('fullText', 'preview.fullText', text)] : []),
  ]];
  return { open, menu: <>
    {createPortal(<div className="image-menu-shield" />, modal)}
    <HubContextMenu anchor={target} modal={modal} label={title} groups={groups}
      onDismiss={() => setTarget(undefined)} />
  </> };
}
