import { msg, type HubText, type MessageKey } from '../i18n';
import type { MediaDiagnostic, MediaReply } from './mediaService';

export type Issue = { text: HubText; diagnostics: MediaDiagnostic[] };

const messages: Record<string, MessageKey> = {
  DESTINATION_RESERVED: 'videoEditor.reserved',
  EXPORT_DRAINING: 'videoEditor.draining',
  EXPORT_NOT_WAITING: 'videoEditor.notWaiting',
  DESTINATION_EXISTS: 'videoEditor.destinationExists',
  DESTINATION_INVALID: 'videoEditor.destinationInvalid',
  DESTINATION_FORMAT_MISMATCH: 'videoEditor.destinationInvalid',
  SOURCE_DESTINATION_CONFLICT: 'videoEditor.destinationInvalid',
  SOURCE_CHANGED: 'videoEditor.sourceChanged',
  SOURCE_INVALID: 'videoEditor.sourceInvalid',
  PROBE_IO_FAILED: 'videoEditor.sourceInvalid',
  MEDIA_PROCESS_START: 'videoEditor.launchFailed',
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

export function mediaIssue(reply: MediaReply<unknown>, readiness?: MediaDiagnostic): Issue | undefined {
  const diagnostics = [reply.error, reply.response_error, readiness, ...reply.cleanup_errors]
    .filter((item): item is MediaDiagnostic => !!item);
  if (!diagnostics.length && reply.ok) return undefined;
  const named = diagnostics.find(item => Object.hasOwn(messages, item.code));
  const native = diagnostics.find(item => item.native_classification)?.native_classification;
  const key = native === 'timeout' ? 'videoEditor.stalled' : native === 'launch_failed'
    ? 'videoEditor.launchFailed' : native === 'exit_nonzero' ? 'videoEditor.exitFailed' : undefined;
  if (key) return { text: msg(key), diagnostics };
  return { text: msg(named ? messages[named.code] : reply.response_error ? 'videoEditor.responseIssue' : 'videoEditor.issue'),
    diagnostics };
}

export function nativeIssue(error: unknown): Issue {
  const value = error && typeof error === 'object'
    ? error as { code?: string; detail?: string; destination?: string } : undefined;
  const code = value?.code ?? 'HUB_MEDIA_UNAVAILABLE';
  return {
    text: value?.destination ? msg('videoEditor.unverified', { path: value.destination })
      : msg(messages[code] ?? (code === 'HUB_MEDIA_UNAVAILABLE' ? 'videoEditor.unavailable' : 'videoEditor.issue')),
    diagnostics: [{ code, phase: 'hub', detail: value?.detail ?? String(error) }],
  };
}
