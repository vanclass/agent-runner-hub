import { test, expect, useRunnerTestSettings, transport, configure, create, activePty } from './runner-test-setup.mjs';

useRunnerTestSettings();

async function windowFixture(page, state) {
  await page.evaluate(state => {
    const bridge = window.__TAURI_INTERNALS__;
    const invoke = bridge.invoke;
    window.sizes = [];
    const size = { width: 1500, height: 1200 };
    const position = { x: -1800, y: 40 };
    const workArea = { size: { width: 1920, height: 1440 }, position: { x: -2160, y: 0 } };
    bridge.invoke = async (name, args) => {
      switch (name) {
        case 'plugin:window|is_maximized': return state === 'maximized';
        case 'plugin:window|is_fullscreen': return state === 'fullscreen';
        case 'plugin:window|scale_factor': return 1.5;
        case 'plugin:window|outer_position': return position;
        case 'plugin:window|inner_size': return size;
        case 'plugin:window|outer_size': return { width: 1515, height: 1245 };
        case 'plugin:window|current_monitor': return { size, position, workArea, scaleFactor: 1.5 };
        case 'plugin:window|set_size': window.sizes.push(args.value.toJSON().Physical); return;
        default: return invoke(name, args);
      }
    };
  }, state);
}

for (const state of ['maximized', 'fullscreen', 'normal']) {
  test('sidebar respects Windows bounds when ' + state, async ({ page }) => {
    await viewport(page, 1000);
    await transport(page);
    await configure(page);
    await windowFixture(page, state);
    await page.locator('.sidebar-divider').hover();
    await page.mouse.down();
    await page.mouse.move(320, 300);
    await page.mouse.up();
    await expect(page.locator('.sidebar')).toHaveCSS('width', '320px');
    await expect.poll(() => saved(page)).toBe(320);
    // Only 45 physical pixels remain between the decorated window and work-area edge.
    const sizes = () => page.evaluate(() => window.sizes);
    await expect.poll(sizes).toEqual(state === 'normal' ? [{ width: 1545, height: 1200 }] : []);
  });
}

const key = 'agent-runner-hub.preferences.v1';
const saved = page => page.evaluate(key => JSON.parse(localStorage.getItem(key))?.sidebarWidth, key);
const viewport = (page, width) => page.setViewportSize({ width, height: 800 });

test('sidebar tracks the pointer, saves on release and returns to responsive defaults', async ({ page }) => {
  await viewport(page, 1000);
  await transport(page);
  await configure(page);
  const bar = page.locator('.sidebar');
  const divider = page.locator('.sidebar-divider');
  await expect(bar).toHaveCSS('width', '220px');
  const highlight = () => divider.evaluate(node => getComputedStyle(node, '::after').backgroundColor);
  await page.mouse.move(600, 300);
  expect(await highlight()).toBe('rgba(0, 0, 0, 0)');
  await divider.hover();
  expect(await highlight()).toBe('rgb(40, 95, 165)');
  await expect(divider).toHaveCSS('cursor', 'ew-resize');
  await page.mouse.down();
  await page.mouse.move(280, 300);
  await expect(bar).toHaveCSS('width', '280px');
  await expect(divider).toHaveAttribute('data-dragging', '');
  expect(await highlight()).toBe('rgb(40, 95, 165)');
  await page.mouse.move(340, 300);
  await expect(bar).toHaveCSS('width', '340px');
  expect(await saved(page)).toBeUndefined();
  await page.mouse.up();
  await expect.poll(() => saved(page)).toBe(340);
  await page.reload();
  await expect(bar).toHaveCSS('width', '340px');
  await viewport(page, 550);
  await expect(page.locator('.workspace')).toHaveCSS('width', '360px');
  await viewport(page, 760);
  await expect(bar).toHaveCSS('width', '340px');
  await divider.dblclick();
  await expect(bar).toHaveCSS('width', '186px');
  await expect.poll(() => saved(page)).toBeUndefined();
  await viewport(page, 500);
  await expect(bar).toHaveCSS('width', '132px');
});

test('sidebar limits keep the mounted terminal and output through both directions', async ({ page }) => {
  await viewport(page, 1000);
  // The fixture has direct PTY resize. Windows coordinated fits have their own protocol case.
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { value: 'Macintosh' }));
  await transport(page);
  await configure(page);
  await create(page);
  const id = await activePty(page);
  await page.evaluate(id => window.__nativeFixture.emit(id, '\r\nRetained marker\r\n'), id);
  const screen = page.locator('.terminal-host .xterm-screen');
  const width = () => screen.evaluate(element => element.clientWidth);
  for (const [x, target] of [[850, 480], [30, 132]]) {
    const before = await width();
    await page.locator('.sidebar-divider').hover();
    await page.mouse.down();
    await page.mouse.move(x, 300, { steps: 8 });
    await page.mouse.up();
    await expect(page.locator('.sidebar')).toHaveCSS('width', target + 'px');
    await expect.poll(width).not.toBe(before);
    expect(await activePty(page)).toBe(id);
    await expect(page.locator('.xterm-rows')).toContainText('Retained marker');
    await expect(page.locator('textarea[data-instruction]')).toBeEnabled();
  }
});
