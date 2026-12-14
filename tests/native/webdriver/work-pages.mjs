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
        await hub.wait(async () => (await inspect(browser)).current === '1' &&
          (await inspect(browser)).output?.includes('body 7'), 'No seventh work', 60000);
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
        await hub.wait(async () => (await inspect(browser)).output?.includes('scroll 199'), 'Missing projected tail');
        const position = () => mountedRunner(browser, 'projection-position');
        await browser.execute(() => {
          const output = document.querySelector('.work-page-output');
          const rows = output.querySelector('.xterm-rows');
          const slider = output.querySelector('.scrollbar.vertical .slider');
          const samples = window.pageSamples = { frames: 0, blanks: 0, shifts: 0, resets: 0, steps: [] };
          const sample = () => {
            if (!window.pageSamples) return;
            samples.frames++;
            if (!rows.isConnected || !rows.innerText.trim() || !rows.checkVisibility({ visibilityProperty: true })) samples.blanks++;
            const step = rows.innerText.match(/visible_progress step (\d+)/)?.[1];
            if (step && !samples.steps.includes(step)) samples.steps.push(step);
            if (samples.top && rows.firstElementChild.textContent !== samples.top) samples.shifts++;
            if (!slider?.offsetHeight || slider.getBoundingClientRect().top <= rows.getBoundingClientRect().top) samples.resets++;
            requestAnimationFrame(sample);
          };
          sample();
        });
        await signal('visible_progress');
        await hub.wait(async () => (await inspect(browser)).output?.includes('visible_progress step 11'), 'Missing visible progress');
        await browser.execute(() => document.querySelector('.work-page-output textarea')
          .dispatchEvent(new KeyboardEvent('keydown', { key: 'PageUp', bubbles: true, cancelable: true })));
        await hub.wait(async () => {
          const p = await position();
          return p && p.top > 0 && p.top < p.bottom && (await inspect(browser)).output?.includes(p.row);
        }, 'PageUp did not suspend follow');
        const before = await position();
        await browser.execute(() => {
          window.pageSamples.top = document.querySelector('.work-page-output .xterm-rows').firstElementChild.textContent;
        });
        await signal('progress');
        await hub.wait(async () => (await position())?.tail.includes(' progress step 11'), 'No progress update');
        await signal('more');
        await hub.wait(async () => (await position())?.tail.includes('continued seven'), 'No append');
        const after = await position();
        const samples = await browser.execute(() => {
          const result = window.pageSamples;
          delete window.pageSamples;
          return result;
        });
        assert.ok(samples.frames > 1 && samples.steps.length > 1, JSON.stringify(samples));
        assert.deepEqual([samples.blanks, samples.shifts, samples.resets], [0, 0, 0]);
        assert.deepEqual([after.top, after.row], [before.top, before.row]);
        await browser.execute(() => document.querySelector('.runner-log-latest').click());
        const status = await mountedRunner(browser, 'page-status');
        assert.deepEqual(status.records.map(row => row[2]), [true, true, true, false, true, false, false]);
        return { identity, evicted: true, status, samples, before, after };
      }
      const click = index => browser.execute(i => document.querySelectorAll('.work-pages button')[i].click(), index);
      assert.deepEqual((await inspect(browser)).disabled.slice(0, 2), [true, true]);
      await click(8);
      await hub.wait(async () => (await inspect(browser)).output?.includes('body 2'), 'Missing historical rows');
      const first = await inspect(browser);
      assert.equal(first.labels, '«‹67›»');
      assert.equal(first.current, '6');
      await click(4);
      await hub.wait(async () => (await inspect(browser)).current === '7', 'Single step');
      assert.deepEqual((await inspect(browser)).disabled.slice(-2), [true, true]);
      await click(0);
      await hub.wait(async () => (await inspect(browser)).current === '2', 'Five steps back');
      await click(6);
      await click(7);
      await hub.wait(async () => (await inspect(browser)).current === '6', 'Five steps');
      await browser.execute(() => document.querySelectorAll('.work-pages button')[2]
        .dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 300, clientY: 300 })));
      const status = await mountedRunner(browser, 'page-status');
      assert.deepEqual(status.records.map(r => r[2]), [true, true, true, true, true, true, false]);
      assert.deepEqual(status.records.map(r => r[0]), ['direct-run', 'pure-direct-run', 'issue-run', 'subagent-run',
        'task-run', 'task-run', 'task-run']);
      await hub.wait(() => browser.execute(() => !!document.querySelector('.hub-context-menu [role=menuitem]:enabled')), 'No delete');
      await browser.execute(() => document.querySelector('.hub-context-menu [role=menuitem]').click());
      await hub.wait(async () => (await inspect(browser)).current === '5', 'Delete sixth');
      await click(4);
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
          const rows = document.querySelector('.work-page-output .xterm-rows');
          const warning = document.querySelector('.work-pages [role=status]');
          return rows?.checkVisibility({ visibilityProperty: true }) && rows.innerText.includes('continued seven')
            && !warning;
        });
        await new HubActions(browser).wait(visible, 'Missing retained continuation');
        assert.equal((await inspect(browser)).current, '1');
        return { projected: await visible(), continuation: 'continued seven' };
      }
      const old = await inspect(browser);
      assert.equal(old.current, '3');
      assert.ok(old.output.includes('before interruption'));
      assert.ok(!old.output.includes('body 7'));
      await browser.execute(() => document.querySelectorAll('.work-pages button')[2].click());
      await new HubActions(browser).wait(async () => (await inspect(browser)).output?.includes('continued seven'), 'Missing continuation');
      const current = await inspect(browser);
      assert.equal(current.labels, '«‹12345›»');
      await signal('next-page');
      await new HubActions(browser).wait(async () => (await inspect(browser)).output?.includes('independent eight'),
        'Missing independent work after WebView replacement');
      const next = await inspect(browser);
      assert.equal(next.current, '1');
      assert.ok(!next.output.includes('continued seven'));
      return { old, current, next };
    },
  });
}
