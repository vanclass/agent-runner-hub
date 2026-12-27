import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'vite';

test('Hub Log preserves Send Revision outcomes and diagnostics', async context => {
  const vite = await createServer({
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  });
  context.after(() => vite.close());
  const { i18n } = await vite.ssrLoadModule('/src/hub/i18n.ts');
  const { default: en } = await vite.ssrLoadModule('/src/hub/locales/en.json');
  await i18n.init({ lng: 'en', resources: { en: { translation: en } } });
  const { formatHubRecord } = await vite.ssrLoadModule('/src/hub/HubLog.ts');

  for (const [code, actual, tone, nextAction] of [
    ['WORK_POPUP_BROWSER_OBSERVED', 'revision post_invoke/observed route/reused delivery/unknown', 'normal', 'none'],
    ['WORK_POPUP_BROWSER_INVOKED', 'revision send/invoked route/dispatched delivery/unknown', 'normal', 'none'],
    ['WORK_POPUP_BROWSER_INTERRUPTED', 'revision send/unconfirmed check_conversation', 'warning', 'check-conversation'],
    ['WORK_POPUP_BROWSER_FAILED', 'revision draft/not_empty route/reused', 'failure', 'inspect-browser'],
  ]) {
    const record = Object.freeze({ component: 'system', operation: 'desktop-work-popup/completion-url',
      expected: 'confirmed-outcome', target: 'Chrome', runner: 'Runner 1', actual, code, nextAction });
    const detail = ['completion-url', actual, code, 'Chrome', 'Runner 1'].join(' · ');
    assert.deepEqual(formatHubRecord(record), {
      category: en.hubLog.categories.system, tone,
      message: tone === 'normal' ? detail : en.hubLog.popupFailure + ' · ' + detail,
    }, code);
  }
});
