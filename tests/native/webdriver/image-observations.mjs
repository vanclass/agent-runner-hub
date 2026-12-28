// Observe the actual Tauri responses without replacing the read-only invoke entry.
export function watchImageIpc(browser) {
  return browser.execute(() => {
    const bridge = window.__TAURI_INTERNALS__;
    const names = ['local_file_preview', 'agent_reference_image', 'runner_image_read'];
    const endpoints = new Map(names.map(name => [bridge.convertFileSrc(name, 'ipc'), name]));
    const calls = [], tracked = new Set();
    function track(command, callbackId, errorId, args) {
      if (tracked.has(callbackId)) return;
      tracked.add(callbackId);
      const start = performance.now();
      const call = { command, execution: args?.retained?.executionId, imageId: args?.imageId };
      calls.push(call);
      for (const [id, rejected] of [[callbackId, false], [errorId, true]]) {
        const callback = bridge.callbacks.get(id);
        if (!callback) continue;
        bridge.callbacks.set(id, result => {
          call.ms = performance.now() - start;
          call.binary = result instanceof ArrayBuffer;
          call.bytes = call.binary ? result.byteLength : result?.base64?.length ?? 0;
          call.reason = rejected ? result?.code ?? result?.detail ?? String(result) : result?.reason;
          return callback(result);
        });
      }
    }
    const fetch = window.fetch;
    window.fetch = function(input, options) {
      const command = endpoints.get(input);
      if (command) track(command, Number(options.headers.get('Tauri-Callback')),
        Number(options.headers.get('Tauri-Error')), JSON.parse(options.body));
      return fetch.call(this, input, options);
    };
    const webview = window.chrome.webview;
    const post = webview.postMessage;
    webview.postMessage = function(raw) {
      const message = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (names.includes(message.cmd)) track(message.cmd, message.callback, message.error, message.payload);
      return post.call(this, raw);
    };
    window.imageIpc = {
      calls,
      restore() {
        window.fetch = fetch;
        webview.postMessage = post;
      },
    };
  });
}
