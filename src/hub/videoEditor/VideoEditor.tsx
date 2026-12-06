import { useEffect, useRef, useState } from 'react';
import { HubDialog } from '../HubDialog';
import { msg, useHubTranslation, type HubText, type MessageKey } from '../i18n';
import type { RunnerInstallation } from '../runnerInstallation';
import { EditedVideo, type SelectedVideo } from './EditedVideo';
import { VideoMedia, videoEditorAvailable, type MediaDiagnostic, type MediaRange, type MediaReply } from './mediaService';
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
  SOURCE_DESTINATION_CONFLICT: 'videoEditor.destinationInvalid',
  SOURCE_CHANGED: 'videoEditor.sourceChanged',
  SOURCE_INVALID: 'videoEditor.sourceInvalid',
  VIDEO_REQUIRED: 'videoEditor.sourceInvalid',
  STREAMS_UNSUPPORTED: 'videoEditor.sourceInvalid',
  TIMING_UNPROVEN: 'videoEditor.timingUnsupported',
  MEDIA_SERVICE_MISSING: 'videoEditor.unavailable',
  VIDEO_EDIT_UNQUALIFIED: 'videoEditor.unsupported',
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
  const [destination, setDestination] = useState<string>();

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
        setDestination(undefined);
      }
    });
  }

  function save(assetKey: string, ranges: MediaRange[]) {
    perform('saving', async () => {
      setDestination(undefined);
      const reply = await media.save(t('videoEditor.saveTitle'), assetKey, ranges);
      if (!reply) return;
      setDestination(reply.result?.published ? reply.result.output_path : undefined);
      setIssue(mediaIssue(reply));
    });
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
  return <HubDialog className="video-editor" title={t('videoEditor.title')} onClose={() => void close()}>
    <div className="video-editor-header">
      <button type="button" disabled={readiness !== 'ready' || busy} onClick={open}>{t('videoEditor.open')}</button>
      {source && <>
        <span className="video-editor-source" title={source.name}>{source.name}</span>
        <span className="video-editor-length">{t('videoEditor.sourceDuration', { duration: timeLabel(duration(source.probe.source_range)) })}</span>
      </>}
    </div>
    {source ? <EditedVideo key={source.assetKey} source={source} busy={busy} save={save} />
      : <div className="video-editor-stage video-editor-empty">
        {!available ? <p>{t(videoEditorAvailable() ? 'videoEditor.unavailable' : 'videoEditor.unsupported')}</p>
          : readiness === 'installation_required' ? <div>
            <p>{t('videoEditor.installRequired')}</p>
            <button type="button" onClick={install} disabled={busy}>{t('videoEditor.install')}</button>
          </div> : readiness === 'ready' && <p>{t('videoEditor.empty')}</p>}
      </div>}
    <div className="video-editor-status" role="status">
      {closeState === 'waiting' || closeState === 'closing' ? t('videoEditor.closing')
        : closeState === 'review' ? t('videoEditor.settleResult')
        : stage ? t(stageText[stage]) : ''}
      {destination && <p className="video-editor-saved">{t('videoEditor.saved', { path: destination })}</p>}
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
  </HubDialog>;
}
