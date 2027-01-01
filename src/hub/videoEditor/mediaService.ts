import { convertFileSrc, invoke, isTauri } from '@tauri-apps/api/core';

export type MediaRange = { start: number; end: number };
export type ExportMode = 'fast' | 'exact';
export type ExportFormat = { format: string; byte_copy: boolean; stream_copy: boolean };
export type FastBoundary = {
  time: number;
  previous_video_dts_offset: number | null;
  next_video_dts_offset: number | null;
};
export type MediaDiagnostic = {
  code: string; phase: string; path?: string; next_action?: string; detail?: string;
  stage?: string; native_classification?: string; timeout_seconds?: number;
  returncode?: number; errno?: number; winerror?: number;
};
export type MediaReply<T> = {
  ok: boolean;
  result: T | null;
  error: MediaDiagnostic | null;
  response_error: MediaDiagnostic | null;
  cleanup_errors: MediaDiagnostic[];
};
export type MediaStatus = { status: string; readiness_error?: MediaDiagnostic };
export type Capability = 'fast' | 'frames';
export type Analysis = Capability | 'both';
export type EvidenceState = 'pending' | 'ready' | 'unsupported' | 'failed' | 'cancelled';
export type MediaProbe = {
  source_token?: string;
  capabilities?: Record<Capability, EvidenceState>;
  timing?: 'provisional' | 'unavailable';
  range_coordinates: 'absolute_source_pts_seconds';
  source_range: MediaRange;
  metadata: { streams?: { kind: string; codec?: string; frame_rate?: string }[]; start: number | null; duration: number | null; sha256?: string };
  video_frame_pts: number[];
  video_frame_pts_error: string | null;
  fast?: {
    formats: ExportFormat[];
    preferred_format: string | null;
    boundaries: FastBoundary[];
    boundary_error: string | null;
    boundary_precision_seconds: number;
    decode_join_min_gap_seconds: number;
    audio: { sample_rate: number; source_range: MediaRange; max_packet_duration_seconds: number } | null;
  };
};
export type Inspection = Omit<MediaProbe, 'fast' | 'video_frame_pts' | 'source_range'> & {
  source_range: MediaRange | null; fast?: MediaProbe['fast']; video_frame_pts?: number[];
};
export type MediaOpen = {
  media: MediaReply<Inspection>;
  preview: { assetKey: string; name: string } | null;
};
export type MediaExport = {
  published: boolean;
  output_path: string;
  effective_ranges: MediaRange[];
  effective_duration: number;
  effective_audio_ranges?: { range_index: number; source_range: MediaRange; output_range: MediaRange }[];
};
export type ExportSelection = { ranges: MediaRange[]; mode: ExportMode; outputFormat: string; formats: string[] };

export const videoEditorAvailable = () => isTauri() && navigator.userAgent.includes('Windows');
export const videoAssetUrl = (assetKey: string) => convertFileSrc(assetKey);

export class VideoMedia {
  private readonly id = crypto.randomUUID();

  private request<T>(action: { kind: string; [key: string]: unknown }) {
    return invoke<T>('video_editor', { id: this.id, action });
  }

  status(location: string) {
    return this.request<MediaReply<MediaStatus> & { supported_extensions: string[] }>({ kind: 'status', location });
  }
  install() {
    return this.request<MediaReply<MediaStatus>>({ kind: 'install', authorized: true });
  }
  open(title: string, filter: string) {
    return this.request<MediaOpen | null>({ kind: 'open', title, filter });
  }
  openLaunch() {
    return this.request<MediaOpen>({ kind: 'open_launch' });
  }
  openDrop(path: string) {
    return this.request<MediaOpen>({ kind: 'open_drop', path });
  }
  analyze(assetKey: string, capability: Analysis) {
    return this.request<MediaReply<Inspection>>({ kind: 'analyze', asset_key: assetKey, capability });
  }
  save(title: string, assetKey: string, selection: ExportSelection) {
    return this.request<boolean | null>({
      kind: 'save', title, asset_key: assetKey, ranges: selection.ranges,
      mode: selection.mode, output_formats: selection.formats,
    });
  }
  frame(assetKey: string, stamp: string, png: string) {
    return this.request<void>({ kind: 'frame', asset_key: assetKey, stamp, png });
  }
  reveal(assetKey: string) {
    return this.request<void>({ kind: 'reveal', asset_key: assetKey });
  }
  fullscreen(enabled: boolean) {
    return this.request<void>({ kind: 'fullscreen', enabled });
  }
  resume(location: string) {
    return this.request<boolean>({ kind: 'resume', location });
  }
  hide() {
    return this.request<void>({ kind: 'hide' });
  }
  release(assetKey: string) {
    return this.request<void>({ kind: 'release', asset_key: assetKey });
  }
}
