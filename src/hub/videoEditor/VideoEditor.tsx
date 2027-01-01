import { memo, useLayoutEffect, useRef, useState, type MutableRefObject } from 'react';
import { listen } from '@tauri-apps/api/event';
import { HubDialog } from '../HubDialog';
import type { VideoDropDestination } from '../hubFileDrop';
import { msg, useHubTranslation, type HubText, type MessageKey } from '../i18n';
import type { RunnerInstallation } from '../runnerInstallation';
import { EditedVideo } from './EditedVideo';
import { Diagnostic, useInspection } from './inspection';
import { ExportStatus } from './ExportStatus';
import { mediaIssue, nativeIssue, type Issue } from './mediaIssue';
import { PreviewLoading } from './PreviewLoading';
import { ShortcutList, editorCommand, nativeInput, type EditKey } from './shortcuts';
import { VideoMedia, videoEditorAvailable, type ExportSelection, type MediaOpen, type MediaStatus, type MediaReply } from './mediaService';
import { invoke } from '@tauri-apps/api/core';
import { VideoAssociations } from './VideoAssociations';
import { SaveIcon } from './videoCommands';
import { useOverlay } from './overlay';
import './videoEditor.css';

type Operation = { stage: 'checking' | 'installing' | 'opening' | 'releasing' | 'resuming' | 'choosing' };
const stageText = {
  checking: 'videoEditor.checking', installing: 'videoEditor.installing',
  releasing: 'videoEditor.closeVideo', resuming: 'videoEditor.checking',
  opening: 'videoEditor.opening', choosing: 'videoEditor.saveTitle',
} as const satisfies Record<Operation['stage'], MessageKey>;
const closeText = {
  waiting: 'videoEditor.waitingForOperation',
  closing: 'videoEditor.closing',
} as const satisfies Record<string, MessageKey>;

export const VideoEditor = memo(function VideoEditor({ visible, installation, videoDrop, onClose, standalone }: {
  standalone?: boolean;
  visible: boolean;
  installation: RunnerInstallation | null;
  videoDrop: MutableRefObject<VideoDropDestination | undefined>;
  onClose?: () => void;
}) {
  const { t, tr } = useHubTranslation();
  const [media] = useState(() => new VideoMedia());
  const available = videoEditorAvailable() && (!!standalone || !!installation);
  const launchPending = useRef(standalone);
  const [autoplayKey, setAutoplayKey] = useState<string>();
  const [help, setHelp] = useState(false);
  const dismissEdit = useRef<(() => void) | null>(null);
  const editKey = useRef<EditKey>(null);
  const [boundRoot, setBoundRoot] = useState<string>();
  const root = standalone ? '' : installation?.root;
  const pending = useRef<Promise<void>>();
  const closing = useRef(false);
  const [operation, setOperation] = useState<Operation>();
  const [closeState, setCloseState] = useState<keyof typeof closeText>();
  const stage = operation?.stage;
  const [readiness, setReadiness] = useState<string>();
  const [extensions, setExtensions] = useState<string[]>([]);
  const [dropHighlighted, setDropHighlighted] = useState(false);
  const [dropIssue, setDropIssue] = useState<HubText>();
  const inspection = useInspection(media);
  const { source } = inspection;
  const [issue, setIssue] = useState<Issue>();
  const [fullscreen, setFullscreen] = useState(false);
  const dedicated = '__VIDEO_EDITOR__' in window;
  const title = source?.name ?? t('videoEditor.title');
  useLayoutEffect(() => {
    if (!dedicated) return;
    document.title = title;
    void invoke('video_editor', { id: '', action: { kind: 'title', title } }).catch(() => setIssue(nativeIssue({})));
  }, [title, dedicated]);
  useOverlay(visible && fullscreen);
  const transitioning = useRef(false);

  function perform(next: Operation, action: () => Promise<void>) {
    if (!visible || pending.current || closing.current || transitioning.current) return;
    // Disabled controls lose focus to the document during native dialogs.
    const focused = document.activeElement;
    if (focused?.matches('button:not(.settings-close), select, input')) {
      focused.closest<HTMLDialogElement>('dialog.video-editor[open]')?.focus({ preventScroll: true });
    }
    setOperation(next);
    if (next.stage !== 'resuming') setIssue(undefined);
    setDropIssue(undefined);
    setDropHighlighted(false);
    const task = action().catch(error => {
      if (next.stage === 'resuming' || next.stage === 'checking' || next.stage === 'installing'
        || /^MEDIA_(SERVICE|PROCESS|RESPONSE)/.test(error?.code)) setReadiness(undefined);
      setIssue(nativeIssue(error));
    }).finally(() => {
      pending.current = undefined;
      setOperation(undefined);
    });
    pending.current = task;
  }

  const changed = !!source && root !== boundRoot;
  useLayoutEffect(() => {
    if (!visible || !available || root === undefined || changed) return;
    const reuse = boundRoot === root && readiness === 'ready';
    perform({ stage: reuse ? 'resuming' : 'checking' }, async () => {
      if (reuse && await media.resume(root)) return;
      await checkStatus(root);
    });
  }, [visible, available, root]);

  async function checkStatus(location: string) {
    setOperation({ stage: 'checking' });
    setReadiness(undefined);
    const reply = await media.status(location);
    setBoundRoot(location);
    setExtensions(reply.supported_extensions);
    await acceptStatus(reply, reply.supported_extensions.length > 0);
  }

  async function acceptStatus(reply: MediaReply<MediaStatus>, supported: boolean) {
    const status = reply.result?.status;
    const failure = status === 'installation_required' ? undefined : reply.result?.readiness_error;
    const accepted = reply.ok && !failure && !reply.error && !reply.response_error && supported;
    setReadiness(accepted ? status : undefined);
    setIssue(mediaIssue(reply, failure));
    if (launchPending.current && accepted && status === 'ready') {
      launchPending.current = false;
      setOperation({ stage: 'opening' });
      try {
        const opened = await media.openLaunch();
        setAutoplayKey(opened.preview?.assetKey);
        acceptOpen(opened);
      } catch (error) {
        setIssue(nativeIssue(error));
      }
    }
  }

  function install() {
    perform({ stage: 'installing' }, async () => {
      const reply = await media.install();
      await acceptStatus(reply, extensions.length > 0);
    });
  }

  function release() {
    if (!source || busy) return;
    perform({ stage: 'releasing' }, async () => {
      if (fullscreen) { await media.fullscreen(false); setFullscreen(false); }
      await media.release(source.assetKey);
      inspection.replace();
      if (available && root !== undefined && (changed || !readiness)) await checkStatus(root);
    });
  }

  function operationResult(reply: MediaReply<unknown>) {
    if (reply.error?.phase === 'readiness') setReadiness(undefined);
    setIssue(mediaIssue(reply));
  }

  function acceptOpen(opened: MediaOpen) {
    operationResult(opened.media);
    if (opened.preview && opened.media.result) inspection.replace(opened);
  }

  function acquire(open: () => Promise<MediaOpen | null>) {
    perform({ stage: 'opening' }, async () => {
      const opened = await open();
      if (opened) acceptOpen(opened);
    });
  }

  function save(assetKey: string, selection: ExportSelection) {
    perform({ stage: 'choosing' }, async () => {
      await media.save(t('videoEditor.saveTitle'), assetKey, selection);
    });
  }

  async function toggleFullscreen() {
    if (transitioning.current || closing.current || (!fullscreen && (!source || pending.current))) return;
    transitioning.current = true;
    try {
      await media.fullscreen(!fullscreen);
      setFullscreen(!fullscreen);
    } catch (error) {
      setIssue(nativeIssue(error));
    } finally {
      transitioning.current = false;
    }
  }

  const dismiss = useRef(close);
  dismiss.current = close;
  useLayoutEffect(() => {
    if (standalone || !('__VIDEO_EDITOR__' in window)) return;
    const stop = listen('video-dismiss', () => void dismiss.current());
    return () => { void stop.then(fn => fn()); };
  }, [standalone]);

  async function close() {
    if (closing.current || transitioning.current || !visible) return;
    closing.current = true;
    const running = pending.current;
    try {
      if (running) {
        setCloseState('waiting');
        await running;
      }
      setCloseState('closing');
      if (fullscreen) { await media.fullscreen(false); setFullscreen(false); }
      if (videoEditorAvailable()) await media.hide();
      setHelp(false);
      setDropIssue(undefined);
      setCloseState(undefined);
      onClose?.();
    } catch (error) {
      setIssue(nativeIssue(error));
      setCloseState(undefined);
    } finally {
      closing.current = false;
    }
  }

  const busy = !visible || !!stage || !!closeState;
  const activity = stage === 'resuming' || stage === 'choosing' ? null
    : closeState ? { message: t(closeText[closeState]) }
    : operation ? { message: t(stageText[operation.stage]) } : undefined;
  const canOpen = boundRoot === root && available && readiness === 'ready' && !busy;
  const extensionList = extensions.map(extension => `.${extension}`).join(', ');
  const supportsPath = (path: string) => extensions.includes(/\.([^.\\/]+)$/.exec(path)?.[1].toLowerCase() ?? '');
  useLayoutEffect(() => {
    if (!visible) {
      videoDrop.current = undefined;
      return;
    }
    if (!canOpen) setDropHighlighted(false);
    videoDrop.current = {
      hover: items => {
        const eligible = items && ('paths' in items
          ? items.paths.length === 1 && supportsPath(items.paths[0])
          : items.types.length === 1 && (items.types[0] === '' || items.types[0] === 'application/octet-stream'
            || items.types[0].startsWith('video/')));
        setDropHighlighted(canOpen && !pending.current && !closing.current && !!eligible);
      },
      drop: paths => {
        if (closeState || closing.current) setDropIssue(msg('videoEditor.dropClosing'));
        else if (stage || pending.current) setDropIssue(msg('videoEditor.dropBusy'));
        else if (!canOpen) setDropIssue(msg(readiness === 'installation_required'
          ? 'videoEditor.installRequired' : 'videoEditor.dropUnavailable'));
        else if (paths.length > 1) setDropIssue(msg('videoEditor.dropMultiple'));
        else if (!paths[0] || !supportsPath(paths[0])) setDropIssue(msg('videoEditor.dropUnsupported', { extensions: extensionList }));
        else acquire(() => media.openDrop(paths[0]));
      },
    };
  });
  useLayoutEffect(() => () => { videoDrop.current = undefined; }, [videoDrop]);
  function chooseVideo() {
    if (canOpen) acquire(() => media.open(t('videoEditor.openTitle'), t('videoEditor.videos')));
  }

  const feedback = <>
    {changed && <div role="alert">{t('videoEditor.installationChanged')}</div>}
    {source && !changed && readiness === 'installation_required' &&
      <button type="button" onClick={install} disabled={busy}>{t('videoEditor.install')}</button>}
    {(dropIssue || issue) && <div className="video-editor-issue" role="alert">
      {dropIssue && <div>{tr(dropIssue)}</div>}
      {issue && tr(issue.text)}
      {standalone && issue?.diagnostics.some(item => item.phase === 'probe'
        && item.native_classification === 'exit_nonzero') && <div>{t('videoEditor.sourceInvalid')}</div>}
      {!!issue?.diagnostics.length && <details>
        <summary>{t('videoEditor.details')}</summary>
        <ul>{issue.diagnostics.map((item, index) => <Diagnostic key={index} item={item} />)}</ul>
      </details>}
    </div>}
  </>;
  const tools = <>
    <ShortcutList open={help} toggle={() => setHelp(value => !value)} />
    <VideoAssociations />
    <button type="button" className="video-editor-eject" aria-label={t('videoEditor.closeVideo')}
      title={t('videoEditor.closeVideo')} disabled={!source || busy} onClick={release}>
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="currentColor">
        <path d="M10 2 1 13h18ZM1 15h18v3H1z" />
      </svg>
    </button>
  </>;
  return <HubDialog presented={visible} modeless={dedicated} showCloseButton={!dedicated} dismissOnBackdrop={!dedicated}
    initialFocus={dedicated ? dialog => dialog.focus() : undefined}
    className={'video-editor' + (fullscreen ? ' video-editor-fullscreen' : '')
    + (dropHighlighted ? ' video-editor-drop-active' : '')}
    title={t('videoEditor.title')} onClose={() => void (fullscreen ? toggleFullscreen() : close())}
    onKeyDown={event => {
      if (!visible || event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
      if (event.key === 'Escape') {
        if (event.repeat || help || dismissEdit.current) {
          event.preventDefault();
          event.stopPropagation();
          if (event.repeat) return;
          if (help) {
            setHelp(false);
            event.currentTarget.querySelector<HTMLButtonElement>('.video-editor-shortcuts button')?.focus();
          } else if (!event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey
            && !nativeInput(event)) {
            dismissEdit.current?.();
          }
          return;
        }
      }
      if (nativeInput(event)) return;
      if (event.key === 'Escape' && dedicated && !fullscreen) { event.preventDefault(); return; }
      if ((event.target as HTMLElement).closest('button, select, input, summary') &&
        ['Enter', ' '].includes(event.key)) return;
      const command = editorCommand(event);
      if (help) {
        if (command) event.preventDefault();
        return;
      }
      editKey.current?.(event, command);
      if (event.defaultPrevented) return;
      if (command) {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat && command === 'open') chooseVideo();
        return;
      }
      if ((event.target as HTMLElement).closest('select') && event.key !== 'Escape') return;
      const escape = fullscreen && event.key === 'Escape';
      const shortcut = (event.key.toLowerCase() === 'f' || event.key === 'Enter') && !event.ctrlKey && !event.metaKey && !event.altKey;
      if (escape || shortcut && source) {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) void toggleFullscreen();
      }
    }}>
    {!source && <div className="video-editor-tools">
      <ExportStatus />
      <button type="button" aria-label={t('videoEditor.saveMenu')} disabled><SaveIcon /></button>
      {tools}
    </div>}
    {source ? <EditedVideo tools={tools} media={media} retry={inspection.request} key={source.assetKey} source={source} visible={visible} busy={busy || !canOpen} save={save} activity={activity}
      dismissEdit={dismissEdit} editKey={editKey} autoplay={source.assetKey === autoplayKey}
      requestFrames={() => inspection.request('frames')} onDuration={inspection.duration}
      previewSettled={inspection.previewSettled}
      feedback={feedback} fullscreen={fullscreen} toggleFullscreen={() => void toggleFullscreen()} />
      : <div className="video-editor-stage video-editor-empty">
        <PreviewLoading activity={activity ?? undefined} />
        {!activity && (!available ? <p>{t(videoEditorAvailable() ? 'videoEditor.unavailable' : 'videoEditor.unsupported')}</p>
          : readiness === 'installation_required' ? <div>
            <p>{t('videoEditor.installRequired')}</p>
            <button type="button" onClick={install} disabled={busy}>{t('videoEditor.install')}</button>
          </div> : readiness === 'ready' && <button type="button" className="video-editor-open"
            aria-label={t('videoEditor.open')} disabled={!canOpen} onClick={chooseVideo}>
            <strong>{t('videoEditor.empty')}</strong>
            <span className="video-editor-drop-formats">{extensionList}</span>
          </button>)}
      </div>}
    {!source && feedback}
  </HubDialog>;
}, (previous, next) => !previous.visible && !next.visible);
