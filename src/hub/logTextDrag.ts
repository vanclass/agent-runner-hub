type SelectedText = {
  text: string;
  // DOM selections are already draggable. xterm needs an element drag source.
  source?: HTMLElement;
  click?: () => void;
};

export function bindLogTextDrag(host: HTMLElement, readSelection: (event: MouseEvent) => SelectedText | undefined) {
  const listeners = new AbortController();
  const options = { capture: true, signal: listeners.signal };
  let armed: SelectedText | undefined;
  let release: AbortController | undefined;
  let clearPreview: (() => void) | undefined;

  function reset() {
    release?.abort();
    if (armed?.source) armed.source.removeAttribute('draggable');
    armed = undefined;
  }

  host.addEventListener('mousedown', event => {
    reset();
    if (event.button !== 0 || event.detail > 1 || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return;
    const selection = readSelection(event);
    if (!selection?.text) return;
    armed = selection;
    if (selection.source) {
      // xterm cancels the default mouse action and starts a new selection.
      selection.source.draggable = true;
      event.stopPropagation();
    }
    release = new AbortController();
    window.addEventListener('mouseup', up => {
      if (armed === selection && up.button === 0) {
        reset();
        if (up.target instanceof Node && selection.source?.contains(up.target)) selection.click?.();
      }
    }, { capture: true, signal: release.signal });
    window.addEventListener('blur', reset, { signal: release.signal });
  }, options);

  host.addEventListener('dragstart', event => {
    const transfer = event.dataTransfer;
    if (!armed || !transfer) {
      event.preventDefault();
      reset();
      return;
    }
    const text = armed.text.replaceAll('\r\n', '\n');
    transfer.clearData();
    transfer.setData('text/plain', text);
    transfer.effectAllowed = 'copy';
    clearPreview?.();
    // An element drag with a detached canvas ends early in WKWebView.
    const nativeRunnerImage = armed.source && (window as Window & { __HUB_NATIVE_RUNNER_DRAG_IMAGE__?: boolean })
      .__HUB_NATIVE_RUNNER_DRAG_IMAGE__;
    if (!nativeRunnerImage) {
      const preview = textPreview(text);
      transfer.setDragImage(preview, 6, 6);
      if (windowsWebView()) clearPreview = followTextDrag(preview);
    }
    // The browser owns the payload and bitmap after dragstart.
    reset();
  }, options);

  return () => {
    clearPreview?.();
    reset();
    listeners.abort();
  };
}

function windowsWebView() {
  return (window as Window & { __HUB_WEBVIEW2_FILE_DROP__?: boolean }).__HUB_WEBVIEW2_FILE_DROP__;
}

function followTextDrag(preview: HTMLCanvasElement) {
  const controller = new AbortController();
  const options = { capture: true, signal: controller.signal };
  preview.setAttribute('aria-hidden', 'true');
  preview.style.cssText = 'position:fixed;z-index:1000;pointer-events:none';
  const clear = () => {
    preview.remove();
    controller.abort();
  };
  window.addEventListener('dragover', event => {
    const x = Math.max(0, Math.min(event.clientX + 12, window.innerWidth - preview.width));
    const y = event.clientY + 12 + preview.height <= window.innerHeight
      ? event.clientY + 12 : Math.max(0, event.clientY - preview.height - 12);
    preview.style.left = `${x}px`;
    preview.style.top = `${y}px`;
    if (!preview.isConnected) document.body.append(preview);
  }, options);
  window.addEventListener('dragleave', event => { if (!event.relatedTarget) preview.remove(); }, options);
  window.addEventListener('dragend', clear, options);
  window.addEventListener('drop', clear, options);
  window.addEventListener('keydown', event => { if (event.key === 'Escape') clear(); }, options);
  return clear;
}

function textPreview(text: string) {
  const canvas = document.createElement('canvas');
  const width = 320;
  const inset = 10;
  const lineHeight = 18;
  const lineLimit = 5;
  const webView2 = windowsWebView();
  const font = webView2 ? '500 14px system-ui, sans-serif' : '13px system-ui, sans-serif';
  const context = canvas.getContext('2d')!;
  context.font = font;
  const lines = [''];
  for (const character of text) {
    const index = lines.length - 1;
    if (character === '\r') continue;
    if (character === '\n' || context.measureText(lines[index] + character).width > width - 2 * inset) {
      if (lines.length === lineLimit - 1) {
        lines[index + 1] = '…';
        break;
      }
      lines.push(character === '\n' ? '' : character);
    } else {
      lines[index] += character;
    }
  }
  const measured = Math.ceil(Math.max(...lines.map(line => context.measureText(line).width)));
  canvas.width = measured + 2 * inset;
  canvas.height = lines.length * lineHeight + 2 * inset;

  context.fillStyle = webView2 ? 'rgba(24, 28, 37, 0.92)' : 'rgba(24, 28, 37, 0.86)';
  context.beginPath();
  context.roundRect(0, 0, canvas.width, canvas.height, 6);
  context.fill();
  context.font = font;
  context.fillStyle = '#fff';
  context.textBaseline = 'top';
  lines.forEach((line, index) => context.fillText(line, inset, inset + index * lineHeight));
  return canvas;
}
