import { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore,
  type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { invoke } from '@tauri-apps/api/core';
import { localReferenceKey, type AgentReference } from './agentReferences';
import { FocusedViewer } from './FocusedViewer';
import { t } from './i18n';
import { LocalPreviews } from './localPreviews';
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

type Props = { reference: AgentReference; copy: (text: string) => void; children: ReactNode; inline?: boolean };

export function AgentReferenceView(props: Props) {
  const scope = useContext(AgentReferenceScope);
  if (!scope) return props.inline ? <span className="agent-local-image">{props.children}</span> : props.children;
  return props.inline ? <InlineImage {...props} scope={scope} /> : <ReferenceLink {...props} scope={scope} />;
}

function ReferenceLink({ reference, copy, children, scope }: Props & { scope: AgentReferencePreviews }) {
  const [dialog, setDialog] = useState<{ preview: boolean; host: Element }>();
  const pending = useRef(false);
  const { kind, target, original } = reference;
  return <>
    <button type="button" className="agent-reference" title={original} onClick={async event => {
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

function InlineImage({ reference, copy, children, scope }: Props & { scope: AgentReferencePreviews }) {
  const { target, original } = reference;
  const preview = usePreview(scope, target);
  const node = useRef<HTMLSpanElement>(null);
  const [host, setHost] = useState<Element>();
  const [broken, setBroken] = useState<string>();
  useEffect(() => {
    if (preview || !node.current) return;
    const observer = new IntersectionObserver(entries => {
      if (node.current && entries.some(entry => entry.isIntersecting)) {
        observer.disconnect();
        scope.load(target);
      }
    });
    observer.observe(node.current);
    return () => observer.disconnect();
  }, [scope, target, !!preview]);
  const image = preview?.kind === 'image' && preview.url !== broken ? preview.url : undefined;
  return <span className="output-image agent-local-image" ref={node}>
    <button type="button" className={image ? 'output-image-open agent-image-open' : 'agent-reference'}
      aria-label={t('preview.openReference', { name: typeof children === 'string' && children || attachmentName(target) })}
      title={original} onClick={event => setHost(event.currentTarget.closest('.hub') ?? document.body)}>
      {image ? <><img src={image} alt={typeof children === 'string' ? children : ''} draggable={false}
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

function ReferencePreview({ reference, copy, close, scope, broken, inline }: DialogProps & {
  scope: AgentReferencePreviews; broken?: string; inline?: boolean;
}) {
  const { target } = reference;
  const preview = usePreview(scope, target);
  const directory = !inline && preview?.kind === 'unavailable' && preview.reason === 'directory';
  const [directoryFailed, setDirectoryFailed] = useState(false);
  const attempted = useRef(false);
  useEffect(() => scope.load(target), [scope, target]);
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
