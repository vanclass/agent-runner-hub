import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { directoryGuard, referenceFailure, type ReferenceContext } from './referenceContext';
import { invoke } from '@tauri-apps/api/core';
import { writeText } from '@tauri-apps/plugin-clipboard-manager';
import type { ContextMenuItem } from './HubContextMenu';
import type { GeneratedOriginal } from './runnerImages';
import { attachmentName } from './previewCatalog';
import { t, type MessageKey } from './i18n';

export type OriginalFile = {
  origin?: ReferenceContext;
  path?: string; byteLength?: number; digest?: string; revision?: string;
  generated?: GeneratedOriginal['generated'];
};
type Details = { byteLength: number; canOpen: boolean; canCopy: boolean };
type Notice = { key: MessageKey; error?: boolean };
const icons = {
  open: 'M13 3h8v8 M21 3L10 14 M10 5H4v15h15v-6',
  reveal: 'M3 6h7l2 3h9v11H3z M3 12h18',
  copyFile: 'M9 8h8l4 4v10H9z M16 8v5h5 M6 16H3V2h11v3',
  path: 'M10 14l4-4 M8 11l-3 3a4 4 0 0 0 6 6l3-3 M16 13l3-3a4 4 0 0 0-6-6l-3 3',
  saveAs: 'M12 3v12 M7 10l5 5 5-5 M4 15v5h16v-5',
  info: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18 M12 7v1 M11 11h1v5h1',
};
type Command = keyof typeof icons;
const labels: Record<Command, MessageKey> = {
  open: 'originalFile.open', reveal: 'originalFile.reveal', copyFile: 'originalFile.copyFile',
  path: 'originalFile.path', saveAs: 'originalFile.saveAs', info: 'originalFile.info',
};

// The caller owns the current preview or link lifetime. Inspect only when
// missing properties or native command availability are needed.
export function useOriginalFile(source: OriginalFile, demand: 'menu' | 'details' | undefined,
  notify: (notice?: Notice) => void, showInfo?: () => void, busy?: { current: boolean }) {
  const { path, revision, digest, generated, origin } = source;
  const byteLength = origin ? undefined : source.byteLength;
  const [lookup, setLookup] = useState<{ path: string; details?: Details; unavailable?: boolean; directory?: boolean }>();
  const request = useRef<{ path: string; result: Promise<Details> }>();
  const active = useRef<string>();
  useLayoutEffect(() => {
    active.current = path;
    if (request.current?.path !== path) request.current = undefined;
    setLookup(undefined);
    return () => { active.current = undefined; };
  }, [path]);
  const ownBusy = useRef(false);
  const pending = busy ?? ownBusy;
  const current = path && lookup?.path === path ? lookup : undefined;
  const needed = demand === 'menu' || demand === 'details' && byteLength == null;
  function inspect() {
    if (!request.current && path) {
      const result = invoke<Details>('original_file', { action: 'inspect', origin: directoryGuard(origin),
        source: { path, byteLength } });
      request.current = { path, result };
      const settle = (details?: Details, directory = false) => {
        if (active.current === path && request.current?.result === result) setLookup({ path, details, directory });
      };
      result.then(settle, error => {
        referenceFailure(origin, error);
        settle(undefined, error === 'directory');
      });
    }
    return request.current?.result;
  }
  useEffect(() => {
    if (needed && !current) inspect();
  }, [path, byteLength, needed, current]);

  const details = current?.details;
  const unavailable = !path || !!current && (!details || current.unavailable === true);
  async function run(id: Command) {
    if (id === 'info') return showInfo?.();
    if (pending.current || !path) return;
    pending.current = true;
    notify({ key: 'originalFile.working' });
    try {
      if (id === 'path') {
        await writeText(path);
        notify({ key: 'imageMenu.pathCopied' });
      } else {
        const checked = details ?? await inspect();
        if (active.current !== path) return;
        if (id === 'copyFile' && !checked?.canCopy) {
          notify({ key: 'originalFile.windows', error: true });
          return;
        }
        const action = id === 'copyFile' ? 'copy' : id === 'saveAs' ? 'save' : id;
        await invoke('original_file', { action, origin: directoryGuard(origin), source: {
          path, byteLength: origin ? undefined : (byteLength ?? checked?.byteLength),
          digest, revision: origin ? undefined : revision, generated,
        } });
        if (active.current === path) notify(id === 'copyFile' ? { key: 'originalFile.copied' } : undefined);
      }
    } catch (error) {
      referenceFailure(origin, error);
      if (active.current !== path) return;
      const missing = error === 'unavailable' || error === 'changed' || error === 'unreadable' || error === 'directory';
      if (missing) setLookup({ path, details, unavailable: true });
      const key = missing ? 'imageMenu.sourceFailed' : error === 'original' ? 'imageMenu.original'
        : error === 'destination' ? 'imageMenu.saveFailed' : error === 'clipboard' || id === 'path'
          ? 'imageMenu.copyFailed' : 'originalFile.failed';
      notify({ key, error: true });
    } finally { pending.current = false; }
  }
  function item(id: Command, header = false): ContextMenuItem {
    const reason = id === 'info' || id === 'path' && path ? undefined
      : unavailable ? 'originalFile.unavailable' : !details ? header ? undefined : 'originalFile.checking'
      : id === 'open' && !details.canOpen ? 'originalFile.unsupported'
      : id === 'copyFile' && !details.canCopy ? 'originalFile.windows' : undefined;
    return {
      id, label: t(labels[id]), disabled: !!reason, disabledReason: reason && t(reason),
      icon: <svg viewBox="0 0 24 24" stroke="currentColor" fill="none" strokeWidth="1.8"
        strokeLinecap="round" strokeLinejoin="round"><path d={icons[id]} /></svg>,
      select: () => { if (!reason) void run(id); },
    };
  }
  const groups = [[item('open'), item('reveal')], [item('copyFile'), item('path')],
    showInfo ? [item('saveAs'), item('info')] : [item('saveAs')]];
  return { groups, item, inspect, path, byteLength: byteLength ?? details?.byteLength, unavailable,
    directory: current?.directory, generated: !!generated };
}

function readableSize(bytes: number) {
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'];
  let value = bytes, index = 0;
  while (value >= 1024 && index < units.length - 1) { value /= 1024; index++; }
  return Number(value.toFixed(2)) + ' ' + units[index];
}

function DetailValue({ value, lines, label }: { value: string; lines: number; label: MessageKey }) {
  const ref = useRef<HTMLElement>(null);
  const [overflow, setOverflow] = useState(false);
  const [expanded, setExpanded] = useState(false);
  useLayoutEffect(() => {
    const node = ref.current!;
    const measure = () => {
      const exceeds = node.scrollHeight > Math.ceil(parseFloat(getComputedStyle(node).lineHeight) * lines);
      setOverflow(exceeds);
      if (!exceeds) setExpanded(false);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [value, lines]);

  const action = t(expanded ? 'imageInfo.collapse' : 'imageInfo.expand');
  return <div className="detail-value">
    <bdi ref={ref} style={expanded ? undefined : { WebkitLineClamp: lines }}>{value}</bdi>
    {overflow && <button type="button" aria-expanded={expanded} aria-label={action + ' · ' + t(label)}
      onClick={() => setExpanded(!expanded)}>{action}</button>}
  </div>;
}

export function OriginalDetails({ file }: { file: ReturnType<typeof useOriginalFile> }) {
  const { path, byteLength, unavailable } = file;
  const name = path && attachmentName(path);
  const dot = name?.lastIndexOf('.') ?? -1;
  const [result, setResult] = useState<MessageKey>();
  function copyRow(label: MessageKey, value: string, copy: MessageKey) {
    return <div><dt>{t(label)}</dt><dd>
      <DetailValue label={label} value={value} lines={label === 'imageInfo.filename' ? 2 : 3} />
      <button type="button" title={t(copy)} aria-label={t(copy)}
        onClick={() => writeText(value).then(() => setResult('imageInfo.copied'),
          () => setResult('imageMenu.copyFailed'))}>
        <svg aria-hidden="true" viewBox="0 0 24 24"><rect x="8" y="8" width="13" height="13" rx="2" />
          <path d="M15 5V3H3v12h2" /></svg>
      </button>
    </dd></div>;
  }
  return <>
    {name && copyRow('imageInfo.filename', name, 'imageInfo.copyName')}
    {path && copyRow('imageInfo.path', path, 'imageMenu.path')}
    {name && dot > 0 && dot < name.length - 1 &&
      <div><dt>{t('originalFile.extension')}</dt><dd><bdi>{name.slice(dot)}</bdi></dd></div>}
    {byteLength != null && <div><dt>{t('imageInfo.fileSize')}</dt>
      <dd title={t('imageInfo.bytes', { count: byteLength })}>{readableSize(byteLength)}</dd></div>}
    {unavailable && <div role="status">{t('originalFile.unavailable')}</div>}
    {result && <div role="status">{t(result)}</div>}
  </>;
}
