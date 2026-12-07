import { getCurrentWindow } from '@tauri-apps/api/window';

export function watchFileDrop(onDrop: (paths: string[], position: { x: number; y: number }) => void,
  onHover?: (position?: { x: number; y: number }, paths?: string[]) => void) {
  return getCurrentWindow().onDragDropEvent(event => {
    const payload = event.payload;
    switch (payload.type) {
      case 'enter': onHover?.(payload.position, payload.paths); break;
      case 'over': onHover?.(payload.position); break;
      case 'leave': onHover?.(); break;
      case 'drop': onHover?.(); onDrop(payload.paths, payload.position); break;
    }
  });
}
