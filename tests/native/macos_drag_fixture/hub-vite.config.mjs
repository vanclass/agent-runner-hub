import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { defineConfig, mergeConfig } from 'vite';
import hub from '../../../vite.config.ts';

const resolve = relative => fileURLToPath(new URL(relative, import.meta.url));
const logTextDrag = resolve('../../../src/hub/logTextDrag.ts').replaceAll('\\', '/');
const dragstartReset = '    // The browser owns the payload and bitmap after dragstart.\n    reset();';
export default defineConfig(mergeConfig(hub, {
  resolve: { alias: [
    { find: /^@tauri-apps\/api\/core$/, replacement: resolve('./hub-transport.mjs') },
    { find: 'hub-real-tauri-core', replacement: resolve('../../../node_modules/@tauri-apps/api/core.js') },
  ] },
  // The ordinary Hub entry and this observation module share the packaged page.
  plugins: [{
    name: 'macos-hub-retain-runner-drag-source',
    enforce: 'pre',
    transform(code, id) {
      if (id !== logTextDrag) return;
      assert.equal(code.split(dragstartReset).length, 2, 'Expected one dragstart cleanup anchor');
      console.log('Runner drag comparison: retain the xterm source until dragend (report 555 baseline)');
      return code.replace(dragstartReset, `    const source = armed.source;
    if (!source) {
      reset();
      return;
    }
    release?.abort();
    armed = undefined;
    const clearSource = () => {
      source.removeAttribute('draggable');
      listeners.signal.removeEventListener('abort', clearSource);
    };
    source.addEventListener('dragend', clearSource, { once: true, signal: listeners.signal });
    listeners.signal.addEventListener('abort', clearSource);
`);
    },
  }, {
    name: 'macos-hub-drag-observations',
    transformIndexHtml: {
      order: 'pre',
      handler: () => [{ tag: 'script', attrs: { type: 'module',
        src: '/tests/native/macos_drag_fixture/hub-observations.mjs' }, injectTo: 'head' }],
    },
  }],
}));
