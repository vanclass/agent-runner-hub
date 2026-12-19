import { memo, useLayoutEffect, useRef, useState, type MutableRefObject } from 'react';
import { HubDialog } from '../HubDialog';
import type { VideoDropDestination } from '../hubFileDrop';
import { msg, useHubTranslation, type HubText, type MessageKey } from '../i18n';
import type { RunnerInstallation } from '../runnerInstallation';
import { EditedVideo, type SelectedVideo } from './EditedVideo';
import { ExportResult } from './ExportControls';
import { PreviewLoading } from './PreviewLoading';
import { ShortcutList, type HistoryCommand } from './shortcuts';
import { VideoMedia, videoEditorAvailable, type ExportSelection, type MediaDiagnostic, type MediaExport, type MediaOpen, type MediaStatus, type MediaReply } from './mediaService';
import { duration, timeLabel } from './timeline';
import './videoEditor.css';

type Operation = { stage: 'checking' | 'installing' | 'opening' | 'releasing' | 'resuming' }
  | { stage: 'saving'; mode: ExportSelection['mode'] };
type Issue = { text: HubText; diagnostics: MediaDiagnostic[] };
const stageText = {
  checking: 'videoEditor.checking', installing: 'videoEditor.installing',
  releasing: 'videoEditor.closeVideo', resuming: 'videoEditor.checking',
  opening: 'videoEditor.opening', saving: 'videoEditor.saving',
} as const satisfies Record<Operation['stage'], MessageKey>;
const closeText = {
  waitingForSave: 'videoEditor.waitingForSave',
  waiting: 'videoEditor.waitingForOperation',
  closing: 'videoEditor.closing',
} as const satisfies Record<string, MessageKey>;

const messages: Record<string, MessageKey> = {
  DESTINATION_EXISTS: 'videoEditor.destinationExists',
  DESTINATION_INVALID: 'videoEditor.destinationInvalid',
  DESTINATION_FORMAT_MISMATCH: 'videoEditor.destinationInvalid',
  SOURCE_DESTINATION_CONFLICT: 'videoEditor.destinationInvalid',
  SOURCE_CHANGED: 'videoEditor.sourceChanged',
  SOURCE_INVALID: 'videoEditor.sourceInvalid',
  DROP_NOT_ADMITTED: 'videoEditor.dropRetry',
  VIDEO_REQUIRED: 'videoEditor.sourceInvalid',
  STREAMS_UNSUPPORTED: 'videoEditor.sourceInvalid',
  TIMING_UNPROVEN: 'videoEditor.timingUnsupported',
  EDITOR_INSTALLATION_CHANGED: 'videoEditor.installationChanged',
  MEDIA_SERVICE_MISSING: 'videoEditor.unavailable',
  MEDIA_INSPECTION_UNSUPPORTED: 'videoEditor.inspectionUnsupported',
  VIDEO_EDIT_UNQUALIFIED: 'videoEditor.unsupported',
  FAST_FORMAT_UNSUPPORTED: 'videoEditor.fastUnavailable',
  FAST_BOUNDARY_UNSUPPORTED: 'videoEditor.fastBoundary',
  FAST_JOIN_UNSUPPORTED: 'videoEditor.fastJoin',
  EDITOR_FULLSCREEN_FAILED: 'videoEditor.fullscreenFailed',
};

function mediaIssue(reply: MediaReply<unknown>, readiness?: MediaDiagnostic): Issue | undefined {
  const diagnostics = [reply.error, reply.response_error, readiness, ...reply.cleanup_errors]
    .filter((item): item is MediaDiagnostic => !!item);
  if (!diagnostics.length && reply.ok) return undefined;
  const named = diagnostics.find(item => Object.hasOwn(messages, item.code));
  return { text: msg(named ? messages[named.code] : reply.response_error ? 'videoEditor.responseIssue' : 'videoEditor.issue'),
    diagnostics };
}

function nativeIssue(error: unknown): Issue {
  const value = error && typeof error === 'object'
    ? error as { code?: string; detail?: string; destination?: string } : undefined;
  const code = value?.code ?? 'HUB_MEDIA_UNAVAILABLE';
  return {
    text: value?.destination ? msg('videoEditor.unverified', { path: value.destination })
      : msg(messages[code] ?? (code === 'HUB_MEDIA_UNAVAILABLE' ? 'videoEditor.unavailable' : 'videoEditor.issue')),
    diagnostics: [{ code, phase: 'hub', detail: value?.detail ?? String(error) }],
  };
}

export const VideoEditor = memo(function VideoEditor({ visible, installation, videoDrop, onClose }: {
  visible: boolean;
  installation: RunnerInstallation | null;
  videoDrop: MutableRefObject<VideoDropDestination | undefined>;
  onClose: () => void;
}) {
  const { t, tr } = useHubTranslation();
  const [media] = useState(() => new VideoMedia());
  const available = videoEditorAvailable() && !!installation;
  const [help, setHelp] = useState(false);
  const dismissEdit = useRef<(() => void) | null>(null);
  const historyKey = useRef<HistoryCommand>(null);
  const [boundRoot, setBoundRoot] = useState<string>();
  const root = installation?.root;
  const pending = useRef<{ stage: Operation['stage']; task: Promise<void> }>();
  const closing = useRef(false);
  const [operation, setOperation] = useState<Operation>();
  const [closeState, setCloseState] = useState<keyof typeof closeText | 'review'>();
  const stage = operation?.stage;
  const [readiness, setReadiness] = useState<string>();
  const [extensions, setExtensions] = useState<string[]>([]);
  const [dropHighlighted, setDropHighlighted] = useState(false);
  const [dropIssue, setDropIssue] = useState<HubText>();
  const [source, setSource] = useState<SelectedVideo>();
  const [issue, setIssue] = useState<Issue>();
  const [result, setResult] = useState<MediaExport>();
  const [fullscreen, setFullscreen] = useState(false);
  const transitioning = useRef(false);

  function perform(next: Operation, action: () => Promise<void>) {
    if (!visible || pending.current || closing.current || transitioning.current) return;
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
    pending.current = { stage: next.stage, task };
  }

  const changed = !!source && root !== boundRoot;
  useLayoutEffect(() => {
    if (!visible || !available || !root || changed) return;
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
    acceptStatus(reply, reply.supported_extensions.length > 0);
  }

  function acceptStatus(reply: MediaReply<MediaStatus>, supported: boolean) {
    const status = reply.result?.status;
    const failure = status === 'installation_required' ? undefined : reply.result?.readiness_error;
    setReadiness(reply.ok && !failure && !reply.error && !reply.response_error && supported ? status : undefined);
    setIssue(mediaIssue(reply, failure));
  }

  function install() {
    perform({ stage: 'installing' }, async () => {
      const reply = await media.install();
      acceptStatus(reply, extensions.length > 0);
    });
  }

  function release() {
    if (!source || busy) return;
    perform({ stage: 'releasing' }, async () => {
      await media.release(source.assetKey);
      setSource(undefined);
      setResult(undefined);
      if (available && root && (changed || !readiness)) await checkStatus(root);
    });
  }

  function operationResult(reply: MediaReply<unknown>) {
    if (reply.error?.phase === 'readiness') setReadiness(undefined);
    setIssue(mediaIssue(reply));
  }

  function acquire(open: () => Promise<MediaOpen | null>) {
    perform({ stage: 'opening' }, async () => {
      const opened = await open();
      if (!opened) return;
      const { media: reply, preview } = opened;
      operationResult(reply);
      if (preview && reply.result) {
        setSource({ ...preview, probe: reply.result });
        setResult(undefined);
      }
    });
  }

  function save(assetKey: string, selection: ExportSelection) {
    perform({ stage: 'saving', mode: selection.mode }, async () => {
      setResult(undefined);
      const reply = await media.save(t('videoEditor.saveTitle'), assetKey, selection);
      if (!reply) return;
      setResult(reply.result?.published ? reply.result : undefined);
      operationResult(reply);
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

  async function close() {
    if (closing.current || transitioning.current || !visible) return;
    closing.current = true;
    const running = pending.current;
    try {
      if (running) {
        setCloseState(running.stage === 'saving' ? 'waitingForSave' : 'waiting');
        await running.task;
        if (running.stage === 'saving') {
          // Let the user see the destination or uncertainty even if Close was pressed during export.
          setCloseState('review');
          return;
        }
      }
      setCloseState('closing');
      if (videoEditorAvailable()) await media.hide();
      setHelp(false);
      setDropIssue(undefined);
      setCloseState(undefined);
      onClose();
    } catch (error) {
      setIssue(nativeIssue(error));
      setCloseState(undefined);
    } finally {
      closing.current = false;
    }
  }

  const busy = !visible || !!stage || !!closeState;
  const activity = stage === 'resuming' || closeState === 'review' ? null
    : closeState ? { message: t(closeText[closeState]) }
    : operation ? {
      message: t(stageText[operation.stage]),
      secondary: operation.stage === 'saving'
        ? t(operation.mode === 'fast' ? 'videoEditor.savingFast' : 'videoEditor.savingExact') : undefined,
    } : undefined;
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
  const tools = <div className="video-editor-tools">
    <button type="button" aria-label={t('videoEditor.open')} title={t('videoEditor.open')}
      disabled={!canOpen} onClick={() => acquire(() => media.open(t('videoEditor.openTitle'), t('videoEditor.videos')))}>
      <span aria-hidden="true">📂</span><span className="video-editor-open-label">{t('videoEditor.open')}</span>
    </button>
    <button type="button" aria-label={t('videoEditor.closeVideo')} title={t('videoEditor.closeVideo')}
      disabled={!source || busy} onClick={release}>
      <span aria-hidden="true">×</span><span className="video-editor-open-label">{t('videoEditor.closeVideo')}</span>
    </button>
    <ShortcutList open={help} toggle={() => setHelp(value => !value)} />
  </div>;
  const feedback = <>
    <div className="video-editor-status" role="status">
      {closeState === 'review' && t('videoEditor.settleResult')}
      {result && <ExportResult result={result} />}
    </div>
    {changed && <div role="alert">{t('videoEditor.installationChanged')}</div>}
    {source && !changed && readiness === 'installation_required' &&
      <button type="button" onClick={install} disabled={busy}>{t('videoEditor.install')}</button>}
    {(dropIssue || issue) && <div className="video-editor-issue" role="alert">
      {dropIssue && <div>{tr(dropIssue)}</div>}
      {issue && tr(issue.text)}
      {!!issue?.diagnostics.length && <details>
        <summary>{t('videoEditor.details')}</summary>
        <ul>{issue.diagnostics.map((item, index) => <li key={index}>
          <strong>{item.code}</strong> · {item.phase}
          {item.path && <div>{item.path}</div>}
          {item.detail && <div>{item.detail}</div>}
          {item.next_action && <div>{item.next_action}</div>}
        </li>)}</ul>
      </details>}
    </div>}
  </>;
  return <HubDialog presented={visible} className={'video-editor' + (fullscreen ? ' video-editor-fullscreen' : '')
    + (dropHighlighted ? ' video-editor-drop-active' : '')}
    title={t('videoEditor.title')} onClose={() => void (fullscreen ? toggleFullscreen() : close())}
    onKeyDown={event => {
      if (event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
      if (visible && event.ctrlKey) historyKey.current?.(event);
      if (event.defaultPrevented) return;
      if (event.key === 'Escape') {
        if (event.repeat || help || dismissEdit.current) {
          event.preventDefault();
          event.stopPropagation();
          if (event.repeat) return;
          if (help) setHelp(false);
          else if (!event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey
            && !(event.target as HTMLElement).closest('textarea, [contenteditable], input:not([type="range"])')) {
            dismissEdit.current?.();
          }
          return;
        }
      }
      const escape = fullscreen && event.key === 'Escape';
      const shortcut = event.key.toLowerCase() === 'f' && !event.ctrlKey && !event.metaKey && !event.altKey;
      if (escape || shortcut && source) {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) void toggleFullscreen();
      }
    }}>
    {source && <div className="video-editor-header">
      <span className="video-editor-source" title={source.name}>{source.name}</span>
      <span className="video-editor-length">{t('videoEditor.sourceDuration', { duration: timeLabel(duration(source.probe.source_range)) })}</span>
    </div>}
    {source ? <EditedVideo key={source.assetKey} source={source} visible={visible} busy={busy || !canOpen} save={save} activity={activity}
      dismissEdit={dismissEdit} historyKey={historyKey}
      tools={tools} feedback={feedback} fullscreen={fullscreen} toggleFullscreen={() => void toggleFullscreen()} />
      : <div className="video-editor-stage video-editor-empty">
        <PreviewLoading activity={activity ?? undefined} />
        {!activity && (!available ? <p>{t(videoEditorAvailable() ? 'videoEditor.unavailable' : 'videoEditor.unsupported')}</p>
          : readiness === 'installation_required' ? <div>
            <p>{t('videoEditor.installRequired')}</p>
            <button type="button" onClick={install} disabled={busy}>{t('videoEditor.install')}</button>
          </div> : readiness === 'ready' && <div>
            <p>{t('videoEditor.empty')}</p>
            <p className="video-editor-drop-formats">{extensionList}</p>
          </div>)}
      </div>}
    {!source && <>{feedback}{tools}</>}
  </HubDialog>;
}, (previous, next) => !previous.visible && !next.visible);
