import type { MessageKey } from '../i18n';
import type { MediaDiagnostic } from './mediaService';

// Classifies preview playback failures from the evidence the HTML media element and the
// editor's existing asset URL expose. It never infers an unsupported codec from a failure of
// a source that has already played.
export type PlaybackStage = 'load' | 'seek' | 'play' | 'playback' | 'recovery';
export type AssetAccess = { state: 'readable' | 'unavailable' | 'unknown' | 'timeout'; status?: number };
export type PlaybackFailure = {
  kind: 'interrupted' | 'unavailable' | 'unsupported' | 'timing';
  automatic: boolean;
  diagnostic: MediaDiagnostic;
};
export type PlaybackEvidence = {
  stage: PlaybackStage;
  everReady: boolean;
  error: { code: number; message: string } | null;
  rejection?: string;
  readyState: number;
  networkState: number;
  seeking: boolean;
  requested?: number;
  observed?: number;
};

export const failureText = {
  interrupted: 'videoEditor.playbackInterrupted',
  unavailable: 'videoEditor.playbackUnavailable',
  unsupported: 'videoEditor.playbackFailed',
  timing: 'videoEditor.timingUnsupported',
} as const satisfies Record<PlaybackFailure['kind'], MessageKey>;

const errorNames = ['MEDIA_ERR_UNKNOWN', 'MEDIA_ERR_ABORTED', 'MEDIA_ERR_NETWORK', 'MEDIA_ERR_DECODE',
  'MEDIA_ERR_SRC_NOT_SUPPORTED'];

export function mediaEvidence(element: HTMLVideoElement, stage: PlaybackStage, everReady: boolean,
  requested: number | undefined, offset: number | undefined, rejection?: string): PlaybackEvidence {
  const error = element.error;
  return {
    stage, everReady, rejection,
    error: error ? { code: error.code, message: error.message } : null,
    readyState: element.readyState, networkState: element.networkState, seeking: element.seeking,
    requested, observed: offset === undefined ? undefined : element.currentTime - offset,
  };
}

// One bounded HEAD request through the existing asset protocol distinguishes a revoked or
// unreadable asset from a media pipeline failure. The response carries no source path.
export async function assetAccess(url: string, controller: AbortController): Promise<AssetAccess> {
  if (!/^https?:/i.test(url)) return { state: 'unknown' };
  const { signal } = controller;
  // Diagnostic metadata is optional. Settle even if the transport ignores cancellation.
  const timeout = window.setTimeout(() => controller.abort(), 5000);
  let cancel: () => void;
  const aborted = new Promise<undefined>(resolve => { cancel = () => resolve(undefined); });
  signal.addEventListener('abort', cancel!, { once: true });
  try {
    const response = await Promise.race([fetch(url, { method: 'HEAD', cache: 'no-store', signal }), aborted]);
    if (!response) return { state: 'timeout' };
    return response.ok ? { state: 'readable', status: response.status }
      : { state: 'unavailable', status: response.status };
  } catch {
    return { state: signal.aborted ? 'timeout' : 'unknown' };
  } finally {
    window.clearTimeout(timeout);
    signal.removeEventListener('abort', cancel!);
  }
}

const seconds = (value?: number) => value === undefined || !Number.isFinite(value) ? '—' : value.toFixed(3) + ' s';

export function classifyPlaybackFailure(evidence: PlaybackEvidence, access: AssetAccess): PlaybackFailure {
  const code = evidence.error?.code ?? 0;
  const kind: PlaybackFailure['kind'] = access.state === 'unavailable' ? 'unavailable'
    // A source that never became playable keeps the format guidance unless the browser reports
    // an aborted or network fetch; a previously playable source is never classified as unsupported.
    : access.state !== 'timeout' && evidence.stage !== 'recovery' && !evidence.everReady
      && code !== 1 && code !== 2 ? 'unsupported' : 'interrupted';
  const detail = [
    evidence.error?.message || evidence.rejection,
    `readyState ${evidence.readyState}`, `networkState ${evidence.networkState}`,
    `seeking ${evidence.seeking}`, `requested ${seconds(evidence.requested)}`,
    `observed ${seconds(evidence.observed)}`,
    `asset ${access.state}${access.status === undefined ? '' : ' (' + access.status + ')'}`,
    evidence.everReady ? 'previously playable' : 'not yet playable',
  ].filter(Boolean).join(' · ');
  return {
    kind,
    // Only a runtime interruption of a source that already played is retried automatically.
    automatic: kind === 'interrupted' && evidence.everReady,
    diagnostic: { code: evidence.error ? errorNames[code] ?? errorNames[0] : 'PLAYBACK_REJECTED',
      phase: evidence.stage, detail },
  };
}
