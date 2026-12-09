import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { HubActions } from './hub-actions.mjs';
import { readyInstalledHub } from './runner-flow.mjs';

const formats = JSON.parse(readFileSync(new URL('../../../src-tauri/src/preview_formats.json', import.meta.url), 'utf8'));

async function observePanelHeights(browser, { settings, dom }) {
  const observations = [];
  for (const { group, entry, taller } of [
    { group: 'work', entry: 'notification-sounds', taller: 'flyout' },
    { group: 'work', entry: 'desktop-notification-settings', taller: 'flyout' },
    { group: 'view', entry: 'terminal-theme', taller: null },
    { group: 'settings', entry: 'language', taller: 'parent' },
  ]) {
    await settings.openMenu(group);
    // Mouse-click detail opens the adjacent flyout in the nonactivating WebView.
    await dom.dispatch(`#application-menu-panel [data-menu-item="${entry}"]`,
      'click', { detail: 1, button: 0 }, 'MouseEvent');
    const panels = await browser.execute(() => {
      function measure(id) {
        const panel = document.getElementById(id);
        if (!panel) return null;
        const { top, height, width, bottom, left, right } = panel.getBoundingClientRect();
        const { display, visibility, opacity, maxHeight, overflowY } = getComputedStyle(panel);
        const visible = width > 0 && height > 0 && display !== 'none' && visibility === 'visible' &&
          Number(opacity) > 0 && bottom > 0 && top < innerHeight && right > 0 && left < innerWidth;
        return { visible, top, height, left, right, maxHeight, overflowY };
      }
      return { parent: measure('application-menu-panel'), flyout: measure('application-menu-flyout'),
        backRows: document.querySelectorAll('.application-menu [data-menu-item="back"]').length,
        viewport: { width: innerWidth, height: innerHeight } };
    });
    await dom.click('.application-menu-shield');
    observations.push({ group, entry, taller, ...panels });
  }
  return observations;
}

async function observeWorkHistory(hub) {
  const { browser, settings, dom } = hub;
  await settings.openMenu('work');
  const entries = await browser.execute(() =>
    [...document.querySelectorAll('#application-menu-panel [data-menu-item]')]
      .map(item => [item.dataset.menuItem, item.getAttribute('aria-label')]));
  assert.deepEqual(entries, [['desktop-notification-settings', '알림 팝업'], ['notification-sounds', '알림음'],
    ['workloads', '작업 이력']]);
  if (process.platform !== 'win32') {
    await dom.click('.application-menu-shield');
    return { entries };
  }

  const label = 'workload-management';
  const visible = () => browser.execute(label =>
    window.__TAURI_INTERNALS__.invoke('plugin:window|is_visible', { label }), label);
  assert.ok(!(await browser.getWindowHandles()).includes(label), 'Workload Management already exists');
  await dom.click('#application-menu-panel [data-menu-item="workloads"]');
  await hub.wait(async () => (await browser.getWindowHandles()).includes(label), 'Workload Management did not open');
  await browser.switchToWindow(label);
  try {
    const control = '.workload-filters select[aria-label="검색 범위"]';
    await hub.wait(async () => {
      const state = await dom.state(control);
      return state && !state.disabled && state.rect.width > 0 && state.rect.height > 0;
    }, 'Workload Management Discovery control did not become ready');
    assert.equal((await dom.state(control)).value, 'history');
    assert.equal(await visible(), true, 'Workload Management is hidden');
  } finally {
    await browser.closeWindow();
    await browser.switchToWindow('main');
  }
  await hub.wait(async () => !(await browser.getWindowHandles()).includes(label) || !await visible(),
    'Workload Management remained visible after close');
  assert.ok(await dom.state('[data-menu-trigger="work"]'), 'Main Hub menu unavailable after closing Workload Management');
  return { entries, label, discovery: 'history', visible: true, closed: true };
}

export const menuPresentation = runnerRoot => defineNativeCase({
  id: 'menu-presentation', presentation: 'nonactivating',
  ready: browser => readyInstalledHub(browser, runnerRoot),
  async run(browser) {
    const { settings } = new HubActions(browser);
    await settings.setTheme('black');
    await settings.edit('language', 'ko');
    return { theme: 'black', language: 'ko', interaction: 'scripted DOM clicks in the owned WebView' };
  },
  async observe(browser) {
    const hub = new HubActions(browser);
    const { settings, dom } = hub;
    await settings.openMenu('runner');
    const menu = await browser.execute(() => {
      const installation = document.querySelector('[data-menu-item="installation"]');
      const bounds = document.querySelector('.application-menu-panel').getBoundingClientRect();
      return {
        labels: [...document.querySelectorAll('[data-menu-trigger]')].filter(button => button.offsetWidth)
          .map(button => button.textContent.trim()),
        installation: installation.title,
        shownPath: installation.querySelector('.menu-value').textContent,
        active: document.activeElement === installation,
        fits: bounds.left >= 0 && bounds.right <= innerWidth && bounds.top >= 0 && bounds.bottom <= innerHeight,
        itemHeight: installation.getBoundingClientRect().height,
      };
    });
    assert.deepEqual(menu.labels, ['러너', '프로젝트', '작업', '도구', '보기', '설정', '도움말']);
    assert.equal(menu.installation, (await hub.installationState()).saved);
    assert.ok(menu.shownPath && menu.active && menu.fits, JSON.stringify(menu));
    assert.ok(menu.itemHeight >= 32 && menu.itemHeight <= 36);
    await dom.click('.application-menu-shield');
    const placements = [];
    await dom.dispatch('[data-menu-trigger="view"]', 'click', { detail: 1, button: 0 }, 'MouseEvent');
    for (const group of ['view', 'settings']) {
      if (group === 'settings') {
        await dom.dispatch('[data-menu-trigger="settings"]', 'pointermove', { pointerType: 'mouse' }, 'PointerEvent');
      }
      const placement = await browser.execute(group => {
        const trigger = document.querySelector(`[data-menu-trigger="${group}"]`);
        const parent = document.getElementById('application-menu-panel').getBoundingClientRect();
        return { group, expanded: trigger.getAttribute('aria-expanded'), triggerLeft: trigger.getBoundingClientRect().left,
          parentLeft: parent.left, parentRight: parent.right, viewportWidth: document.documentElement.clientWidth };
      }, group);
      assert.equal(placement.expanded, 'true');
      assert.ok(placement.parentRight + placement.triggerLeft - placement.parentLeft <= placement.viewportWidth + 1,
        'The native alignment sample must have room to the right of the trigger. ' + JSON.stringify(placement));
      assert.ok(Math.abs(placement.parentLeft - placement.triggerLeft) <= 1, JSON.stringify(placement));
      placements.push(placement);
    }
    await dom.click('.application-menu-shield');
    const panelHeights = await observePanelHeights(browser, hub);
    const detail = JSON.stringify(panelHeights);
    for (const { parent, flyout, taller, viewport, backRows } of panelHeights) {
      assert.equal(backRows, 0, detail);
      assert.ok(parent?.visible && flyout?.visible, 'Both panels must be visible. ' + detail);
      assert.ok(Math.abs(parent.top - flyout.top) <= 1, 'Panel top edges must align. ' + detail);
      assert.ok(Math.abs(parent.right - flyout.left) <= 1, 'Flyout must adjoin the parent panel. ' + detail);
      assert.ok(parent.left >= -1 && flyout.right <= viewport.width + 1, 'Both panels must fit. ' + detail);
      if (taller) assert.ok(taller === 'flyout' ? flyout.height > parent.height : parent.height > flyout.height,
        'The expected panel must be taller. ' + detail);
      else assert.equal(flyout.height, parent.height, detail);
      for (const panel of [parent, flyout]) {
        const limit = Number.parseFloat(panel.maxHeight);
        assert.ok(panel.maxHeight.endsWith('px') && Number.isFinite(limit) &&
          limit > 0 && limit < viewport.height && panel.height <= limit + 1,
          'Each panel must retain a finite viewport height limit. ' + detail);
        assert.equal(panel.overflowY, 'auto', detail);
      }
    }
    const workHistory = await observeWorkHistory(hub);
    await settings.openMenu('help');
    await dom.click('[data-menu-item="preview"]');
    const guide = await browser.execute(() => {
      const dialog = document.querySelector('.preview-help[open]');
      const bounds = dialog.getBoundingClientRect();
      return { visible: document.visibilityState, theme: document.querySelector('.hub').dataset.theme,
        title: dialog.querySelector('h1').textContent, width: bounds.width,
        fits: bounds.left >= 0 && bounds.right <= innerWidth && bounds.top >= 0 && bounds.bottom <= innerHeight,
        tags: [...dialog.querySelectorAll('.preview-format-tags')].map(list => [...list.children].map(tag => tag.textContent)) };
    });
    assert.equal(guide.visible, 'visible');
    assert.equal(guide.theme, 'black');
    assert.equal(guide.title, '파일 미리 보기 안내');
    assert.ok(guide.fits && guide.width >= 460 && guide.width <= 520);
    assert.deepEqual(guide.tags, ['image', 'text', 'pdf', 'archive'].map(category => formats.filter(format => format.category === category)
      .flatMap(({ extensions, filenames }) => [...(extensions ?? []).map(ext => '.' + ext), ...(filenames ?? [])])));
    return { menu, placements, panelHeights, workHistory, guide };
  }
});
