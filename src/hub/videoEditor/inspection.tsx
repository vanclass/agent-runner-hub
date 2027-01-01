import { useEffect, useRef, useState } from 'react';
import { useHubTranslation } from '../i18n';
import { mediaIssue, nativeIssue, type Issue } from './mediaIssue';
import type { Analysis, Capability, Inspection, MediaDiagnostic, MediaOpen, MediaProbe, VideoMedia } from './mediaService';

export type SelectedVideo = {
  assetKey: string; name: string; probe: MediaProbe;
  demandFrames: boolean;
  previewSettled: boolean;
  errors: Partial<Record<Capability, Issue>>;
};

const keys: Capability[] = ['fast', 'frames'];

function playback(raw: Inspection): MediaProbe {
  // The empty interval is only a display placeholder until the element reports its duration.
  return { ...raw, source_range: raw.source_range ?? { start: 0, end: 0 },
    video_frame_pts: raw.video_frame_pts ?? [] };
}

function join(source: SelectedVideo, result: Inspection, requested: Capability[]): SelectedVideo | undefined {
  const previous = source.probe;
  const range = result.source_range;
  const digest = result.metadata?.sha256;
  if (!previous.source_token || previous.source_token !== result.source_token
    || typeof digest !== 'string' || !/^[0-9a-f]{64}$/.test(digest)
    || previous.metadata.sha256 && previous.metadata.sha256 !== digest
    || previous.metadata.start !== result.metadata.start || !range || !Number.isFinite(range.start)
    || !Number.isFinite(range.end) || !(range.start < range.end)
    || previous.timing !== 'unavailable' && (previous.source_range.start !== range.start || previous.source_range.end !== range.end)
    || previous.range_coordinates !== result.range_coordinates) return;
  const capabilities = { ...previous.capabilities! };
  const errors = { ...source.errors };
  const next: MediaProbe = { ...previous, metadata: result.metadata, capabilities, timing: undefined,
    source_range: previous.timing === 'unavailable' ? range : previous.source_range };
  for (const key of keys) {
    const state = result.capabilities?.[key];
    if (!requested.includes(key)) {
      if (state !== 'pending') return;
      continue;
    }
    const code = key === 'fast' ? result.fast?.boundary_error : result.video_frame_pts_error;
    if (state === 'failed') {
      if (typeof code !== 'string' || !code.trim()) return;
      capabilities[key] = state;
      errors[key] = mediaIssue({ ok: false, result: null, cleanup_errors: [], response_error: null,
        error: { code, phase: 'probe', stage: key === 'fast' ? 'timeline' : 'frames' } });
      if (key === 'frames') next.video_frame_pts_error = code;
      continue;
    }
    if (state !== 'ready' && state !== 'unsupported') return;
    if (state === 'ready' && code != null) return;
    delete errors[key];
    capabilities[key] = state;
    if (key === 'fast') {
      if (!result.fast || !Array.isArray(result.fast.boundaries) || !Array.isArray(result.fast.formats)) return;
      next.fast = state === 'ready' ? result.fast : { ...result.fast, boundaries: [] };
    } else {
      if (state === 'ready' && (!Array.isArray(result.video_frame_pts) || !result.video_frame_pts.length
        || !result.video_frame_pts.every((time, i, pts) => Number.isFinite(time) && (!i || time >= pts[i - 1])))) return;
      next.video_frame_pts = state === 'ready' ? result.video_frame_pts! : [];
      next.video_frame_pts_error = result.video_frame_pts_error;
    }
  }
  return { ...source, probe: next, errors };
}

export function useInspection(media: VideoMedia) {
  const [source, setSource] = useState<SelectedVideo>();
  const running = useRef<{ assetKey: string }>();
  function replace(opened?: MediaOpen) {
    running.current = undefined;
    setSource(opened?.preview && opened.media.result ? { ...opened.preview, probe: playback(opened.media.result),
      previewSettled: false, demandFrames: false, errors: {} } : undefined);
  }
  useEffect(() => {
    if (!source?.probe.capabilities || running.current) return;
    if (!source.previewSettled && !source.demandFrames) return;
    const requested = keys.filter(key => source.probe.capabilities![key] === 'pending'
      && (key === 'fast' || source.demandFrames));
    if (!requested.length) return;
    const capability: Analysis = requested.length === 2 ? 'both' : requested[0];
    const run = running.current = { assetKey: source.assetKey };
    function finish(result?: Inspection, issue?: Issue) {
      if (running.current !== run) return;
      running.current = undefined;
      setSource(current => {
        if (!current || current.assetKey !== run.assetKey) return current;
        const merged = result && join(current, result, requested);
        if (merged) return merged;
        const capabilities = { ...current.probe.capabilities! };
        const errors = { ...current.errors };
        const cancelled = issue?.diagnostics.some(d => d.code === 'INSPECTION_CANCELLED');
        // Some services return only the failed stage. Leave its sibling pending
        // for a single independent request when the combined reply has no proof.
        const failure = issue?.diagnostics[0];
        const stage = !result && !cancelled && failure?.phase === 'probe' ? failure.stage : undefined;
        for (const key of requested) {
          if (capability === 'both' && (key === 'fast' && stage === 'frames'
            || key === 'frames' && stage === 'timeline')) continue;
          capabilities[key] = cancelled ? 'cancelled' : 'failed';
          if (!cancelled) errors[key] = issue ?? nativeIssue({ code: 'SOURCE_CHANGED' });
        }
        return { ...current, probe: { ...current.probe, capabilities }, errors };
      });
    }
    void media.analyze(run.assetKey, capability).then(reply =>
      finish(reply.ok && reply.result || undefined, mediaIssue(reply)), error => finish(undefined, nativeIssue(error)));
  }, [media, source]);

  function request(key: Capability) {
    setSource(current => {
      if (!current?.probe.capabilities) return current;
      const state = current.probe.capabilities[key];
      if (state === 'ready' || state === 'unsupported' || state === 'failed' && !recoverable(current.errors[key])) return current;
      const errors = { ...current.errors };
      delete errors[key];
      return { ...current, demandFrames: current.demandFrames || key === 'frames', errors,
        probe: { ...current.probe, capabilities: { ...current.probe.capabilities, [key]: 'pending' } } };
    });
  }
  function duration(assetKey: string, seconds: number) {
    if (!Number.isFinite(seconds) || seconds <= 0) return;
    setSource(current => current?.assetKey === assetKey && current.probe.timing === 'unavailable'
      && current.probe.source_range.end !== seconds
      ? { ...current, probe: { ...current.probe, source_range: { start: 0, end: seconds } } } : current);
  }
  function previewSettled(assetKey: string) {
    setSource(current => current?.assetKey === assetKey && !current.previewSettled
      ? { ...current, previewSettled: true } : current);
  }
  return { source, replace, request, duration, previewSettled };
}

export function Diagnostic({ item }: { item: MediaDiagnostic }) {
  return <li><strong>{item.code}</strong> · {item.phase}
    {Object.entries(item).filter(([key, value]) => key !== 'code' && key !== 'phase' && value != null)
      .map(([key, value]) => <div key={key}>{key} = {String(value)}</div>)}
  </li>;
}

function recoverable(issue?: Issue) {
  return issue?.diagnostics.some(d => d.native_classification === 'timeout' || d.code === 'MEDIA_PROCESS_START');
}

export function AnalysisStatus({ source, retry }: { source: SelectedVideo; retry: (key: Capability) => void }) {
  const { t, tr } = useHubTranslation();
  const states = source.probe.capabilities;
  if (!states) return null;
  const pending = states.fast === 'pending' || source.demandFrames && states.frames === 'pending';
  return <div className="video-analysis" data-fast={states.fast} data-frames={states.frames}>
    {source.probe.timing === 'unavailable' && <span>{t('videoEditor.playbackOnly')}</span>}
    {pending && <span role="status">{t(states.fast === 'pending' ? 'videoEditor.preparingEdits' : 'videoEditor.preparingFrames')}</span>}
    {keys.map(key => {
      const issue = source.errors[key];
      if (!issue && states[key] !== 'cancelled') return null;
      const mode = t(key === 'fast' ? 'videoEditor.fast' : 'videoEditor.exact');
      return <div key={key}>
        {issue && <details>
          <summary title={t('videoEditor.analysisDetails')}>{mode} · {t('videoEditor.analysisFailed')}</summary>
          <div role="alert">{tr(issue.text)}
            <ul>{issue.diagnostics.map((item, index) => <Diagnostic key={index} item={item} />)}</ul>
          </div>
        </details>}
        {(states[key] === 'cancelled' || recoverable(issue)) && <button type="button" aria-label={mode + ' · ' + t('videoEditor.analysisRetry')}
          onClick={event => {
            event.currentTarget.closest('dialog')?.querySelector<HTMLElement>('.video-editor-workspace')?.focus();
            retry(key);
          }}>{t('videoEditor.analysisRetry')}</button>}
      </div>;
    })}
  </div>;
}
