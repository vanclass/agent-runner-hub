if ((window as Window & { __VIDEO_EDITOR__?: boolean }).__VIDEO_EDITOR__) {
  void import('./hub/videoEditor/standalone');
} else {
  void import('./hub/entry');
}
