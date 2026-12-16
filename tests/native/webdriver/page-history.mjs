import assert from 'node:assert/strict';
import { completedMarkdown } from '../../e2e/completed-markdown.mjs';
import { copyFile, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { HubActions } from './hub-actions.mjs';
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

export function historyCase(source) {
  let root;
  const signal = (name, mode = '') => writeFile(path.join(root, 'signals', name), mode, { flag: 'wx' });
  const modes = ['direct-run', 'pure-direct-run', 'subagent-run', 'task-run', 'issue-run'];
  const inspect = browser => mountedRunner(browser, 'history-status');
  const diagnostic = async browser => console.log(await inspect(browser),
    await readFile(path.join(root, 'signals/error'), 'utf8').catch(() => 'no fixture exception'));
  return defineNativeCase({
    id: 'runner-page-history', presentation: 'nonactivating', replaceView: true,
    async ready(browser, { profile }) {
      if (root) {
        await browser.waitUntil(() => browser.execute(() => document.readyState === 'complete'
          && document.querySelectorAll('.runner-row').length === 5), { timeout: 60000 });
        return;
      }
      root = path.join(profile, 'cold');
      await stageProducer(source, root, true, './task-recovery-bootstrap.py');
      await copyFile(new URL('./page_history_fixture.py', import.meta.url), path.join(root, 'src/runner/page_history_fixture.py'));
      await signal('answer.md', completedMarkdown(false));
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
          if (!results.length) {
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
