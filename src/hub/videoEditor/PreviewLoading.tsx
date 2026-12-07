import { useLayoutEffect, useRef } from 'react';

export type PreviewActivity = { message: string; secondary?: string };

export function PreviewLoading({ activity }: { activity?: PreviewActivity }) {
  const lastActivity = useRef(activity);
  useLayoutEffect(() => {
    if (activity) lastActivity.current = activity;
  }, [activity]);

  const displayed = activity ?? lastActivity.current;
  return <div className="video-editor-loading" data-active={!!activity} role="status" aria-hidden={!activity}>
    <span className="video-editor-spinner" aria-hidden="true" />
    <span>
      {displayed?.message}
      {displayed?.secondary && <small className="video-editor-loading-detail">{displayed.secondary}</small>}
    </span>
  </div>;
}
