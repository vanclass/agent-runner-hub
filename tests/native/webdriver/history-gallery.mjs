import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { PNG } from 'pngjs';

const entry = '.gallery-entry';
const grid = '.gallery-grid';
const viewer = '.generated-image-dialog';
const reader = '.mixed-output[aria-hidden="false"]';
const earlier = '.work-pages button:nth-of-type(5)';

export async function stageGallery(signal) {
  for (let width = 3; width <= 18; width++) {
    const image = new PNG({ width, height: 10 });
    image.data.fill(width * 13);
    await signal('sample-' + width + '.png', PNG.sync.write(image));
  }
}

async function layout(hub, page) {
  const state = await hub.browser.execute(() => {
    const log = document.querySelector('.runner-log-viewport');
    const terminal = log.closest('.runner-terminal');
    const button = log.querySelector('.gallery-entry');
    const bookmark = log.querySelector('.work-url-bookmark');
    const rect = button?.getBoundingClientRect();
    const neighbor = bookmark?.getBoundingClientRect();
    return {
      page: log.querySelector('[aria-current="page"]').textContent,
      legacy: !!document.querySelector('.workspace-context, .generated-images'),
      log: [log.clientWidth, log.clientHeight],
      terminal: [terminal.clientWidth, terminal.clientHeight - parseFloat(getComputedStyle(terminal).paddingBottom)],
      count: button?.textContent,
      adjacent: !!neighbor && rect.width > 0 && rect.right <= neighbor.left && rect.y === neighbor.y,
    };
  });
  console.log('Workspace geometry', state);
  assert.equal(state.page, String(page));
  assert.equal(state.legacy, false);
  assert.ok(state.log.every((value, i) => Math.abs(value - state.terminal[i]) <= 1));
  assert.equal(state.count, '18');
  assert.ok(state.adjacent);
}

async function activate(hub, selector) {
  await hub.browser.execute(selector => document.querySelector(selector).focus({ preventScroll: true }), selector);
  await hub.dom.click(selector);
}

async function enlarge(hub) {
  const { browser, dom } = hub;
  const { top } = await dom.scroll(grid, { top: (await dom.state(grid)).scroll.height });
  assert.ok(top > 0);
  const opener = '.gallery-tile:last-child button';
  await hub.wait(() => dom.state(opener), 'Last retained thumbnail');
  await activate(hub, opener);
  const viewport = viewer + ' .focused-image-viewport';
  const preview = hub.images.viewer;
  const decoded = async () => (await preview.state())?.image?.naturalWidth;
  await hub.wait(decoded, 'Enlarged retained output');
  const width = await decoded();
  assert.equal(width, 18);
  assert.match((await dom.state(viewer)).text, /16 \/ 16/);
  await preview.zoom(-300);
  await hub.wait(() => browser.execute(selector =>
    new DOMMatrix(getComputedStyle(document.querySelector(selector + ' img')).transform).a > 1, viewport), 'Wheel zoom');
  for (const [type, clientX, clientY] of [['pointerdown', 100, 100], ['pointermove', 120, 130], ['pointerup', 120, 130]]) {
    await dom.dispatch(viewport, type, { pointerId: 1, pointerType: 'mouse', isPrimary: true,
      button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX, clientY }, 'PointerEvent');
  }
  const transform = await browser.execute(selector => {
    const matrix = new DOMMatrix(getComputedStyle(document.querySelector(selector + ' img')).transform);
    return [matrix.a, matrix.e, matrix.f];
  }, viewport);
  assert.deepEqual(transform.slice(1), [20, 30]);
  await dom.click('.gallery-navigation button:first-child');
  await hub.wait(async () => {
    const other = await decoded();
    return other && other !== width;
  }, 'Previous image');
  assert.match((await dom.state(viewer)).text, /15 \/ 16/);
  await dom.click('.gallery-navigation button:last-child');
  await hub.wait(async () => await decoded() === width, 'Next image');
  // Synthetic keys have no UA default action. Exercise the native dialog cancel route explicitly.
  if (await dom.key(viewer, 'Escape')) assert.equal(await dom.dispatch(viewer, 'cancel'), false);
  await hub.wait(async () => !(await dom.state(viewer)), 'Viewer dismissal');
  assert.equal((await dom.state(opener)).focused, true);
  assert.equal((await dom.state(grid)).scroll.top, top);
  assert.equal((await dom.state('.image-gallery summary')).text, '3P');
  console.log('Retained enlargement', { width, transform, top });
}

export async function verifyGallery(hub, root) {
  const { browser, dom } = hub;
  const original = name => readFile(path.join(root, 'signals', name));
  const ids = async turn => JSON.parse(await original(turn + '.json')).ids;
  const latest = await ids('latest');
  const samples = await ids('earlier');
  const tiles = () => browser.execute(() => [...document.querySelectorAll('.gallery-tile')]
    .map(tile => [tile.dataset.imageId, tile.querySelector('small')?.textContent ?? '']));
  await hub.wait(async () => (await dom.state(entry))?.text === '18', 'Restored gallery count');
  if (!await dom.state('.work-url-bookmark')) {
    await hub.settings.openMenu('settings');
    await dom.click('[data-menu-item="desktop-notification-settings"]');
    await dom.click('[data-menu-item="work-completion-url"]');
    await dom.click('.application-menu-shield');
  }
  await layout(hub, 2);
  await dom.click(earlier);
  await hub.wait(() => browser.execute(selector => {
    const output = document.querySelector(selector);
    return output?.textContent.includes('agent answer earlier') &&
      output.querySelectorAll('.output-message .output-image:not(.agent-local-image)').length === 16;
  }, reader), 'Earlier inline placements', 90000).catch(async error => {
    console.log(await browser.execute(selector => ({
      page: document.querySelector('.work-pages [aria-current]')?.textContent,
      inline: document.querySelectorAll(selector + ' .output-message .output-image').length,
      text: document.querySelector(selector)?.textContent.slice(0, 120),
      notices: document.querySelector('.runner-status-stack')?.textContent,
    }), reader));
    throw error;
  });
  await layout(hub, 3);
  await hub.wait(() => browser.execute(selector => {
    const image = document.querySelector(selector + ' .output-message .output-image:not(.agent-local-image)');
    image?.scrollIntoView({ block: 'center' });
    return image?.querySelector('img')?.naturalWidth === 3;
  }, reader), 'Decoded earlier inline image');
  const position = () => browser.execute(selector => {
    const log = document.querySelector(selector);
    const anchor = log.querySelector('.output-message .output-image');
    const figures = [...log.querySelectorAll('figure.output-image')].filter(node =>
      node.compareDocumentPosition(anchor) & Node.DOCUMENT_POSITION_FOLLOWING);
    return { top: log.scrollTop, y: anchor.getBoundingClientRect().y,
      precedingHeight: figures.reduce((sum, node) => sum + node.getBoundingClientRect().height, 0) };
  }, reader);
  const beforeOpen = await position();
  const { top } = beforeOpen;
  const unchanged = async phase => {
    const current = await position();
    console.log(phase, beforeOpen, current);
    assert.ok(Number.isFinite(current.y) && Math.abs(current.y - beforeOpen.y) < 1, 'Log anchor ' + phase);
    const reflow = current.precedingHeight - beforeOpen.precedingHeight;
    assert.ok(Math.abs(current.top - top - reflow) < 1, 'Log scroll ' + phase);
  };
  assert.ok(top > 0);
  await browser.execute(selector => document.querySelector(selector).focus({ preventScroll: true }), entry);
  await hub.images.openGallery(latest[0]);
  const all = await tiles();
  assert.equal(new Set(all.map(([id]) => id)).size, 18);
  assert.deepEqual(all, [...latest.map(id => [id, '2P']), ...samples.map(id => [id, '3P'])]);
  await unchanged('Gallery open');
  await dom.click('.image-gallery summary');
  await dom.click('.image-gallery details button:last-child');
  assert.deepEqual(await tiles(), samples.map(id => [id, '']));
  await enlarge(hub);
  await dom.dialogGesture('.image-gallery', true);
  await hub.wait(async () => (await dom.state(entry)).focused, 'Gallery backdrop and focus return');
  await unchanged('Gallery closed');
  await layout(hub, 3);
  const files = samples.map((_, i) => 'sample-' + (i + 3) + '.png');
  const before = await Promise.all(files.map(original));
  await dom.rightClick(earlier);
  await dom.click('[data-context-item="delete"]');
  await hub.wait(async () => (await dom.state(entry))?.text === '2', 'Removed work membership');
  await dom.click('.work-pages button:nth-of-type(4)');
  await hub.wait(async () => (await dom.state(reader))?.text.includes('agent answer latest'), 'Remaining work');
  const stable = await dom.scroll(reader, { top: 80 });
  assert.ok(stable.top > 0);
  await hub.images.openGallery(latest[0]);
  assert.equal((await dom.state(reader)).scroll.top, stable.top);
  assert.deepEqual(await tiles(), latest.map(id => [id, '2P']));
  await dom.dialogGesture('.image-gallery', true);
  assert.equal((await dom.state(reader)).scroll.top, stable.top);
  assert.deepEqual(await Promise.all(files.map(original)), before);
  console.log('Gallery All 18, earlier 16, remaining 2, unchanged files', files.length, 'log scroll', top);
}
