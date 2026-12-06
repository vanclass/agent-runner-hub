import { useEffect, useRef, useState } from 'react';
import { HubDialog } from '../HubDialog';
import { msg, useHubTranslation, type HubText, type MessageKey } from '../i18n';
import type { RunnerInstallation } from '../runnerInstallation';
import { EditedVideo, type SelectedVideo } from './EditedVideo';
import { ExportResult } from './ExportControls';
import { ShortcutList } from './shortcuts';
import { VideoMedia, videoEditorAvailable, type ExportSelection, type MediaDiagnostic, type MediaExport, type MediaReply } from './mediaService';
import { duration, timeLabel } from './timeline';
import './videoEditor.css';

type Stage = 'checking' | 'installing' | 'opening' | 'saving';
type Issue = { text: HubText; diagnostics: MediaDiagnostic[] };
const stageText = {
  checking: 'videoEditor.checking', installing: 'videoEditor.installing',
  opening: 'videoEditor.opening', saving: 'videoEditor.saving',
} as const satisfies Record<Stage, MessageKey>;

const messages: Record<string, MessageKey> = {
  DESTINATION_EXISTS: 'videoEditor.destinationExists',
  DESTINATION_INVALID: 'videoEditor.destinationInvalid',
  DESTINATION_FORMAT_MISMATCH: 'videoEditor.destinationInvalid',
  SOURCE_DESTINATION_CONFLICT: 'videoEditor.destinationInvalid',
  SOURCE_CHANGED: 'videoEditor.sourceChanged',
  SOURCE_INVALID: 'videoEditor.sourceInvalid',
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

export function VideoEditor({ installation, onClose }: { installation: RunnerInstallation | null; onClose: () => void }) {
  const { t, tr } = useHubTranslation();
  const [media] = useState(() => new VideoMedia());
  const available = videoEditorAvailable() && !!installation;
  const started = useRef(false);
  const pending = useRef<{ stage: Stage; task: Promise<void> }>();
  const closing = useRef(false);
  const [stage, setStage] = useState<Stage>();
  const [closeState, setCloseState] = useState<'waiting' | 'review' | 'closing'>();
  const [readiness, setReadiness] = useState<string>();
  const [source, setSource] = useState<SelectedVideo>();
  const [issue, setIssue] = useState<Issue>();
  const [result, setResult] = useState<MediaExport>();
  const [fullscreen, setFullscreen] = useState(false);
  const transitioning = useRef(false);

  function perform(next: Stage, action: () => Promise<void>) {
    if (pending.current || closing.current) return;
    setStage(next);
    setIssue(undefined);
    const task = action().catch(error => setIssue(nativeIssue(error))).finally(() => {
      pending.current = undefined;
      setStage(undefined);
    });
    pending.current = { stage: next, task };
  }

  useEffect(() => {
    if (!available || started.current) return;
    started.current = true;
    perform('checking', async () => {
      const reply = await media.status(installation!.root);
      const status = reply.result?.status;
      setReadiness(status);
      setIssue(mediaIssue(reply, status === 'installation_required' ? undefined : reply.result?.readiness_error));
    });
  }, [available, installation, media]);

  function install() {
    perform('installing', async () => {
      const reply = await media.install();
      if (reply.result) setReadiness(reply.result.status);
      setIssue(mediaIssue(reply, reply.result?.readiness_error));
    });
  }

  function open() {
    perform('opening', async () => {
      const opened = await media.open(t('videoEditor.openTitle'), t('videoEditor.videos'));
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
    perform('saving', async () => {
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
        setCloseState('waiting');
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
  const tools = <div className="video-editor-tools">
    <button type="button" aria-label={t('videoEditor.open')} title={t('videoEditor.open')}
      disabled={readiness !== 'ready' || busy} onClick={open}>
      <span aria-hidden="true">📂</span><span className="video-editor-open-label">{t('videoEditor.open')}</span>
    </button>
    <ShortcutList />
  </div>;
  const feedback = <>
    <div className="video-editor-status" role="status">
      {closeState === 'waiting' || closeState === 'closing' ? t('videoEditor.closing')
        : closeState === 'review' ? t('videoEditor.settleResult')
        : stage ? t(stageText[stage]) : ''}
      {result && <ExportResult result={result} />}
    </div>
    {issue && <div className="video-editor-issue" role="alert">
      {tr(issue.text)}
      {!!issue.diagnostics.length && <details>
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
  return <HubDialog className={'video-editor' + (fullscreen ? ' video-editor-fullscreen' : '')}
    title={t('videoEditor.title')} onClose={() => void (fullscreen ? toggleFullscreen() : close())}
    onKeyDown={event => {
      if (event.defaultPrevented || event.nativeEvent.isComposing) return;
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
    {source ? <EditedVideo key={source.assetKey} source={source} busy={busy} save={save}
      tools={tools} feedback={feedback} fullscreen={fullscreen} toggleFullscreen={() => void toggleFullscreen()} />
      : <div className="video-editor-stage video-editor-empty">
        {!available ? <p>{t(videoEditorAvailable() ? 'videoEditor.unavailable' : 'videoEditor.unsupported')}</p>
          : readiness === 'installation_required' ? <div>
            <p>{t('videoEditor.installRequired')}</p>
            <button type="button" onClick={install} disabled={busy}>{t('videoEditor.install')}</button>
          </div> : readiness === 'ready' && <p>{t('videoEditor.empty')}</p>}
      </div>}
    {!source && <>{feedback}{tools}</>}
  </HubDialog>;
}
