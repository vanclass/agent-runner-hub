import { openAppEntry } from './application-menu.mjs';
import { test, expect, useRunnerTestSettings, transport, configure, create } from './runner-test-setup.mjs';

useRunnerTestSettings();

const dialog = page => page.getByRole('dialog');

const settings = page => openAppEntry(page, 'runner', 'installation');

const saved = page => page.evaluate(() => window.__TAURI_INTERNALS__.invoke('runner_location_read'));

async function assertTransient(page, attachStore, expectedRoot) {
  await attachStore(page);
  await page.addInitScript(() => {
    window.__HUB_TRANSIENT__ = true;
    window.__setupMounted = false;
    new MutationObserver(records => {
      for (const record of records) for (const node of record.addedNodes) {
        if (node instanceof Element && (node.matches('.installation-setup') || node.querySelector('.installation-setup')))
          window.__setupMounted = true;
      }
    }).observe(document, { childList: true, subtree: true });
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    const gate = new Promise(resolve => { window.__finishInstallation = resolve; });
    window.__installationProbes = [];
    window.__installationOpens = [];
    native.invoke = async (command, args) => {
      if (command === 'runner_resolve') { window.__installationProbes.push(args.location); await gate; }
      if (command === 'pty_open') window.__installationOpens.push(args.request.runnerLocation);
      return invoke(command, args);
    };
  });
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => window.__installationProbes)).toEqual([expectedRoot]);
  await expect(page.getByRole('status')).toContainText('Verifying');
  await expect(page.locator('.single-entry')).toHaveCount(0);
  await page.evaluate(() => window.__finishInstallation());
  await expect(page.locator('.single-entry')).toHaveAttribute('aria-current', 'page');
  expect(await page.evaluate(() => window.__setupMounted)).toBe(false);
  await expect(page.locator('.runner-row')).toHaveCount(0);
}

for (const language of ['en', 'ko']) for (const theme of ['light', 'black']) {
  test(`installation setup: mandatory accessible layout ${language} ${theme}`, async ({ page }, info) => {
    await transport(page);
    await page.goto('/');
    await page.getByRole('combobox', { name: 'Language', exact: true }).selectOption(language);
    await page.getByRole('button', { name: language === 'en' ? (theme === 'light' ? 'Light' : 'Black') : (theme === 'light' ? '라이트' : '블랙'), exact: true }).click();
    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page).getByRole('textbox')).toHaveValue('');
    await expect(dialog(page).locator('button[type=submit]')).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toBeVisible();
    await page.mouse.click(5, 5);
    await expect(dialog(page)).toBeVisible();
    expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(0);
    for (const width of [1000, 540, 360]) {
      await page.setViewportSize({ width, height: 640 });
      const box = await dialog(page).boundingBox();
      expect(box.width).toBeLessThanOrEqual(500);
      expect(Math.abs(box.x + box.width / 2 - width / 2)).toBeLessThan(2);
      await expect(dialog(page).locator('button[type=submit]')).toBeInViewport();
      await dialog(page).getByRole('textbox').focus();
      for (let i = 0; i < 8; ++i) {
        await page.keyboard.press('Tab');
        expect(await page.evaluate(() => !!document.activeElement.closest('dialog'))).toBe(true);
      }
      await info.attach(`setup-${language}-${theme}-${width}`, { body: await page.screenshot(), contentType: 'image/png' });
    }
    await dialog(page).getByRole('textbox').fill('/missing');
    await dialog(page).locator('button[type=submit]').click();
    await expect(dialog(page).getByRole('alert')).toContainText('managed Python');
    await page.keyboard.press('Escape'); await page.mouse.click(5, 5);
    await expect(dialog(page)).toBeVisible();
    expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(0);
    await dialog(page).getByRole('textbox').fill('/fixture/install');
    await dialog(page).getByRole('textbox').press('Enter');
    await expect(dialog(page)).toHaveCount(0);
    await expect(page.locator('.single-entry')).toHaveAttribute('aria-current', 'page');
    expect(await saved(page)).toBe('/fixture/install');
    await expect(page.locator('.output .runner-location')).toHaveCount(0);
  });
}

test('installation setup: browser preview reports native requirement without invoking missing runtime', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  const originalFailure = await page.evaluate(async () => {
    try { await (await import('/node_modules/@tauri-apps/plugin-dialog/dist-js/index.js')).open({ directory: true }); }
    catch (reason) { return String(reason); }
  });
  expect(originalFailure).toContain("Cannot read properties of undefined (reading 'invoke')");
  await dialog(page).getByRole('textbox').fill('C:\\manual paste');
  await dialog(page).getByRole('button', { name: 'Browse for AgentRunner location', exact: true }).click();
  await expect(dialog(page).getByRole('alert')).toContainText('Tauri desktop Hub');
  await expect(dialog(page).getByRole('textbox')).toHaveValue('C:\\manual paste');
  await dialog(page).locator('button[type=submit]').click();
  await expect(dialog(page).getByRole('alert').last()).toContainText('run.cmd');
  await page.getByRole('combobox', { name: 'Language', exact: true }).selectOption('ko');
  await expect(dialog(page).getByRole('alert').last()).toContainText('데스크톱');
  expect(errors).toEqual([]);
});

test('installation setup: an invalid saved location can be corrected', async ({ page }) => {
  await transport(page);
  await page.addInitScript(() => {
    localStorage.setItem('agent-runner-hub.installation', '/missing');
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    window.__installationProbes = [];
    native.invoke = (command, args) => {
      if (command === 'runner_resolve') window.__installationProbes.push(args.location);
      return invoke(command, args);
    };
  });
  await page.goto('/');
  const setup = dialog(page);
  await expect(setup.getByRole('alert')).toContainText('managed Python');
  const location = setup.getByRole('textbox');
  await expect(location).toHaveValue('/missing');
  expect(await page.evaluate(() => localStorage.getItem('agent-runner-hub.installation'))).toBe('/missing');
  expect(await page.evaluate(() => window.__installationProbes)).toEqual(['/missing']);
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(0);
  await location.fill('/fixture/install');
  await setup.locator('button[type=submit]').click();
  await expect(setup).toHaveCount(0);
  expect(await saved(page)).toBe('/fixture/install');
});

test('installation setup: pending saved verification blocks restoration then starts each owner once', async ({ page }, info) => {
  await transport(page);
  await page.addInitScript(() => {
    localStorage.setItem('agent-runner-hub.installation', '/fixture/install');
    localStorage.setItem('agent-runner-hub.workspace.v1', JSON.stringify({ version: 1, tabs: [
      { id: '12345678-1234-1234-1234-123456789abc', createdOrder: 4, name: 'Retained Runner', installationRoot: '/fixture/other', launchOnOpen: true }
    ] }));
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    const gate = new Promise(resolve => { window.__finishInstallation = resolve; });
    window.__installationProbes = 0;
    window.__startupListeners = [];
    native.invoke = async (command, args) => {
      if (command === 'runner_resolve') { window.__installationProbes++; await gate; }
      if (command === 'plugin:event|listen' && /tauri:\/\/(close-requested|drag-)|^hub-exit-requested$/.test(args.event))
        window.__startupListeners.push(args.event);
      return invoke(command, args);
    };
  });
  await page.goto('/');
  await expect(page.getByRole('status')).toContainText('Verifying');
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.locator('.single-entry')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('agent-runner-hub.installation'))).toBe('/fixture/install');
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).tabs[0].name)).toBe('Retained Runner');
  await page.evaluate(() => window.__finishInstallation());
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.locator('.runner-name')).toHaveText(['Retained Runner']);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.count())).toBe(2);
  await expect(page.locator('.single-entry')).toHaveAttribute('aria-current', 'page');
  expect(await saved(page)).toBe('/fixture/install');
  expect(await page.evaluate(() => localStorage.getItem('agent-runner-hub.installation'))).toBeNull();
  const tabs = await page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).tabs);
  expect(tabs[0].installationRoot).toBe('/fixture/other');
  const probes = await page.evaluate(() => window.__installationProbes);
  await info.attach('installation-probes', { body: JSON.stringify({ probes }), contentType: 'application/json' });
  expect(probes).toBe(1);
  const { listeners, exitEvent } = await page.evaluate(() => ({ listeners: window.__startupListeners,
    exitEvent: navigator.userAgent.includes('Windows') ? 'hub-exit-requested' : 'tauri://close-requested' }));
  expect(listeners.filter(event => event === exitEvent)).toHaveLength(1);
  expect(listeners.filter(event => event.startsWith('tauri://drag-'))).toHaveLength(4);
});

test('installation setup: later changes preserve tabs and failed drafts, valid restart bypasses setup', async ({ page }) => {
  await transport(page); await configure(page); await create(page);
  await settings(page);
  await dialog(page).getByRole('textbox').fill('/missing');
  await dialog(page).locator('button[type=submit]').click();
  await expect(dialog(page).getByRole('alert')).toContainText('managed Python');
  expect(await saved(page)).toBe('/fixture/install');
  await dialog(page).getByRole('textbox').fill('/fixture/other');
  await dialog(page).locator('button[type=submit]').click();
  await expect(dialog(page).getByRole('status')).toContainText('Verified');
  await page.keyboard.press('Escape');
  await expect(page.locator('.runner-row .nav-row')).toHaveAttribute('aria-current', 'page');
  const tabs = await page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).tabs);
  expect(tabs[0].installationRoot).toBe('/fixture/install');
  await page.reload();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.locator('.single-entry')).toHaveAttribute('aria-current', 'page');
  expect(await saved(page)).toBe('/fixture/other');
  await expect(page.locator('.runner-row')).toHaveCount(1);
});

test('installation setup: unreadable shared location opens correction without falling back to legacy', async ({ page }) => {
  await transport(page, undefined, { sharedInstallation: true });
  await page.exposeFunction('fixtureInstallationStore', () => { throw new Error('fixture location read denied'); });
  await page.addInitScript(() => localStorage.setItem('agent-runner-hub.installation', '/fixture/other'));
  await page.goto('/');
  await expect(dialog(page).getByRole('alert')).toContainText('fixture location read denied');
  await expect(dialog(page).getByRole('textbox')).toHaveValue('');
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(0);
});

test('installation setup: invalid shared location retains the draft and probes once before correction', async ({ page }) => {
  await transport(page, undefined, { sharedInstallation: true });
  await page.exposeFunction('fixtureInstallationStore', command => {
    expect(command).toBe('runner_location_read');
    return '/missing';
  });
  await page.addInitScript(() => {
    window.__HUB_TRANSIENT__ = true;
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    window.__installationProbes = [];
    native.invoke = (command, args) => {
      if (command === 'runner_resolve') window.__installationProbes.push(args.location);
      return invoke(command, args);
    };
  });
  await page.goto('/');
  await expect(dialog(page).getByRole('alert')).toContainText('managed Python');
  await expect(dialog(page).getByRole('textbox')).toHaveValue('/missing');
  expect(await page.evaluate(() => window.__installationProbes)).toEqual(['/missing']);
  await dialog(page).getByRole('textbox').fill('/fixture/install');
  await dialog(page).locator('button[type=submit]').click();
  await expect(page.locator('.single-entry')).toHaveAttribute('aria-current', 'page');
  expect(await page.evaluate(() => window.__installationProbes)).toEqual(['/missing', '/fixture/install']);
});

test('installation setup: fresh transient inherits the latest persistent change without mounting setup', async ({ page, browser }) => {
  let root = null;
  const writes = [];
  async function attachStore(peer) {
    await transport(peer, undefined, { sharedInstallation: true });
    await peer.exposeFunction('fixtureInstallationStore', (command, args) => {
      if (command === 'runner_location_read') return root;
      writes.push(args);
      root = args.location;
    });
  }
  await attachStore(page);
  await configure(page);
  const existingPeer = await browser.newPage();
  try {
    await assertTransient(existingPeer, attachStore, '/fixture/install');
    await settings(existingPeer);
    await expect(dialog(existingPeer).getByRole('textbox')).toHaveValue('/fixture/install');
    await settings(page);
    await dialog(page).getByRole('textbox').fill('/fixture/other');
    await dialog(page).locator('button[type=submit]').click();
    await expect(dialog(page).getByRole('status')).toContainText('Verified');
    await existingPeer.keyboard.press('Escape');
    await settings(existingPeer);
    await expect(dialog(existingPeer).getByRole('textbox')).toHaveValue('/fixture/install');
  } finally { await existingPeer.close(); }
  await page.addInitScript(() => localStorage.setItem('agent-runner-hub.installation', '/fixture/install'));
  await page.reload();
  await expect(page.locator('.single-entry')).toHaveAttribute('aria-current', 'page');
  expect(root).toBe('/fixture/other');
  expect(writes.map(write => write.location)).toEqual(['/fixture/install', '/fixture/other']);

  const transient = await browser.newPage();
  try {
    await assertTransient(transient, attachStore, '/fixture/other');
    await settings(transient);
    await expect(dialog(transient).getByRole('textbox')).toHaveValue('/fixture/other');
    await dialog(transient).getByRole('textbox').fill('/fixture/install');
    await dialog(transient).locator('button[type=submit]').click();
    await expect(dialog(transient).getByRole('status')).toContainText('Verified');
    await expect.poll(() => transient.evaluate(() => window.__installationOpens.at(-1))).toBe('/fixture/install');
    expect(root).toBe('/fixture/other');
    expect(writes).toHaveLength(2);
  } finally { await transient.close(); }
});

test('invalid saved installation blocks restart prewarming until the user verifies a correction', async ({ page }) => {
  await transport(page);
  await page.addInitScript(() => localStorage.setItem('agent-runner-hub.installation', '/missing'));
  await page.goto('/');
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('native bootstrap');
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(0);
  await page.getByRole('textbox', { name: 'AgentRunner location', exact: true }).fill('/fixture/install');
  await page.getByRole('button', { name: 'Verify and Start', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.acknowledgements.length)).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('runner_location_read'))).toBe('/fixture/install');
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(1);
});

test('configuration failure, launch failure and unexpected exit stay local to their affected context', async ({ page }) => {
  await transport(page, undefined, { captureHubLog: true }); await page.goto('/');
  await page.getByRole('textbox', { name: 'AgentRunner location', exact: true }).fill('/missing');
  await page.getByRole('button', { name: 'Verify and Start', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('native bootstrap');
  await expect(page.getByRole('button', { name: 'New Runner', exact: true })).toBeDisabled();
  await expect(page.locator('.runner-row')).toHaveCount(0);
  await page.getByRole('textbox', { name: 'AgentRunner location', exact: true }).fill('/fixture/install');
  await page.getByRole('button', { name: 'Verify and Start', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.acknowledgements.length)).toBeGreaterThan(0);
  await create(page);
  const firstId = await page.locator('.runner-row').first().getAttribute('data-runner-id');
  await page.evaluate(async () => {
    const fixture = window.__nativeFixture;
    fixture.sessions.get('pty-2').control.state = 'disconnected';
    await fixture.publish('pty-2');
    fixture.failNext();
  });
  await page.getByRole('button', { name: 'New Runner', exact: true }).click();
  await expect(page.locator('.runner-row').last().locator('.status-dot.failed')).toBeVisible();
  await expect(page.locator('.runner-output-diagnostic')).toContainText('fixture process launch failed');
  await page.locator(`[data-runner-id="${firstId}"] .nav-row`).click();
  await expect(page.locator('.terminal-host .xterm-screen')).toBeVisible();
  await page.evaluate(() => window.__nativeFixture.exit('pty-1', 23));
  await expect(page.getByRole('button', { name: /Runner terminated.*Exit code 23/ })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Runner instructions', exact: true })).toBeDisabled();
  expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual(['pty-2']);
});
