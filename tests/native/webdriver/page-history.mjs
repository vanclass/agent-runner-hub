import assert from 'node:assert/strict';
import { completedMarkdown } from '../../e2e/completed-markdown.mjs';
import { copyFile, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PNG } from 'pngjs';
import { generatedFixture } from '../../e2e/generated-image-fixture.mjs';
import { defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { HubActions } from './hub-actions.mjs';
import { watchImageIpc } from './image-observations.mjs';
import { stageProducer } from './issue-sidebar-lifecycle.mjs';
import { readyInstalledHub, visibleConnection } from './runner-flow.mjs';
import { applyAccount } from './terminal-presentation.mjs';
import { mountedRunner } from './mounted-runner.mjs';

async function displayed(hub, text) {
  await hub.wait(async () => {
    const buffer = await hub.terminal.buffer();
    const line = buffer.full.split('\n').findIndex(row => row.includes(text));
    if (line < 0) return false;
    if (!buffer.visible.includes(text)) await hub.terminal.scroll(line - buffer.viewportY);
    const rows = await mountedRunner(hub.browser, 'displayed-rows', {
      ...buffer.identity, generation: buffer.generation,
    });
    return rows?.some(row => row.text.includes(text));
  }, 'Runner output missing from displayed rows');
}

async function observeImage(hub, selector, width) {
  const start = performance.now();
  let source;
  await hub.wait(async () => source = await hub.browser.execute((selector, width) => {
    const node = [...document.querySelectorAll('.mixed-output[aria-hidden="false"] ' + selector)].find(candidate =>
      !candidate.matches('figure') || candidate.querySelector('figcaption')?.textContent.startsWith(width + ' × '));
    if (!node) return false;
    node.scrollIntoView({ block: 'center' });
    const img = node.querySelector('img');
    return img?.naturalWidth === width && img.checkVisibility({ contentVisibilityAuto: true }) ? img.src : undefined;
  }, selector, width), 'Missing decoded retained image ' + selector, 30000).catch(async error => {
    const state = await hub.browser.execute(() => ({ reads: window.imageIpc.calls,
      placements: [...document.querySelectorAll('.mixed-output[aria-hidden="false"] .output-image')].map(node =>
        [node.tagName, node.querySelector('img')?.naturalWidth, node.querySelector('[role="status"]')?.textContent]) }));
    throw Error(`${error.message} ${JSON.stringify(state)}`);
  });
  return { ms: performance.now() - start, source };
}

export function historyCase(source, withImages = false) {
  let root, expectedImageBytes;
  const signal = (name, mode = '') => writeFile(path.join(root, 'signals', name), mode, { flag: 'wx' });
  const modes = withImages ? ['direct-run'] : ['direct-run', 'pure-direct-run', 'subagent-run', 'task-run', 'issue-run'];
  const inspect = browser => mountedRunner(browser, 'history-status');
  const diagnostic = async browser => console.log(await inspect(browser),
    await readFile(path.join(root, 'signals/error'), 'utf8').catch(() => 'no fixture exception'));
  return defineNativeCase({
    id: withImages ? 'runner-image-history' : 'runner-page-history', presentation: 'nonactivating', replaceView: true,
    async ready(browser, { profile }) {
      if (root) {
        await browser.waitUntil(() => browser.execute(count => document.readyState === 'complete'
          && document.querySelectorAll('.runner-row').length === count, modes.length), { timeout: 60000 });
        return;
      }
      root = path.join(profile, 'cold');
      await stageProducer(source, root, true, './task-recovery-bootstrap.py');
      await copyFile(new URL('./page_history_fixture.py', import.meta.url), path.join(root, 'src/runner/page_history_fixture.py'));
      await signal('answer.md', completedMarkdown(false));
      if (withImages) {
        const png = new PNG({ width: 2048, height: 1280 });
        png.data.fill(187);
        const bytes = PNG.sync.write(png, { colorType: 2, deflateLevel: 0 });
        expectedImageBytes = bytes.length;
        await signal('registered.png', bytes);
        const small = Buffer.from(generatedFixture().generatedPng);
        await signal('figure.png', small);
        const ordinary = path.join(profile, 'Ordinary restored photo #50%.png');
        await writeFile(ordinary, small);
        await signal('ordinary-image-path', ordinary);
      }
      for (const name of ['availability', 'continuity', 'cold']) await signal(name);
      await readyInstalledHub(browser, root);
    },
    async run(browser, view) {
      const hub = new HubActions(browser);
      await view.show();
      const tabs = [];
      for (const mode of modes) {
        await hub.addRunner();
        await hub.wait(async () => (await inspect(browser))?.state === 'ready', 'Startup', 60000);
        const { identity } = await inspect(browser);
        const assigned = (await view.activity()).find(row => row.tab === identity.tab);
        await signal(assigned.runner, mode);
        try {
          await hub.wait(async () => {
            const { selector } = await inspect(browser);
            return selector?.run_mode === mode && (selector.invocation_id ?? selector.direct_turn_id ?? 'latest') === 'latest';
          }, mode, 30000);
        } catch (error) { await diagnostic(browser); throw error; }
        if (withImages) await hub.wait(() => browser.execute(() => {
          const checkpoint = JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1'));
          return checkpoint?.tabs.some(tab => tab.pageImages?.some(({ placements }) =>
            placements.some(row => row.inline) && placements.some(row => !row.inline)));
        }), 'Completed Direct Work did not record inline and figure placement', 30000);
        tabs.push(await inspect(browser));
      }
      await signal('relaunch');
      return tabs;
    },
    async afterRestart(browser, tabs) {
      const hub = new HubActions(browser);
      const results = [];
      for (const { identity, selector } of tabs) {
        await hub.selectRunner(identity.tab);
        if (withImages) await watchImageIpc(browser);
        try {
          await hub.wait(async () => (await inspect(browser))?.count === 2, 'Restored history', 90000);
          const live = await inspect(browser);
          assert.equal(live.index, 0);
          assert.equal(live.current, '1');
          assert.equal(live.visible, true);
          assert.ok(!live.text);
          if (!results.length) {
            await signal('progress');
            await displayed(hub, 'progress step 11');
          }
          await hub.dom.click('.work-pages button:nth-of-type(4)');
          await hub.wait(async () => (await inspect(browser))?.text?.includes('17s'), 'Cold page', 90000);
        } catch (error) { await diagnostic(browser); throw error; }
        if (!results.length) {
          await signal('visible_progress');
          await hub.wait(async () => await hub.terminal.find('visible_progress step 11') >= 0, 'Background output');
        }
        const result = await inspect(browser);
        if (withImages) {
          const inlineSelector = '.output-message .output-image:not(.agent-local-image)';
          const inline = await observeImage(hub, inlineSelector, 2048);
          const ordinary = await observeImage(hub, '.agent-local-image', 2);
          const figure = await observeImage(hub, 'figure.output-image', 2);
          const beforeWarm = await browser.execute(() => window.imageIpc.calls.length);
          const warm = await observeImage(hub, inlineSelector, 2048);
          const calls = await browser.execute(() => {
            window.imageIpc.restore();
            return window.imageIpc.calls;
          });
          const generated = calls.filter(call => call.command === 'runner_image_read');
          assert.equal(new Set(generated.map(call => call.imageId)).size, 2, JSON.stringify(calls));
          assert.ok(generated.every(call => call.execution === 'latest' && call.binary));
          assert.ok(generated.some(call => call.bytes === expectedImageBytes));
          assert.ok(calls.some(call => call.command === 'agent_reference_image' && call.binary && call.bytes > 8));
          assert.equal(warm.source, inline.source);
          assert.ok(calls.slice(beforeWarm).every(call => call.command !== 'runner_image_read'), JSON.stringify(calls));
          result.images = { inlineMs: inline.ms, ordinaryMs: ordinary.ms, figureMs: figure.ms, warmMs: warm.ms, calls };
          console.log('Retained image observations', JSON.stringify(result.images));
        }
        console.log(result);
        assert.equal(result.identity.tab, identity.tab);
        assert.notEqual(result.identity.session, identity.session);
        assert.deepEqual(result.selector, selector);
        assert.equal(result.count, 2);
        assert.equal(result.index, 1);
        assert.equal(result.current, '2');
        assert.equal(result.visible, false);
        assert.equal(result.attempts, 0);
        assert.equal(result.card, true);
        assert.ok(result.text.startsWith('  ' + selector.run_mode + ' latest'));
        assert.doesNotMatch(result.text, /earlier|superseded|unrelated progress/);
        assert.match(result.text, /original done.*17s/);
        if (selector.run_mode === 'issue-run') {
          assert.match(result.text, /last Reporter/);
          assert.doesNotMatch(result.text, /agent answer/);
        } else {
          assert.equal(result.cold, true);
          assert.match(result.text, /agent answer latest/);
          assert.equal(result.bold, 2);
          assert.equal(result.headers, 3);
          assert.equal(result.code, 'sample.txt');
          assert.doesNotMatch(result.text, /\*\*WG4|\|---/);
          if (!results.length && !withImages) {
            const rect = await browser.getWindowRect();
            await browser.setWindowRect(rect.x, rect.y, rect.width + 80, rect.height + 40);
            assert.equal((await inspect(browser)).headers, 3);
            await browser.maximizeWindow();
            assert.equal((await inspect(browser)).bold, 2);
            await browser.setWindowRect(rect.x, rect.y, rect.width, rect.height);
            assert.equal((await inspect(browser)).text, result.text);
          }
        }
        if (selector.run_mode === 'task-run') assert.match(result.text, /abcdef1234567890/);
        if (selector.run_mode !== 'subagent-run') assert.match(result.text, /additional input/);
        results.push(result);
      }
      if (withImages) return results;
      const result = results[0];
      await hub.selectRunner(result.identity.tab);
      await hub.wait(async () => (await inspect(browser))?.text === result.text, 'History after tab switch');
      const reader = '.mixed-output[aria-hidden="false"]';
      await hub.dom.key(reader, 'f', { ctrlKey: true });
      const query = '.runner-log-search input';
      await hub.wait(() => hub.dom.state(query), 'History search');
      await hub.dom.changeValue(query, 'WG4');
      await hub.wait(() => browser.execute(() => CSS.highlights.get('log-current')?.size === 1), 'History match');
      await hub.dom.key(query, 'Escape');
      await hub.dom.key(reader, 'a', { ctrlKey: true });
      assert.ok(await browser.execute(() => window.getSelection().toString().includes('WG4')));
      await hub.dom.key(reader, 'Escape');
      const destination = { agent_id: 'codex', profile_name: 'bailesx2' };
      for (const [command, output] of [['/status', result.identity.session], ['/help', '/troubleshoot'],
        [null, destination.profile_name]]) {
        assert.equal((await inspect(browser)).text, result.text);
        if (command) {
          await hub.draft('runner', command);
          await hub.submit('runner');
        } else {
          const connection = await visibleConnection(browser, root);
          assert.equal(connection.tab, result.identity.tab);
          let config;
          await hub.wait(async () => {
            const active = await hub.observations.active();
            if (active?.identity.session !== connection.session || !active.fresh || active.controlBusy) return false;
            config = await mountedRunner(browser, 'quick-state', connection.session);
            return config?.model_catalog_status === 'available' && !!config.current?.model;
          }, 'Restored Runner account and model catalog readiness');
          assert.deepEqual(config.current.account, { agent_id: 'codex', profile_name: 'bailesx' });
          assert.ok(config.options.accounts.some(account => account.agent_id === destination.agent_id
            && account.profile_name === destination.profile_name), 'Alternate fixture account missing');
          await applyAccount(hub, connection, config.current, destination);
          await hub.wait(() => browser.execute(name =>
            document.querySelector('.runner-quick-settings .quick-grid > button[name="account"]')?.textContent === name,
            destination.profile_name), 'Account change');
        }
        await displayed(hub, output);
        const active = await inspect(browser);
        assert.equal(active.current, '1');
        assert.equal(active.count, 2);
        assert.equal(active.attempts, 0);
        await hub.dom.click('.work-pages button:nth-of-type(4)');
        await hub.wait(async () => (await inspect(browser))?.text === result.text, 'Immutable history');
        const reopened = await inspect(browser);
        assert.equal(reopened.bold, result.bold);
        assert.equal(reopened.headers, result.headers);
        assert.equal(reopened.code, result.code);
      }
      return results;
    },
    observe: inspect,
  });
}
