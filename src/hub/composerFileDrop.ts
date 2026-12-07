import { getCurrentWindow } from '@tauri-apps/api/window';

export type DropPosition = { x: number; y: number };
export type DropItems = { paths: string[] } | { types: string[] };
type DeliverDrop = (paths: string[], folders?: ReadonlySet<string>) => void;
type PrepareDrop = (position: DropPosition) => DeliverDrop | undefined;
type Hover = (position?: DropPosition, items?: DropItems) => void;
type WebViewBridge = EventTarget & {
  postMessage(message: string): void;
  postMessageWithAdditionalObjects(message: string, files: File[]): void;
};

export async function watchFileDrop(prepare: PrepareDrop, onHover: Hover, onUnavailable: (unavailable: boolean) => void) {
  const host = window as Window & {
    __HUB_WEBVIEW2_FILE_DROP__?: boolean;
    chrome?: { webview?: WebViewBridge };
  };
  if (host.__HUB_WEBVIEW2_FILE_DROP__) {
    const bridge = host.chrome?.webview;
    if (typeof bridge?.postMessageWithAdditionalObjects !== 'function') throw new Error('WebView2 file objects unavailable');
    return watchWebViewDrop(bridge, prepare, onHover, onUnavailable);
  }
  return getCurrentWindow().onDragDropEvent(event => {
    const payload = event.payload;
    if (payload.type === 'leave') { onHover(); return; }
    const point = { x: payload.position.x / devicePixelRatio, y: payload.position.y / devicePixelRatio };
    switch (payload.type) {
      case 'enter': onHover(point, { paths: payload.paths }); break;
      case 'over': onHover(point); break;
      case 'drop': onHover(); prepare(point)?.(payload.paths); break;
    }
  });
}

function watchWebViewDrop(bridge: WebViewBridge, prepare: PrepareDrop, onHover: Hover,
  onUnavailable: (unavailable: boolean) => void) {
  const listeners = new AbortController();
  const options = { capture: true, signal: listeners.signal };
  const pending = new Map<number, { deliver: DeliverDrop; timeout: number; directoryIndexes: number[] }>();
  let sequence = 0, hovering = false;
  const point = (event: DragEvent) => ({ x: event.clientX, y: event.clientY });
  const filesFrom = (event: DragEvent) => event.isTrusted && event.dataTransfer?.types.includes('Files')
    ? event.dataTransfer : undefined;
  function clearSelection() {
    try { bridge.postMessage(JSON.stringify({ kind: 'hub-file-drop-clear' })); }
    catch { onUnavailable(true); }
  }
  function leave() {
    if (!hovering) return;
    hovering = false;
    onHover();
    clearSelection();
  }
  for (const type of ['dragenter', 'dragover'] as const) {
    window.addEventListener(type, event => {
      const transfer = filesFrom(event);
      if (!transfer) return;
      event.preventDefault();
      transfer.dropEffect = 'copy';
      if (!hovering) clearSelection();
      hovering = true;
      onHover(point(event), { types: Array.from(transfer.items).filter(item => item.kind === 'file').map(item => item.type) });
    }, options);
  }
  window.addEventListener('dragleave', event => { if (!event.relatedTarget) leave(); }, options);
  window.addEventListener('blur', leave, options);
  window.addEventListener('keydown', event => { if (event.key === 'Escape') leave(); }, options);
  window.addEventListener('drop', event => {
    const transfer = filesFrom(event);
    if (!transfer) return;
    event.preventDefault();
    hovering = false;
    onHover();
    const deliver = prepare(point(event));
    if (!deliver) { clearSelection(); return; }
    const files = Array.from(transfer.files);
    if (!files.length) { onUnavailable(true); return; }
    const entries = Array.from(transfer.items).filter(item => item.kind === 'file');
    const directoryIndexes = entries.length === files.length ? entries.flatMap((item, index) => {
      const entry = item.webkitGetAsEntry?.();
      return entry?.isDirectory && entry.name === files[index].name ? [index] : [];
    }) : [];
    const id = ++sequence;
    const timeout = window.setTimeout(() => {
      pending.delete(id);
      onUnavailable(true);
    }, 2000);
    pending.set(id, { deliver, timeout, directoryIndexes });
    try { bridge.postMessageWithAdditionalObjects(JSON.stringify({ kind: 'hub-file-drop', id }), files); }
    catch {
      window.clearTimeout(timeout);
      pending.delete(id);
      onUnavailable(true);
    }
  }, options);
  bridge.addEventListener('message', event => {
    const { data } = event as MessageEvent<{ kind?: string; id: number; paths?: unknown }>;
    if (data?.kind !== 'hub-file-drop-result') return;
    const request = pending.get(data.id);
    if (!request) return;
    pending.delete(data.id);
    window.clearTimeout(request.timeout);
    if (!Array.isArray(data.paths) || !data.paths.length || !data.paths.every((path: unknown) => typeof path === 'string')) {
      onUnavailable(true);
      return;
    }
    onUnavailable(false);
    const paths: string[] = data.paths;
    request.deliver(paths, new Set(request.directoryIndexes.map(index => paths[index]).filter(Boolean)));
  }, options);
  return () => {
    listeners.abort();
    for (const request of pending.values()) window.clearTimeout(request.timeout);
    pending.clear();
  };
}
