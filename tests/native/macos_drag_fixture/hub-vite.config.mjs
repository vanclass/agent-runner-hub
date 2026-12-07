import { fileURLToPath } from 'node:url';
import { defineConfig, mergeConfig } from 'vite';
import hub from '../../../vite.config.ts';

const resolve = relative => fileURLToPath(new URL(relative, import.meta.url));
export default defineConfig(mergeConfig(hub, {
  resolve: { alias: [
    { find: /^@tauri-apps\/api\/core$/, replacement: resolve('./hub-transport.mjs') },
    { find: 'hub-real-tauri-core', replacement: resolve('../../../node_modules/@tauri-apps/api/core.js') },
  ] },
  // The ordinary Hub entry and this observation module share the packaged page.
  plugins: [{
    name: 'macos-hub-drag-observations',
    transformIndexHtml: {
      order: 'pre',
      handler: () => [{ tag: 'script', attrs: { type: 'module',
        src: '/tests/native/macos_drag_fixture/hub-observations.mjs' }, injectTo: 'head' }],
    },
  }],
}));
