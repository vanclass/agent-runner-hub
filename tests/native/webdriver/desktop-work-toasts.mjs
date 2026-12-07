import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { defineNativeCase, BlockedPrerequisite } from '../../../tools/native-probe/case.mjs';
import { Dom } from '../../../tools/native-probe/dom.mjs';
import { commandMs, pollMs } from '../../../tools/native-probe/limits.mjs';

const toast = 'desktop-notifications';
const command = (browser, cmd, args = {}) => browser.execute(
  (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args), cmd, args);
const configure = (browser, display, enabled = true, generation = 0, displayName = null) =>
  command(browser, 'desktop_notifications_settings', { settings: { display, displayName, enabled, generation } });
const ready = browser => browser.waitUntil(() => browser.execute(() => !!window.__TAURI_INTERNALS__?.invoke
  && !!document.querySelector('.installation-setup[open]')), { timeout: commandMs });

const powershell = promisify(execFile);
async function explorerProbe(script, env = {}) {
  const { stdout } = await powershell('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand',
    Buffer.from(script, 'utf16le').toString('base64')], {
    env: { ...process.env, ...env }, windowsHide: true, timeout: commandMs + commandMs,
  });
  return stdout.trim();
}

const shellWindows = '$views = (New-Object -ComObject Shell.Application).Windows()';
async function explorerSelection(folder, expected, existing) {
  return JSON.parse(await explorerProbe(`
    $ErrorActionPreference = 'Stop'
    ${shellWindows}
    $deadline = [DateTime]::UtcNow.AddMilliseconds(${commandMs})
    do {
      foreach ($view in $views) {
        if ($view.Document.Folder.Self.Path -ne $env:HUB_PROBE_FOLDER) { continue }
        $selected = @($view.Document.SelectedItems() | ForEach-Object Path)
        if ($env:HUB_PROBE_ARCHIVE -and ($selected.Count -ne 1 -or $selected[0] -cne $env:HUB_PROBE_ARCHIVE)) { continue }
        if (!$env:HUB_PROBE_ARCHIVE -and $selected.Count) { continue }
        @{ parent = $view.Document.Folder.Self.Path; selected = $selected } | ConvertTo-Json -Compress
        if ($view.HWND -and $view.HWND -notin ($env:HUB_PROBE_EXISTING -split ',')) { $view.Quit() }
        exit 0
      }
      Start-Sleep -Milliseconds ${pollMs}
    } while ([DateTime]::UtcNow -lt $deadline)
    throw 'Explorer did not show the fixture folder with the expected selection'
  `, { HUB_PROBE_FOLDER: folder, HUB_PROBE_ARCHIVE: expected, HUB_PROBE_EXISTING: existing }));
}

async function openToasts(browser) {
  await browser.execute(async () => {
    const native = window.__TAURI_INTERNALS__;
    const target = { kind: 'WebviewWindow', label: 'main' };
    await native.invoke('plugin:event|listen', { event: 'desktop-notifications-ready', target,
      handler: native.transformCallback(() => { window.toastProbeReady = true; }) });
    await native.invoke('plugin:event|listen', { event: 'desktop-notification-clicked', target,
      handler: native.transformCallback(({ payload }) => { window.toastProbeClick = payload; }) });
  });
  await command(browser, 'desktop_notifications_open');
  await browser.waitUntil(() => browser.execute(() => window.toastProbeReady === true), { timeout: commandMs });
}

const sendCards = (browser, cards) =>
  command(browser, 'plugin:event|emit_to', {
    target: { kind: 'WebviewWindow', label: toast }, event: 'desktop-notifications-state',
    payload: { theme: 'light', language: 'en', generation: 0, cards },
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
    if (!(await browser.getWindowHandles()).includes(toast)
      || !await command(browser, 'plugin:window|is_visible', { label: toast })) return false;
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

export async function prepareRunnerToast(browser, hub, mode, completionOnly = false) {
  let display, monitor;
  if (!completionOnly) {
    const displays = await command(browser, 'desktop_notification_displays');
    const monitors = await command(browser, 'plugin:window|available_monitors');
    display = displays.find(display => !display.primary) ?? displays.find(display => display.primary);
    assert.ok(display, 'Expected an active Windows display option');
    monitor = monitors.find(monitor => monitor.name.split('\\').at(-1) === display.name);
    assert.ok(monitor, 'Hub display option must name an active GDI desktop surface');
  }
  await hub.settings.openMenu('work');
  await hub.dom.click('[data-menu-item="desktop-notification-settings"]');
  if (mode !== 'disabled') {
    await hub.dom.click('[data-menu-item="notification-popups"]');
    if (display) {
      await hub.wait(() => hub.dom.state(`[data-menu-item="work-display-${display.number}"]`), 'Display menu unavailable');
      await hub.dom.click(`[data-menu-item="work-display-${display.number}"]`);
    }
  }
  await hub.dom.click('.application-menu-shield');
  if (completionOnly) {
    const enabled = await browser.execute(() => JSON.parse(localStorage.getItem('agent-runner-hub.preferences.v1'))
      ?.desktopWorkPopups === true);
    if (!enabled) throw new BlockedPrerequisite('Hub Settings did not enable desktop Work popups');
  }
  if (!completionOnly) assert.equal(await browser.execute(() => JSON.parse(localStorage.getItem('agent-runner-hub.preferences.v1'))
    ?.notificationSounds?.workCompleted ?? null), null, 'Work sound must be Silent');
  if (mode === 'minimized') {
    await browser.minimizeWindow();
    await hub.wait(() => command(browser, 'plugin:window|is_minimized'), 'Main Hub did not minimize');
  } else if (mode === 'tray') {
    await hub.settings.edit('closeBehavior', 'tray');
    await browser.closeWindow();
    await hub.wait(async () => !await command(browser, 'plugin:window|is_visible'), 'Main Hub did not hide to tray');
  }
  assert.ok(!(await browser.getWindowHandles()).includes(toast), 'No toast window before Work');
  return { monitor, display, mode, completionOnly };
}

export async function verifyRunnerToast(browser, { monitor, display, mode, completionOnly }, completion) {
  const main = { visible: await command(browser, 'plugin:window|is_visible'),
    minimized: await command(browser, 'plugin:window|is_minimized') };
  if (!completionOnly) {
    assert.equal(main.minimized, mode === 'minimized');
    if (mode !== 'minimized') assert.equal(main.visible, mode === 'background');
  }
  if (mode === 'disabled') {
    assert.ok(!(await browser.getWindowHandles()).includes(toast), 'Disabled completion opened a toast window');
    return { main, suppressed: true };
  }
  if (completionOnly) await browser.waitUntil(async () => (await browser.getWindowHandles()).includes(toast)
    && await command(browser, 'plugin:window|is_visible', { label: toast }),
    { timeout: commandMs, timeoutMsg: 'Desktop Work popup did not become visible' });
  const position = completionOnly ? undefined : await placement(browser, monitor);
  await browser.switchToWindow(toast);
  try {
    if (completionOnly) await browser.waitUntil(() => browser.execute(count =>
      [...document.querySelectorAll('.work-toast-card:not(.dismissing)')].length === count, completion.count ?? 1),
      { timeout: commandMs, timeoutMsg: 'Visible popup did not render a Work card' });
    const cards = await browser.execute(() => [...document.querySelectorAll('.work-toast-card')].map(card => ({
      name: card.querySelector('.work-toast-name').textContent,
      heading: card.querySelector('.work-toast-heading > span:nth-child(2)').textContent,
      height: card.getBoundingClientRect().height
    })));
    assert.equal(cards.length, completion.count ?? 1, 'Expected one card for each confirmed event');
    assert.equal(cards[0].name, completion.tabName);
    if (completion.heading) assert.ok(cards.every(card => card.heading === completion.heading));
    assert.ok(cards[0].height > 0);
    return { main, display, position, cardCount: cards.length, cardName: cards[0].name, heading: cards[0].heading, visible: true };
  } finally {
    await browser.switchToWindow('main');
  }
}

export const desktopWorkToastsCase = defineNativeCase({
  id: 'desktop-work-toast-displays',
  presentation: 'nonactivating',
  ready,
  async run(browser) {
    const monitors = await command(browser, 'plugin:window|available_monitors');
    if (monitors.length !== 2) throw new BlockedPrerequisite('This case requires two extended Windows displays');
    return { monitors, displays: await command(browser, 'desktop_notification_displays') };
  },
  async observe(browser) {
    const displays = await command(browser, 'desktop_notification_displays');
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
    await sendCards(browser, [{ id: 'work', title: 'Placement probe', heading: 'Task Published', marker: 'idle',
      completedAt: Date.now() }, { id: 'project', title: 'Game · Settings · Partial', heading: 'Project Management',
      marker: 'attention', completedAt: Date.now() }]);
    const shownOnSecondary = await placement(browser, secondary);
    assert.equal(secondaryDisplay.name, secondary.name.split('\\').at(-1));
    await configure(browser, primaryDisplay.number, true, 0, secondaryDisplay.name);
    await placement(browser, secondary);
    await configure(browser, primaryDisplay.number);
    const movedToPrimary = await placement(browser, primary);
    const unavailable = Math.max(...displays.map(display => display.number)) + 1;
    await configure(browser, secondaryDisplay.number);
    await placement(browser, secondary);
    await configure(browser, unavailable);
    const unavailableFallback = await placement(browser, primary);
    await configure(browser, secondaryDisplay.number, true, 0, 'DISPLAY4294967295');
    await placement(browser, primary);
    await configure(browser, unavailable, false, 1);
    assert.equal(await command(browser, 'plugin:window|is_visible', { label: toast }), false);
    await configure(browser, unavailable, true, 1);
    await browser.switchToWindow(toast);
    try {
      for (let left = -300; left < -295; left++) {
        await command(browser, 'desktop_notifications_region', {
          regions: [{ left, top: 0, right: left + 20, bottom: 20, radius: 6 }], generation: 1,
        });
      }
    } finally {
      await browser.switchToWindow('main');
    }
    let failures;
    await browser.waitUntil(async () => {
      const history = await command(browser, 'hub_log', { request: { retentionDays: 30, event: null } });
      failures = history.records.filter(record => record.code === 'WORK_POPUP_REGION_FAILED');
      return failures.length > 0;
    }, { timeout: commandMs });
    assert.deepEqual(failures.map(({ operation, actual, target }) => ({ operation, actual, target })), [{
      operation: 'desktop-work-popup/apply-region', actual: 'All card bounds are outside the toast client area',
      target: `Display/${unavailable}/${primary.name.split('\\').at(-1)}`,
    }]);
    await browser.switchToWindow(toast);
    try {
      const region = (left) => command(browser, 'desktop_notifications_region', {
        regions: [{ left, top: 0, right: left + 20, bottom: 20, radius: 6 }], generation: 1,
      });
      await region(0);
      await browser.switchToWindow('main');
      await browser.waitUntil(() => command(browser, 'plugin:window|is_visible', { label: toast }), { timeout: commandMs });
      await browser.switchToWindow(toast);
      await region(-300);
      await region(-301);
      // Two separately detected renderer failure streaks must both reach the Hub log.
      for (let occurrence = 0; occurrence < 2; occurrence++) {
        await command(browser, 'desktop_notifications_client_failure', { failure: 'region' });
      }
    } finally {
      await browser.switchToWindow('main');
    }
    await browser.waitUntil(async () => {
      const { records } = await command(browser, 'hub_log', { request: { retentionDays: 30, event: null } });
      return records.filter(record => record.code === 'WORK_POPUP_REGION_FAILED').length === 2
        && records.filter(record => record.code === 'WORK_POPUP_REGION_DISPATCH_FAILED').length === 2;
    }, { timeout: commandMs });
    assert.equal(await hubMonitor(), primary.name);
    return { primaryDisplay, secondaryDisplay, shownOnSecondary, movedToPrimary, unavailable, unavailableFallback,
      hubMonitor: primary.name, hiddenWhenDisabled: true };
  },
});

async function clickExportToast(browser, archive, folder, expected, existing) {
  const operationId = randomUUID();
  await command(browser, 'plugin:event|emit_to', {
    target: { kind: 'WebviewWindow', label: 'main' }, event: 'workload-management-result',
    payload: { method: 'export.start', operationId, outcome: 'success', archive, sourceTabName: 'Export probe' },
  });
  await browser.waitUntil(async () => (await browser.getWindowHandles()).includes(toast),
    { timeout: commandMs, timeoutMsg: 'Hub did not open a notification window for the export result' });
  const primary = await command(browser, 'plugin:window|primary_monitor');
  await placement(browser, primary);
  await browser.switchToWindow(toast);
  try {
    const name = path.basename(archive);
    await browser.waitUntil(() => browser.execute(name => document.querySelector('.work-toast-card:not(:disabled) .work-toast-name')
      ?.textContent === name, name), { timeout: commandMs });
    await new Dom(browser).click('.work-toast-card:not(:disabled)');
    const result = await explorerSelection(folder, expected, existing);
    assert.deepEqual(result, { parent: folder, selected: expected ? [expected] : [] });
    return result;
  } finally { await browser.switchToWindow('main'); }
}

export const workloadExportToastCase = defineNativeCase({
  id: 'desktop-workload-export-click',
  presentation: 'nonactivating',
  ready,
  async run(browser) {
    await browser.execute(() => {
      const key = 'agent-runner-hub.preferences.v1';
      const preferences = JSON.parse(localStorage.getItem(key)) ?? {};
      localStorage.setItem(key, JSON.stringify({ version: 1, language: 'en', theme: 'light', singleEntry: {}, ...preferences,
        desktopWorkPopups: true, desktopWorkActivateHub: true, desktopWorkCopyRevision: true }));
    });
    await browser.refresh();
    await ready(browser);
  },
  async observe(browser) {
    const existing = await explorerProbe(`${shellWindows}; ($views | ForEach-Object HWND) -join ','`);
    const root = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'hub-export-toast-'));
    const folder = path.join(root, 'export');
    const fallback = path.join(root, 'fallback');
    const archive = path.join(folder, 'Output (2).zip');
    try {
      await fs.mkdir(folder);
      await fs.mkdir(fallback);
      const zip = Buffer.alloc(22);
      zip.writeUInt32LE(0x06054b50);
      await fs.writeFile(archive, zip);
      const selected = await clickExportToast(browser, archive, folder, archive, existing);
      const parent = await clickExportToast(browser, path.join(fallback, 'Removed.zip'), fallback, '', existing);
      return { selected, parent };
    } finally {
      await browser.switchToWindow('main');
      await fs.rm(archive, { force: true });
      for (const dir of [folder, fallback, root]) await fs.rmdir(dir).catch(error => { if (error.code !== 'ENOENT') throw error; });
    }
  },
});

export const desktopWorkToastClickCase = defineNativeCase({
  id: 'desktop-work-toast-clicks',
  presentation: 'nonactivating',
  ready,
  async run() {},
  async observe(browser) {
    const revision = ' ' + randomUUID() + ' ';
    const card = { id: 'copy', title: 'Revision probe', heading: 'Task Published', marker: 'idle', completedAt: Date.now() };
    const project = { id: 'project', title: 'Game · Settings · Partial', heading: 'Project Management',
      marker: 'attention', completedAt: card.completedAt };
    await configure(browser, null);
    await openToasts(browser);
    // Exercise the real native click transport with fixture-owned callbacks. The browser tests exercise feature dispatch.
    await browser.execute(async revision => {
      const native = window.__TAURI_INTERNALS__;
      await native.invoke('plugin:event|listen', { event: 'desktop-notification-clicked',
        target: { kind: 'WebviewWindow', label: 'main' },
        handler: native.transformCallback(async ({ payload }) => {
          if (payload.id === 'copy') await native.invoke('plugin:clipboard-manager|write_text', { text: revision });
          if (payload.id === 'activate') await native.invoke('activate_hub');
          window.toastProbeAction = payload.id;
        }) });
    }, revision);
    await browser.minimizeWindow();
    const minimized = () => command(browser, 'plugin:window|is_minimized', { label: 'main' });
    assert.equal(await minimized(), true);
    const selector = '.work-toast-card:not(:disabled)';
    const dom = new Dom(browser);
    const primary = await command(browser, 'plugin:window|primary_monitor');
    await sendCards(browser, [card, project]);
    const position = await placement(browser, primary);
    assert.equal(await minimized(), true);
    await browser.switchToWindow(toast);
    const bounds = await browser.execute(() => [...document.querySelectorAll('.work-toast-card')].map(
      item => ({ heading: item.querySelector('.work-toast-heading > span:nth-child(2)').textContent,
        top: item.getBoundingClientRect().top, bottom: item.getBoundingClientRect().bottom })));
    assert.equal(bounds.length, 2);
    assert.equal(bounds[0].heading, 'Task Published');
    assert.equal(bounds[1].heading, 'Project Management');
    assert.ok(bounds[1].bottom < bounds[0].top, 'Project card stacks above the first Work card');
    await verifyWindowsClipboard(revision, () => dom.click(selector));
    await browser.switchToWindow('main');
    await browser.waitUntil(() => browser.execute(() => window.toastProbeAction === 'copy'), { timeout: commandMs });
    assert.deepEqual(await browser.execute(() => window.toastProbeClick), { id: 'copy', generation: 0 });
    assert.equal(await minimized(), true);
    await sendCards(browser, [{ ...card, id: 'activate', title: 'Activate probe' }]);
    await browser.switchToWindow(toast);
    await browser.waitUntil(() => browser.execute(() => !!document.querySelector('.work-toast-card:not(:disabled) .work-toast-name')
      && document.querySelector('.work-toast-card:not(:disabled) .work-toast-name').textContent === 'Activate probe'),
    { timeout: commandMs });
    await dom.click(selector);
    await browser.switchToWindow('main');
    await browser.waitUntil(() => browser.execute(() => window.toastProbeAction === 'activate'), { timeout: commandMs });
    assert.deepEqual(await browser.execute(() => window.toastProbeClick), { id: 'activate', generation: 0 });
    assert.equal(await minimized(), false);
    await configure(browser, null, false, 1);
    return { position, bounds, exactWindowsClipboardReadback: true, remainedMinimized: true, restoredWhenEnabled: true };
  },
});
