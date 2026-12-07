import { useLayoutEffect, useRef } from 'react';

export function PreviewLoading({ message }: { message?: string }) {
  const lastMessage = useRef(message);
  useLayoutEffect(() => {
    if (message) lastMessage.current = message;
  }, [message]);

  return <div className="video-editor-loading" data-active={!!message} role="status" aria-hidden={!message}>
    <span className="video-editor-spinner" aria-hidden="true" />
    <span>{message ?? lastMessage.current}</span>
  </div>;
}
