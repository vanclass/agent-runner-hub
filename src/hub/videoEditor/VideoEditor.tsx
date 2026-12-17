import { useEffect, useLayoutEffect, useRef, useState, type MutableRefObject } from 'react';
import { HubDialog } from '../HubDialog';
import type { VideoDropDestination } from '../hubFileDrop';
import { msg, useHubTranslation, type HubText, type MessageKey } from '../i18n';
import type { RunnerInstallation } from '../runnerInstallation';
import { EditedVideo, type SelectedVideo } from './EditedVideo';
import { ExportResult } from './ExportControls';
import { PreviewLoading } from './PreviewLoading';
import { ShortcutList } from './shortcuts';
import { VideoMedia, videoEditorAvailable, type ExportSelection, type MediaDiagnostic, type MediaExport, type MediaOpen, type MediaReply } from './mediaService';
import { duration, timeLabel } from './timeline';
import './videoEditor.css';

type Operation = { stage: 'checking' | 'installing' | 'opening' }
  | { stage: 'saving'; mode: ExportSelection['mode'] };
type Issue = { text: HubText; diagnostics: MediaDiagnostic[] };
const stageText = {
  checking: 'videoEditor.checking', installing: 'videoEditor.installing',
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

export function VideoEditor({ installation, videoDrop, onClose }: {
  installation: RunnerInstallation | null;
  videoDrop: MutableRefObject<VideoDropDestination | undefined>;
  onClose: () => void;
}) {
  const { t, tr } = useHubTranslation();
  const [media] = useState(() => new VideoMedia());
  const available = videoEditorAvailable() && !!installation;
  const [help, setHelp] = useState(false);
  const dismissEdit = useRef<(() => void) | null>(null);
  const started = useRef(false);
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
    if (pending.current || closing.current) return;
    setOperation(next);
    setIssue(undefined);
    setDropIssue(undefined);
    setDropHighlighted(false);
    const task = action().catch(error => setIssue(nativeIssue(error))).finally(() => {
      pending.current = undefined;
      setOperation(undefined);
    });
    pending.current = { stage: next.stage, task };
  }

  useEffect(() => {
    if (!available || started.current) return;
    started.current = true;
    perform({ stage: 'checking' }, async () => {
      const reply = await media.status(installation!.root);
      setExtensions(reply.supported_extensions);
      const status = reply.result?.status;
      setReadiness(status);
      setIssue(mediaIssue(reply, status === 'installation_required' ? undefined : reply.result?.readiness_error));
    });
  }, [available, installation, media]);

  function install() {
    perform({ stage: 'installing' }, async () => {
      const reply = await media.install();
      if (reply.result) setReadiness(reply.result.status);
      setIssue(mediaIssue(reply, reply.result?.readiness_error));
    });
  }

  function acquire(open: () => Promise<MediaOpen | null>) {
    perform({ stage: 'opening' }, async () => {
      const opened = await open();
      if (!opened) return;
      const { media: reply, preview } = opened;
      setIssue(mediaIssue(reply));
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
      setIssue(mediaIssue(reply));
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
    if (closing.current) return;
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
      setSource(undefined);
      if (started.current) await media.close();
      onClose();
    } catch (error) {
      setIssue(nativeIssue(error));
      setCloseState(undefined);
    } finally {
      closing.current = false;
    }
  }

  const busy = !!stage || !!closeState;
  const activity = closeState === 'review' ? null
    : closeState ? { message: t(closeText[closeState]) }
    : operation ? {
      message: t(stageText[operation.stage]),
      secondary: operation.stage === 'saving'
        ? t(operation.mode === 'fast' ? 'videoEditor.savingFast' : 'videoEditor.savingExact') : undefined,
    } : undefined;
  const canOpen = available && readiness === 'ready' && !busy;
  const extensionList = extensions.map(extension => `.${extension}`).join(', ');
  const supportsPath = (path: string) => extensions.includes(/\.([^.\\/]+)$/.exec(path)?.[1].toLowerCase() ?? '');
  useLayoutEffect(() => {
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
    <ShortcutList open={help} toggle={() => setHelp(value => !value)} />
  </div>;
  const feedback = <>
    <div className="video-editor-status" role="status">
      {closeState === 'review' && t('videoEditor.settleResult')}
      {result && <ExportResult result={result} />}
    </div>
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
  return <HubDialog className={'video-editor' + (fullscreen ? ' video-editor-fullscreen' : '')
    + (dropHighlighted ? ' video-editor-drop-active' : '')}
    title={t('videoEditor.title')} onClose={() => void (fullscreen ? toggleFullscreen() : close())}
    onKeyDown={event => {
      if (event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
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
    {source ? <EditedVideo key={source.assetKey} source={source} busy={busy} save={save} activity={activity}
      dismissEdit={dismissEdit}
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
}
