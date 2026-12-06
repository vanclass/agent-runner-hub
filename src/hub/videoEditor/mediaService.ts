import { convertFileSrc, invoke, isTauri } from '@tauri-apps/api/core';

export type MediaRange = { start: number; end: number };
export type MediaDiagnostic = { code: string; phase: string; path?: string; next_action?: string; detail?: string };
export type MediaReply<T> = {
  ok: boolean;
  result: T | null;
  error: MediaDiagnostic | null;
  response_error: MediaDiagnostic | null;
  cleanup_errors: MediaDiagnostic[];
};
export type MediaStatus = { status: string; readiness_error?: MediaDiagnostic };
export type MediaProbe = {
  range_coordinates: 'absolute_source_pts_seconds';
  source_range: MediaRange;
  metadata: { start: number | null; duration: number | null; sha256: string };
};
export type MediaOpen = {
  media: MediaReply<MediaProbe>;
  preview: { assetKey: string; name: string } | null;
};
export type MediaExport = { published: boolean; output_path: string };

export const videoEditorAvailable = () => isTauri() && navigator.userAgent.includes('Windows');
export const videoAssetUrl = (assetKey: string) => convertFileSrc(assetKey);

export class VideoMedia {
  private readonly id = crypto.randomUUID();

  private request<T>(action: { kind: string; [key: string]: unknown }) {
    return invoke<T>('video_editor', { id: this.id, action });
  }

  status(location: string) {
    return this.request<MediaReply<MediaStatus>>({ kind: 'status', location });
  }
  install() {
    return this.request<MediaReply<MediaStatus>>({ kind: 'install', authorized: true });
  }
  open(title: string, filter: string) {
    return this.request<MediaOpen | null>({ kind: 'open', title, filter });
  }
  save(title: string, assetKey: string, ranges: MediaRange[]) {
    return this.request<MediaReply<MediaExport> | null>({ kind: 'save', title, asset_key: assetKey, ranges });
  }
  close() {
    return this.request<void>({ kind: 'close' });
  }
}
