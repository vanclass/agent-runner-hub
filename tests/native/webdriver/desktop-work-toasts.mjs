import assert from 'node:assert/strict';
import { defineNativeCase, BlockedPrerequisite } from '../../../tools/native-probe/case.mjs';
import { commandMs } from '../../../tools/native-probe/limits.mjs';

const toast = 'work-completion-toasts';
const command = (browser, cmd, args = {}) => browser.execute(
  (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args), cmd, args);
const configure = (browser, display, enabled = true, generation = 0) =>
  command(browser, 'desktop_work_toasts_settings', { settings: { display, enabled, generation } });

async function placement(browser, monitor) {
  let result;
  await browser.waitUntil(async () => {
    if (!await command(browser, 'plugin:window|is_visible', { label: toast })) return false;
    const target = await command(browser, 'plugin:window|current_monitor', { label: toast });
    if (target?.name !== monitor.name) return false;
    const position = await command(browser, 'plugin:window|outer_position', { label: toast });
    const size = await command(browser, 'plugin:window|outer_size', { label: toast });
    const { workArea, scaleFactor } = monitor;
    const margin = Math.round(12 * scaleFactor);
    if (position.x + size.width !== workArea.position.x + workArea.size.width - margin
      || position.y + size.height !== workArea.position.y + workArea.size.height - margin) return false;
    result = { monitor: target.name, position, size, workArea, scaleFactor };
    return true;
  }, { timeout: commandMs, timeoutMsg: 'Visible toast stack did not reach the requested work area' });
  return result;
}

export const desktopWorkToastsCase = defineNativeCase({
  id: 'desktop-work-toast-displays',
  presentation: 'nonactivating',
  async ready(browser) {
    await browser.waitUntil(() => browser.execute(() => !!window.__TAURI_INTERNALS__?.invoke
      && !!document.querySelector('.installation-setup[open]')), { timeout: commandMs });
  },
  async run(browser) {
    const monitors = await command(browser, 'plugin:window|available_monitors');
    if (monitors.length !== 2) throw new BlockedPrerequisite('This case requires two extended Windows displays');
    return { monitors, displays: await command(browser, 'desktop_work_displays') };
  },
  async observe(browser) {
    const displays = await command(browser, 'desktop_work_displays');
    assert.equal(displays.length, 2);
    const [primaryDisplay] = displays.filter(display => display.primary);
    assert.equal(displays.filter(display => display.primary).length, 1);
    const secondaryDisplay = displays.find(display => !display.primary);
    const primary = await command(browser, 'plugin:window|primary_monitor');
    const monitors = await command(browser, 'plugin:window|available_monitors');
    const secondary = monitors.find(monitor => monitor.name !== primary.name);
    const hubMonitor = async () => (await command(browser, 'plugin:window|current_monitor')).name;
    assert.equal(await hubMonitor(), primary.name);
    await browser.execute(async () => {
      const native = window.__TAURI_INTERNALS__;
      const event = 'desktop-work-toasts-ready';
      const target = { kind: 'WebviewWindow', label: 'main' };
      await native.invoke('plugin:event|listen', { event, target,
        handler: native.transformCallback(() => { window.toastProbeReady = true; }) });
    });
    await configure(browser, secondaryDisplay.number);
    await command(browser, 'desktop_work_toasts_open');
    await browser.waitUntil(() => browser.execute(() => window.toastProbeReady === true), { timeout: commandMs });
    await command(browser, 'plugin:event|emit_to', {
      target: { kind: 'WebviewWindow', label: toast }, event: 'desktop-work-toasts-state',
      payload: { theme: 'light', language: 'en', generation: 0,
        cards: [{ tabId: 'probe', workId: 'probe', tabName: 'Placement probe',
          runMode: 'task-run', completedAt: Date.now() }] },
    });
    const shownOnSecondary = await placement(browser, secondary);
    await configure(browser, primaryDisplay.number);
    const movedToPrimary = await placement(browser, primary);
    const unavailable = Math.max(...displays.map(display => display.number)) + 1;
    await configure(browser, secondaryDisplay.number);
    await placement(browser, secondary);
    await configure(browser, unavailable);
    const unavailableFallback = await placement(browser, primary);
    await configure(browser, unavailable, false, 1);
    assert.equal(await command(browser, 'plugin:window|is_visible', { label: toast }), false);
    assert.equal(await hubMonitor(), primary.name);
    return { primaryDisplay, secondaryDisplay, shownOnSecondary, movedToPrimary, unavailable, unavailableFallback,
      hubMonitor: primary.name, hiddenWhenDisabled: true };
  },
});
