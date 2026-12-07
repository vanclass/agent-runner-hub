import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { watchFileDrop } from './composerFileDrop';
import type { RunnerReferenceSelection } from './referenceSelection';

type Destination = { key: string; selection: RunnerReferenceSelection; disabled: () => boolean };
export type VideoDropDestination = {
  hover: (paths?: string[]) => void;
  drop: (paths: string[]) => void;
};
type DropPosition = { x: number; y: number };
const blockingSurface = '[role="dialog"], .application-menu-panel';

function pointIn(element: Element, position: DropPosition) {
  const rect = element.getBoundingClientRect();
  const x = position.x / window.devicePixelRatio, y = position.y / window.devicePixelRatio;
  return x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom ? { x, y } : undefined;
}

export function useHubFileDrop(host: RefObject<HTMLDivElement>, destination: Destination | undefined) {
  const current = useRef(destination);
  const videoDrop = useRef<VideoDropDestination>();
  const draggedPaths = useRef<string[]>();
  useLayoutEffect(() => { current.current = destination; });
  const [hovered, setHovered] = useState<Destination>();
  const [unavailable, setUnavailable] = useState(false);
  const enabled = !!destination && !destination.disabled() && destination.selection.available;
  useEffect(() => { setHovered(undefined); }, [destination?.key, destination?.selection, enabled]);
  useEffect(() => {
    const root = host.current;
    if (!root) return;
    const observer = new MutationObserver(records => {
      if (records.some(record => record.type === 'attributes'
        || Array.from(record.addedNodes).some(node => node instanceof Element
          && (node.matches(blockingSurface) || node.querySelector(blockingSurface))))) {
        setHovered(undefined);
        videoDrop.current?.hover();
      }
    });
    observer.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] });
    const cancel = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        draggedPaths.current = undefined;
        setHovered(undefined);
        videoDrop.current?.hover();
      }
    };
    window.addEventListener('keydown', cancel, true);
    return () => { observer.disconnect(); window.removeEventListener('keydown', cancel, true); };
  }, [host]);
  useEffect(() => {
    let disposed = false, stop: (() => void) | undefined;
    const targetAt = (position?: DropPosition) => {
      const target = current.current, root = host.current;
      if (!target || target.disabled() || !target.selection.available || !root || !position
        || root.querySelector(blockingSurface + ', dialog[open]')) return;
      if (pointIn(root, position)) return target;
    };
    const inEditor = (position?: DropPosition) => {
      const dialog = host.current?.querySelector('dialog.video-editor[open]');
      if (!dialog || !position) return false;
      const point = pointIn(dialog, position);
      return !!point && dialog.contains(document.elementFromPoint(point.x, point.y));
    };
    void Promise.resolve().then(() => {
      if (disposed) return;
      return watchFileDrop((paths, position) => {
        if (disposed) return;
        if (videoDrop.current) {
          if (inEditor(position)) videoDrop.current.drop(paths);
          return;
        }
        targetAt(position)?.selection.select([...new Set(paths)]);
      }, (position, paths) => {
        if (disposed) return;
        if (!position || paths) draggedPaths.current = paths;
        const editor = videoDrop.current;
        setHovered(editor ? undefined : targetAt(position));
        editor?.hover(inEditor(position) ? draggedPaths.current : undefined);
      });
    }).then(unlisten => { if (disposed) unlisten?.(); else stop = unlisten; })
      .catch(() => { if (!disposed) setUnavailable(true); });
    return () => { disposed = true; stop?.(); };
  }, [host]);
  return { active: enabled && hovered?.key === destination?.key
    && hovered?.selection === destination?.selection, unavailable, videoDrop };
}
