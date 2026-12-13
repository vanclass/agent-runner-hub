import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { HubActions } from './hub-actions.mjs';
import { stageProducer } from './issue-sidebar-lifecycle.mjs';
import { readyInstalledHub } from './runner-flow.mjs';
import { mountedRunner } from './mounted-runner.mjs';

export function pageCase(source, coverage = false) {
  let root, identity;
  const signal = name => writeFile(path.join(root, 'signals', name), '', { flag: 'wx' });
  const inspect = browser => browser.execute(() => {
    const buttons = [...document.querySelectorAll('.work-pages button')];
    return { labels: buttons.map(b => b.textContent).join(''), current: buttons.find(b => b.ariaCurrent)?.textContent,
      disabled: buttons.map(b => b.disabled), output: document.querySelector('.work-page-output .xterm-rows')?.innerText };
  });
  return defineNativeCase({
    id: coverage ? 'runner-live-coverage' : 'runner-work-pages', presentation: 'nonactivating', replaceView: true,
    async ready(browser, { profile }) {
      root = path.join(profile, 'pages');
      await stageProducer(source, root, true, './task-recovery-bootstrap.py');
      for (const name of ['availability', 'continuity', 'pages']) await signal(name);
      if (coverage) await signal('coverage');
      await readyInstalledHub(browser, root);
    },
    async run(browser, view) {
      const hub = new HubActions(browser);
      await hub.addRunner();
      await view.show();
      await hub.wait(async () => (await mountedRunner(browser, 'state'))?.connection === 'ready', 'Runner startup', 60000);
      identity = await mountedRunner(browser, 'identity');
      const assigned = (await view.activity()).find(row => row.tab === identity.tab);
      await signal(assigned.runner);
      try {
        await hub.wait(async () => (await inspect(browser)).current === '7', 'No seventh page', 60000);
      } catch (e) {
        console.log('Fixture', await readFile(path.join(root, 'signals/error'), 'utf8').catch(() => 'no error'),
          await inspect(browser), await mountedRunner(browser, 'page-status'));
        throw e;
      }
      if (coverage) {
        await hub.wait(async () => (await inspect(browser)).output?.includes('body 7'), 'Missing live page');
        assert.ok(await mountedRunner(browser, 'short-scrollback') < 190);
        await signal('evict');
        await hub.wait(() => mountedRunner(browser, 'start-evicted'), 'Starting marker retained');
        await hub.wait(() => browser.execute(() => !!document.querySelector('.work-pages [role=status]')), 'No warning');
        await signal('more');
        const status = await mountedRunner(browser, 'page-status');
        assert.deepEqual(status.records.map(row => row[2]), [true, true, true, false, true, false, false]);
        return { identity, evicted: true, status };
      }
      const click = index => browser.execute(i => document.querySelectorAll('.work-pages button')[i].click(), index);
      assert.deepEqual((await inspect(browser)).disabled.slice(-2), [true, true]);
      await click(0);
      await hub.wait(async () => (await inspect(browser)).output?.includes('body 2'), 'Missing historical rows');
      const first = await inspect(browser);
      assert.equal(first.labels, '«‹12345›»');
      assert.equal(first.current, '2');
      await click(1);
      await hub.wait(async () => (await inspect(browser)).current === '1', 'Single step');
      assert.deepEqual((await inspect(browser)).disabled.slice(0, 2), [true, true]);
      await click(8);
      await hub.wait(async () => (await inspect(browser)).current === '6', 'Five steps');
      await browser.execute(() => document.querySelectorAll('.work-pages button')[2]
        .dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 300, clientY: 300 })));
      const status = await mountedRunner(browser, 'page-status');
      assert.deepEqual(status.records.map(r => r[2]), [true, true, true, true, true, true, false]);
      assert.deepEqual(status.records.map(r => r[0]), ['direct-run', 'pure-direct-run', 'issue-run', 'subagent-run',
        'task-run', 'task-run', 'task-run']);
      await hub.wait(() => browser.execute(() => !!document.querySelector('.hub-context-menu [role=menuitem]:enabled')), 'No delete');
      await browser.execute(() => document.querySelector('.hub-context-menu [role=menuitem]').click());
      await hub.wait(async () => (await inspect(browser)).labels === '«‹6›»', 'Delete sixth');
      await click(1);
      await hub.wait(async () => (await inspect(browser)).output?.includes('body 5'), 'Select fifth');
      await signal('more');
      const epoch = (await view.tray()).epoch;
      await view.tray('recover');
      await view.restored(epoch);
      await browser.switchToWindow('main');
      await hub.wait(async () => (await inspect(browser)).output?.includes('body 5'), 'Restore fifth');
      assert.deepEqual(await mountedRunner(browser, 'identity'), identity);
      return { identity, first, status };
    },
    async observe(browser) {
      if (coverage) {
        const visible = () => browser.execute(() => {
          const rows = document.querySelector('.terminal-host > .xterm .xterm-rows');
          const warning = document.querySelector('.work-pages [role=status]');
          return rows?.checkVisibility({ visibilityProperty: true }) && rows.innerText.includes('continued seven')
            && !document.querySelector('.work-page-output') && warning?.title;
        });
        await new HubActions(browser).wait(visible, 'Missing live continuation or warning');
        assert.equal((await inspect(browser)).current, '7');
        return { warning: await visible(), continuation: 'continued seven' };
      }
      const old = await inspect(browser);
      assert.equal(old.current, '5');
      assert.ok(old.output.includes('before interruption'));
      assert.ok(!old.output.includes('body 7'));
      await browser.execute(() => document.querySelectorAll('.work-pages button')[7].click());
      await new HubActions(browser).wait(async () => (await inspect(browser)).output?.includes('continued seven'), 'Missing continuation');
      const current = await inspect(browser);
      assert.equal(current.labels, '«‹6›»');
      await signal('next-page');
      await new HubActions(browser).wait(async () => (await inspect(browser)).output?.includes('independent eight'),
        'Missing independent work after WebView replacement');
      const next = await inspect(browser);
      assert.equal(next.current, '7');
      assert.ok(!next.output.includes('continued seven'));
      return { old, current, next };
    },
  });
}
