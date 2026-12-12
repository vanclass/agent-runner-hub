import assert from 'node:assert/strict';
import { defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { HubActions } from './hub-actions.mjs';
import { visibleConnection } from './runner-flow.mjs';
import { replacementCase } from './replacement.mjs';

// Only the authorized foreground owner may acquire this test window.
// The test dispatches native menu commands without shared pointer input.
export function trayLifecycleCase(source, desktop) {
  const fixture = replacementCase(source);
  let installation, attempted;
  return defineNativeCase({
    id: 'tray-lifecycle', presentation: 'focus-required', replaceView: true,
    async ready(browser, context) {
      await fixture.ready(browser, context);
      const hub = new HubActions(browser);
      await hub.addRunner();
      installation = (await hub.installationState()).saved;
      await visibleConnection(browser, installation);
      await hub.settings.edit('closeBehavior', 'tray');
      await hub.settings.edit('language', 'ko');
      assert.equal((await hub.settings.field('closeBehavior')).value, 'tray');
    },
    async run(browser, { pid, hwnd, snapshot, closeMain, tray }) {
      const hub = new HubActions(browser);
      let menu;
      await hub.wait(async () => {
        menu = await tray();
        return menu.rows.includes('허브 열기') && menu.rows.some(row => row.includes('확인 필요 1'));
      }, 'Missing localized commands or pending Runner');
      assert.deepEqual(menu.rows.slice(0, 3), ['허브 열기', '허브 화면 복구', '종료']);
      const { session, generation } = await visibleConnection(browser, installation);
      attempted = true;
      await desktop.acquire({ pid, hwnd });
      // Use the visible-at-creation build. External placement of an initially
      // hidden HWND can leave the runtime's cached visibility unchanged.
      await closeMain();
      await hub.wait(async () => !(await snapshot()).visible, 'Native Close did not hide to tray');
      const hidden = await snapshot();
      await tray('open');
      await hub.wait(async () => (await snapshot()).visible, 'Open Hub did not restore the window');
      // Wait for the native command to settle before sampling foreground.
      await tray();
      const restored = await snapshot();
      assert.equal(restored.hwnd, hwnd);
      console.log('Tray lifecycle', { menu, hidden, restored });
      const reopened = await visibleConnection(browser, installation);
      assert.equal(reopened.session, session);
      assert.equal(reopened.generation, generation);
      await tray('exit');
      const confirmation = () => browser.execute(() =>
        document.querySelector('dialog[open] #hub-exit-targets')?.textContent);
      await hub.wait(confirmation, 'Exit confirmation missing');
      assert.equal(restored.foreground, hwnd, 'Windows denied foreground activation');
      // The normal teardown owner confirms the displayed decision after release.
      return { menu, session, generation, hidden, restored, confirmation: await confirmation() };
    },
    async settle() {
      if (!attempted) return;
      const status = await desktop.release();
      assert.equal(status.desktop_owned, false);
      for (const field of ['native_input', 'presentation', 'desktop_lease', 'worker_exit'])
        assert.equal(status.settlement?.[field], true, 'Computer Use must settle ' + field);
      return status.settlement;
    },
  });
}
