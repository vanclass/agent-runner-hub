import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore,
  type MouseEventHandler, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { invoke } from '@tauri-apps/api/core';
import { readReferenceImage, showReferenceImage, subscribeReferenceImage } from './agentReferenceImages';
import { localReferenceKey, type AgentReference } from './agentReferences';
import { FocusedViewer } from './FocusedViewer';
import { HubContextMenu, type ContextMenuAnchor } from './HubContextMenu';
import { t, type MessageKey } from './i18n';
import { useOriginalFile } from './OriginalFile';
import { LocalPreviews, type LocalPreview } from './localPreviews';
import { LocalPreviewViewer } from './LocalPreviewViewer';
import { attachmentName, previewFormat } from './previewCatalog';

export class AgentReferencePreviews {
  private listeners = new Map<string, Set<() => void>>();
  readonly previews = new LocalPreviews<string>(path => this.listeners.get(path)?.forEach(notify => notify()), true);

  subscribe(path: string, notify: () => void) {
    const listeners = this.listeners.get(path) ?? new Set();
    listeners.add(notify);
    this.listeners.set(path, listeners);
    return () => {
      listeners.delete(notify);
      if (listeners.size) return;
      this.listeners.delete(path);
      this.previews.release(path);
    };
  }

  load(path: string) { this.previews.load(localReferenceKey(path), path); }
}

export const AgentReferenceScope = createContext<AgentReferencePreviews | undefined>(undefined);

function usePreview(scope: AgentReferencePreviews, path: string) {
  const key = localReferenceKey(path);
  return useSyncExternalStore(useCallback(notify => scope.subscribe(key, notify), [scope, key]),
    () => scope.previews.get(key));
}

function useImagePreview(path: string) {
  return useSyncExternalStore(useCallback(notify => subscribeReferenceImage(path, notify), [path]),
    () => readReferenceImage(path));
}

type Props = { reference: AgentReference; copy: (text: string) => void; children: ReactNode; inline?: boolean };

type ReferenceControl = Props & { scope: AgentReferencePreviews; onContextMenu?: MouseEventHandler<HTMLButtonElement> };
type FileNotice = { key: MessageKey; error?: boolean };

export function AgentReferenceView(props: Props) {
  const scope = useContext(AgentReferenceScope);
  if (!scope) return props.inline ? <span className="agent-local-image">{props.children}</span> : props.children;
  if (props.reference.kind !== 'local') return <ReferenceLink {...props} scope={scope} />;
  return <LocalReference key={props.reference.target} {...props} scope={scope} />;
}

function LocalReference(props: Props & { scope: AgentReferencePreviews }) {
  const [anchor, setAnchor] = useState<ContextMenuAnchor>();
  const [notice, setNotice] = useState<FileNotice>();
  const Control = props.inline ? InlineImage : ReferenceLink;
  return <>
    <Control {...props} onContextMenu={event => {
      event.preventDefault();
      event.stopPropagation();
      if (notice?.key === 'originalFile.working') return;
      setNotice(undefined);
      setAnchor({ x: event.clientX, y: event.clientY, invoker: event.currentTarget });
    }} />
    {(anchor || notice?.key === 'originalFile.working') && <ReferenceMenu reference={props.reference} anchor={anchor}
      dismiss={() => setAnchor(undefined)} notify={setNotice} />}
    {notice && <ReferenceNotice notice={notice} clear={setNotice} />}
  </>;
}

function ReferenceMenu({ reference, anchor, dismiss, notify }: {
  reference: AgentReference; anchor?: ContextMenuAnchor; dismiss: () => void; notify: (value?: FileNotice) => void;
}) {
  const path = reference.target;
  const file = useOriginalFile({ path }, anchor ? 'menu' : undefined, notify);
  if (!anchor) return null;
  const groups = file.directory ? [[{
    id: 'openFolder', label: t('originalFile.openFolder'), icon: file.item('reveal').icon,
    select: () => {
      notify({ key: 'originalFile.working' });
      void openReference(reference).then(() => notify(), () => notify({ key: 'originalFile.failed', error: true }));
    },
  }], [file.item('path')]] : file.groups;
  return <HubContextMenu anchor={anchor} label={attachmentName(path)} groups={groups} onDismiss={dismiss}
    dismissOnInvokerClick />;
}

function ReferenceNotice({ notice, clear }: { notice: FileNotice; clear: (value: undefined) => void }) {
  useEffect(() => {
    if (notice.key === 'originalFile.working') return;
    // 알림 표시 시간을 늘리면 더 오래 보이고 줄이면 더 빨리 사라진다.
    const duration = notice.error ? 5000 : 1800;
    const timer = setTimeout(() => clear(undefined), duration);
    return () => clearTimeout(timer);
  }, [notice, clear]);
  return <output className="agent-file-notice" role={notice.error ? 'alert' : 'status'}>{t(notice.key)}</output>;
}

function ReferenceLink({ reference, copy, children, scope, onContextMenu }: ReferenceControl) {
  const [dialog, setDialog] = useState<{ preview: boolean; host: Element }>();
  const pending = useRef(false);
  const { kind, target, original } = reference;
  return <>
    <button type="button" className="agent-reference" title={original} onContextMenu={onContextMenu} onClick={async event => {
      const host = event.currentTarget.closest('.hub') ?? document.body;
      if (pending.current) return;
      if (kind === 'local' && previewFormat(target)) {
        setDialog({ preview: true, host });
      } else if (kind === 'relative') {
        setDialog({ preview: false, host });
      } else {
        pending.current = true;
        try { await openReference(reference); }
        catch { setDialog({ preview: false, host }); }
        finally { pending.current = false; }
      }
    }}>{children}</button>
    {dialog && createPortal(dialog.preview ?
      <ReferencePreview scope={scope} reference={reference} copy={copy} close={() => setDialog(undefined)} /> :
      <ReferenceFailure reference={reference} copy={copy} close={() => setDialog(undefined)} />, dialog.host)}
  </>;
}

function InlineImage({ reference, copy, children, scope, onContextMenu }: ReferenceControl) {
  const { target, original } = reference;
  const preview = useImagePreview(target);
  const node = useRef<HTMLSpanElement>(null);
  const [host, setHost] = useState<Element>();
  const [broken, setBroken] = useState<string>();
  const [size, setSize] = useState<{ width: number; height: number }>();
  useEffect(() => {
    if (!node.current) return;
    let hide: (() => void) | undefined;
    let disposed = false;
    const observer = new IntersectionObserver(entries => {
      if (disposed) return;
      if (entries.at(-1)?.isIntersecting) hide ??= showReferenceImage(target);
      else {
        hide?.();
        hide = undefined;
      }
    });
    observer.observe(node.current);
    return () => { disposed = true; observer.disconnect(); hide?.(); };
  }, [target]);
  const image = preview?.kind === 'image' && preview.url !== broken ? preview.url : undefined;
  const placeholder = !image && (!preview || preview.kind === 'loading') ? size : undefined;
  return <span className="output-image agent-local-image" ref={node}>
    <button type="button" className={image ? 'output-image-open agent-image-open' :
      placeholder ? 'agent-reference output-image-pending' : 'agent-reference'}
      style={placeholder && { width: `min(${placeholder.width}px, calc(var(--image-limit) * ${placeholder.width} / ${placeholder.height}))`,
        aspectRatio: `${placeholder.width} / ${placeholder.height}` }}
      aria-label={t('preview.openReference', { name: typeof children === 'string' && children || attachmentName(target) })}
      title={original} onContextMenu={onContextMenu} onClick={event => setHost(event.currentTarget.closest('.hub') ?? document.body)}>
      {image ? <><img src={image} alt={typeof children === 'string' ? children : ''} draggable={false} loading="lazy"
        onLoad={({ currentTarget }) => setSize({ width: currentTarget.naturalWidth, height: currentTarget.naturalHeight })}
        onError={() => setBroken(image)} /><span aria-hidden="true" /></> : children || attachmentName(target)}
    </button>
    {!image && preview && preview.kind !== 'loading' && <span role="status"> · {t('preview.unavailable')}</span>}
    {host && createPortal(<ReferencePreview scope={scope} reference={reference} copy={copy} broken={broken}
      inline close={() => setHost(undefined)} />, host)}
  </span>;
}

function openReference({ kind, target }: AgentReference) {
  return invoke<void>('agent_reference_open', { reference: { kind, target } });
}

type DialogProps = { reference: AgentReference; copy: Props['copy']; close: () => void };

type ReferencePreviewProps = DialogProps & {
  scope: AgentReferencePreviews; broken?: string; inline?: boolean;
};

function ReferencePreview(props: ReferencePreviewProps) {
  return previewFormat(props.reference.target)?.category === 'image' ? <ImageReferencePreview {...props} /> :
    <DocumentReferencePreview {...props} />;
}

function ImageReferencePreview(props: Omit<ReferencePreviewProps, 'scope'>) {
  const { target } = props.reference;
  const preview = useImagePreview(target);
  useLayoutEffect(() => showReferenceImage(target, true), [target]);
  return <ReferenceResult {...props} preview={preview} />;
}

function DocumentReferencePreview({ scope, ...props }: ReferencePreviewProps) {
  const { target } = props.reference;
  const preview = usePreview(scope, target);
  useEffect(() => scope.load(target), [scope, target]);
  return <ReferenceResult {...props} preview={preview} />;
}

function ReferenceResult({ reference, copy, close, broken, inline, preview }: Omit<ReferencePreviewProps, 'scope'> & {
  preview?: LocalPreview;
}) {
  const { target } = reference;
  const directory = !inline && preview?.kind === 'unavailable' && preview.reason === 'directory';
  const [directoryFailed, setDirectoryFailed] = useState(false);
  const attempted = useRef(false);
  useEffect(() => {
    if (!directory || attempted.current) return;
    attempted.current = true;
    void openReference(reference).then(close, () => setDirectoryFailed(true));
  }, [directory, reference, close]);
  if (preview?.kind === 'unavailable' && !directory || directoryFailed ||
    preview?.kind === 'image' && preview.url === broken) {
    return <ReferenceFailure reference={reference} copy={copy} close={close} allowSystem={!directoryFailed} />;
  }
  return <LocalPreviewViewer name={attachmentName(target)} content={directory || !preview ? { kind: 'loading' } : preview}
    onDismiss={close} />;
}

function ReferenceFailure({ reference, copy, close, allowSystem }: DialogProps & { allowSystem?: boolean }) {
  const [opening, setOpening] = useState(false);
  const [failed, setFailed] = useState(false);
  const { original, kind } = reference;
  return <FocusedViewer name={t('preview.referenceUnavailable')} showTitle={false} onDismiss={close}>
    <p role="status">{kind === 'relative' ? t('preview.relativeReference') : t('preview.referenceUnavailable')}</p>
    <p className="agent-reference-path">{original}</p>
    {kind !== 'web' && <button type="button" onClick={() => copy(original)}>{t('preview.copyPath')}</button>}
    {allowSystem && <button type="button" disabled={opening} onClick={async () => {
      setOpening(true);
      try { await openReference(reference); close(); }
      catch { setFailed(true); setOpening(false); }
    }}>{t('preview.openAssociated')}</button>}
    {failed && <p role="status">{t('preview.associatedUnavailable')}</p>}
  </FocusedViewer>;
}
