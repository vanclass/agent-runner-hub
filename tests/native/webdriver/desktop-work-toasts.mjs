import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { defineNativeCase, BlockedPrerequisite } from '../../../tools/native-probe/case.mjs';
import { Dom } from '../../../tools/native-probe/dom.mjs';
import { commandMs, pollMs } from '../../../tools/native-probe/limits.mjs';

const toast = 'work-completion-toasts';
const command = (browser, cmd, args = {}) => browser.execute(
  (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args), cmd, args);
const configure = (browser, display, enabled = true, generation = 0) =>
  command(browser, 'desktop_work_toasts_settings', { settings: { display, enabled, generation } });
const ready = browser => browser.waitUntil(() => browser.execute(() => !!window.__TAURI_INTERNALS__?.invoke
  && !!document.querySelector('.installation-setup[open]')), { timeout: commandMs });

async function openToasts(browser) {
  await browser.execute(async () => {
    const native = window.__TAURI_INTERNALS__;
    const target = { kind: 'WebviewWindow', label: 'main' };
    await native.invoke('plugin:event|listen', { event: 'desktop-work-toasts-ready', target,
      handler: native.transformCallback(() => { window.toastProbeReady = true; }) });
    await native.invoke('plugin:event|listen', { event: 'desktop-work-toast-clicked', target,
      handler: native.transformCallback(({ payload }) => { window.toastProbeClick = payload; }) });
  });
  await command(browser, 'desktop_work_toasts_open');
  await browser.waitUntil(() => browser.execute(() => window.toastProbeReady === true), { timeout: commandMs });
}

const sendCards = (browser, cards, { copyRevision = false, activateHub = true } = {}) =>
  command(browser, 'plugin:event|emit_to', {
    target: { kind: 'WebviewWindow', label: toast }, event: 'desktop-work-toasts-state',
    payload: { theme: 'light', language: 'en', generation: 0, cards, copyRevision, activateHub },
  });

async function verifyWindowsClipboard(revision, click) {
  // Keep previous clipboard data in the STA process. Only an exact test value permits restoration.
  const script = `
    $ErrorActionPreference = 'Stop'
    Add-Type -AssemblyName System.Windows.Forms
    $clipboard = [Windows.Forms.Clipboard]
    $previous = $clipboard::GetDataObject()
    [Console]::WriteLine('ready')
    $deadline = [DateTime]::UtcNow.AddMilliseconds(${commandMs})
    do {
      if ([string]::Equals($clipboard::GetText(), $env:HUB_TEST_REVISION, [StringComparison]::Ordinal)) {
        if ($null -eq $previous -or $previous.GetFormats().Count -eq 0) { $clipboard::Clear() }
        else { $clipboard::SetDataObject($previous, $true) }
        exit 0
      }
      Start-Sleep -Milliseconds ${pollMs}
    } while ([DateTime]::UtcNow -lt $deadline)
    exit 1
  `;
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand',
    Buffer.from(script, 'utf16le').toString('base64')], {
    env: { ...process.env, HUB_TEST_REVISION: revision }, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
  });
  const exit = once(child, 'close').then(([code]) => code, () => null);
  const started = once(child.stdout, 'data', { signal: AbortSignal.timeout(commandMs) });
  const marker = await Promise.race([started.then(([chunk]) => chunk.toString().trim()), exit.then(() => null)]);
  if (marker !== 'ready') throw new BlockedPrerequisite('Windows clipboard observer could not snapshot clipboard');
  try { await click(); }
  finally { assert.equal(await exit, 0, 'Expected exact revision on Windows clipboard and successful restoration'); }
}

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
  ready,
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
    await configure(browser, secondaryDisplay.number);
    await openToasts(browser);
    await sendCards(browser, [{ tabId: 'probe', workId: 'probe', tabName: 'Placement probe',
      runMode: 'task-run', completedAt: Date.now() }]);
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

export const desktopWorkToastClickCase = defineNativeCase({
  id: 'desktop-work-toast-clicks',
  presentation: 'nonactivating',
  ready,
  async run() {},
  async observe(browser) {
    const revision = ' ' + randomUUID() + ' ';
    const card = { tabId: 'probe', workId: 'copy', tabName: 'Revision probe',
      runMode: 'task-run', completedAt: Date.now(), revision };
    await configure(browser, null);
    await openToasts(browser);
    await browser.minimizeWindow();
    const minimized = () => command(browser, 'plugin:window|is_minimized', { label: 'main' });
    assert.equal(await minimized(), true);
    const selector = '.work-toast-card';
    const dom = new Dom(browser);
    for (const activateHub of [false, true]) {
      await browser.execute(() => { window.toastProbeClick = null; });
      const workId = activateHub ? 'activate' : 'copy';
      await sendCards(browser, [{ ...card, workId }], { copyRevision: !activateHub, activateHub });
      await browser.switchToWindow(toast);
      await browser.waitUntil(async () => !!await dom.state(selector), { timeout: commandMs });
      if (activateHub) await dom.click(selector);
      else await verifyWindowsClipboard(revision, () => dom.click(selector));
      await browser.switchToWindow('main');
      await browser.waitUntil(() => browser.execute(() => !!window.toastProbeClick), { timeout: commandMs });
      assert.deepEqual(await browser.execute(() => window.toastProbeClick), { tabId: 'probe', workId, activateHub });
      assert.equal(await minimized(), !activateHub);
    }
    await configure(browser, null, false, 1);
    return { exactWindowsClipboardReadback: true, remainedMinimized: true, restoredWhenEnabled: true };
  },
});
