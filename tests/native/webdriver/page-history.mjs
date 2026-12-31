import assert from 'node:assert/strict';
import { completedMarkdown } from '../../e2e/completed-markdown.mjs';
import { copyFile, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PNG } from 'pngjs';
import { generatedFixture } from '../../e2e/generated-image-fixture.mjs';
import { defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { HubActions } from './hub-actions.mjs';
import { watchImageIpc } from './image-observations.mjs';
import { stageGallery, verifyGallery } from './history-gallery.mjs';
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

// Ignore frame width, the live copy button and asynchronous image load status.
// Keep the entire ordered text, including repeated rows and Reporter bodies.
function logical(text) {
  return text.replaceAll('\r', '').replace(/─+|⧉|Verifying image/g, '').replace(/\s+/g, ' ').trim();
}

function taskCommand(text) {
  // The live terminal can split tokens at physical row boundaries.
  const compact = text.replace(/\s/g, '');
  const start = compact.indexOf('segment000');
  const end = compact.indexOf('Commandfinished');
  const expected = Array.from({ length: 800 }, (_, i) => 'segment' + String(i).padStart(3, '0')).join('');
  const command = compact.slice(start, end);
  if (command !== expected) {
    const mismatch = [...expected].findIndex((c, i) => command[i] !== c);
    console.log('Task command mismatch', start, end, mismatch, command.slice(Math.max(0, mismatch - 24), mismatch + 48));
  }
  assert.equal(command, expected);
  assert.equal(compact.match(/segment\d{3}/g)?.length, 800);
  assert.match(compact.slice(end), /Commandfinished.*agentanswerlatest.*abcdef1234567890.*17s/);
  assert.ok(compact.slice(0, start).endsWith('Executionprogress'));
  return text.slice(0, text.indexOf('segment000')) + text.slice(text.indexOf('Command finished'));
}

function compareTranscript(mode, live, restored) {
  assert.deepEqual(restored.selected, live.selected);
  const comparable = text => logical(mode === 'task-run' ? taskCommand(text) : text);
  assert.equal(comparable(restored.text), comparable(live.text));
  assert.deepEqual(restored.rich, live.rich);
  assert.deepEqual(restored.placements, live.placements);
  for (const { text, card } of [live, restored]) {
    assert.equal(card, true);
    assert.doesNotMatch(text, /earlier/);
    if (mode === 'issue-run') {
      assert.match(text.replaceAll('\r', ''), /VALIDATION_FAILED\n  missing input\n\n?  retry detail\nVALIDATION_FAILED\n  conflicting revision/);
      assert.match(restored.text.replaceAll('\r', ''), /missing input\n\n  retry detail/);
      assert.equal(text.match(/VALIDATION_FAILED/g)?.length, 2);
      assert.equal(text.match(/agent execution/g)?.length, 2);
    }
    if (mode === 'task-run') assert.equal(text.match(/abcdef1234567890/g)?.length, 1);
  }
}

export function historyCase(source, withImages = false, onlyArt = false, onlyTask = false) {
  let root, expectedImageBytes;
  const signal = (name, mode = '') => writeFile(path.join(root, 'signals', name), mode, { flag: 'wx' });
  const modes = onlyTask ? ['task-run'] : withImages ? ['direct-run'] : onlyArt ? ['art-run'] : ['direct-run', 'pure-direct-run', 'subagent-run', 'task-run', 'issue-run',
    'design-run', 'language-run', 'art-run'];
  const inspect = browser => mountedRunner(browser, 'history-status');
  const diagnostic = async browser => console.log(await inspect(browser),
    await readFile(path.join(root, 'signals/error'), 'utf8').catch(() => 'no fixture exception'));
  return defineNativeCase({
    id: onlyTask ? 'runner-task-history' : withImages ? 'runner-image-history' : onlyArt ? 'runner-art-history' : 'runner-page-history',
    presentation: 'nonactivating', replaceView: true,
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
        await stageGallery(signal);
        const ordinary = path.join(profile, 'Ordinary restored photo #50%.png');
        await writeFile(ordinary, small);
        await signal('ordinary-image-path', ordinary);
      }
      for (const name of ['availability', 'continuity', 'mixed', 'cold']) await signal(name);
      await readyInstalledHub(browser, root);
    },
    async run(browser, view) {
      const hub = new HubActions(browser);
      await view.show();
      const tabs = [];
      for (const mode of modes) {
        await hub.addRunner();
        const startup = withImages ? 120000 : 90000;
        await hub.wait(async () => (await inspect(browser))?.state === 'ready', 'Startup', startup).catch(async error => {
          const state = await inspect(browser);
          const status = await browser.execute(() => ({
            launch: window.__wg3Observation?.launchFailure,
            notices: [...document.querySelectorAll('.runner-status-stack [role="status"], .runner-status-stack [role="alert"]')]
              .map(node => node.textContent),
          }));
          throw Error(`${error.message} (${mode}): ${JSON.stringify({ state: state?.state, ...status })}`);
        });
        const { identity } = await inspect(browser);
        const assigned = (await view.activity()).find(row => row.tab === identity.tab);
        await signal(assigned.runner, mode);
        try {
          await hub.wait(async () => {
            const { selected: selector } = await inspect(browser);
            const selectorMode = ['design-run', 'language-run'].includes(mode) ? 'subagent-run' : mode;
            return selector?.run_mode === selectorMode && (mode === 'art-run'
              ? selector.role_id === 'art_surveyor' && selector.invocation_id === selector.subagent_run_id
              : (selector.invocation_id ?? selector.direct_turn_id ?? 'latest') === 'latest');
          }, mode, 30000);
        } catch (error) { await diagnostic(browser); throw error; }
        let live;
        await hub.wait(async () => {
          live = await mountedRunner(browser, 'history-status', 'transcript');
          return live?.headers === 3 && live.text?.includes('agent answer latest')
            && (['design-run', 'language-run', 'art-run'].includes(mode) || live.text.includes('17s'));
        }, 'Live transcript ' + mode, 30000).catch(error => {
          console.log(live);
          throw error;
        });
        assert.equal(live.index, 0);
        assert.ok(live.selected);
        if (withImages) {
          await observeImage(hub, '.output-message .output-image:not(.agent-local-image)', 2048);
          await observeImage(hub, '.agent-local-image', 2);
          await observeImage(hub, 'figure.output-image', 2);
          live = await mountedRunner(browser, 'history-status', 'transcript');
        }
        assert.equal(live.cold, false);
        if (mode === 'task-run') taskCommand(live.text);
        await signal(assigned.runner + '.observed');
        console.log('Live', mode, live.selected);
        let completed;
        await hub.wait(async () => {
          completed = await inspect(browser);
          return completed?.cold && completed.headers === 3;
        }, 'Completed history ' + mode).catch(async error => {
          const { text, rich, ...status } = completed ?? {};
          console.log(status, text?.length);
          throw error;
        });
        assert.deepEqual(completed.selector, live.selected);
        if (mode === 'task-run') {
          assert.equal(completed.history, false);
          taskCommand(completed.text);
        }
        if (withImages) await hub.wait(() => browser.execute(() => {
          const checkpoint = JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1'));
          return checkpoint?.tabs.some(tab => tab.pageImages?.some(({ placements }) =>
            placements.some(row => row.inline) && placements.some(row => !row.inline)));
        }), 'Completed Direct Work did not record inline and figure placement', 30000);
        tabs.push({ ...live, selector: live.selected, mode });
      }
      await signal('relaunch');
      return tabs;
    },
    async afterRestart(browser, tabs) {
      const hub = new HubActions(browser);
      const results = [];
      for (const { identity, selector, mode } of tabs) {
        const advisory = ['design-run', 'language-run', 'art-run'].includes(mode);
        const count = ['direct-run', 'pure-direct-run', 'subagent-run'].includes(mode) ? 3 : 2;
        await hub.selectRunner(identity.tab);
        if (withImages) await watchImageIpc(browser);
        try {
          await hub.wait(async () => {
            const state = await inspect(browser);
            return state?.count === count && state.state === 'ready';
          }, 'Restored history', 120000);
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
          await hub.wait(async () => {
            const page = await inspect(browser);
            return page?.cold && page.headers === 3 && page.text?.includes('agent answer latest')
              && (advisory || page.text.includes('17s'));
          }, 'Cold page', 90000);
        } catch (error) { await diagnostic(browser); throw error; }
        if (!results.length) {
          await signal('visible_progress');
          await hub.wait(async () => await hub.terminal.find('visible_progress step 11') >= 0, 'Background output');
        }
        let result = await inspect(browser);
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
          result = await inspect(browser);
          result.images = { inlineMs: inline.ms, ordinaryMs: ordinary.ms, figureMs: figure.ms, warmMs: warm.ms, calls };
          console.log('Retained image observations', JSON.stringify(result.images));
        }
        console.log(result);
        assert.equal(result.identity.tab, identity.tab);
        assert.notEqual(result.identity.session, identity.session);
        assert.deepEqual(result.selector, selector);
        assert.equal(result.count, count);
        assert.equal(result.index, 1);
        assert.equal(result.current, '2');
        assert.equal(result.visible, false);
        assert.equal(result.attempts, 0);
        assert.equal(result.card, true);
        assert.ok(result.text.startsWith('  ' + selector.run_mode + ' latest'));
        assert.doesNotMatch(result.text, /earlier/);
        assert.match(result.text, /Execution progress/);
        if (advisory) assert.doesNotMatch(result.text, /original done/);
        else assert.match(result.text, /original done.*17s/);
        if (selector.run_mode === 'issue-run') {
          assert.match(result.text, /Work Group 1[\s\S]*agent execution[\s\S]*VALIDATION_FAILED[\s\S]*missing input[\s\S]*VALIDATION_FAILED[\s\S]*conflicting revision[\s\S]*Paused[\s\S]*Recovery complete[\s\S]*Resume[\s\S]*Work Group 2/);
          assert.match(result.text, /superseded[\s\S]*last Reporter/);
        }
        {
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
        if (!advisory && selector.run_mode !== 'subagent-run') assert.match(result.text, /additional input/);
        results.push(result);
      }
      const compare = () => tabs.forEach((live, i) => compareTranscript(live.mode, live, results[i]));
      if (withImages || onlyArt || onlyTask) {
        if (onlyTask) for (const phase of ['completed', 'restored']) {
          const receipts = (await readFile(path.join(root, 'signals', phase), 'ascii')).trim().split(/\r?\n/);
          console.log(phase, receipts);
          assert.equal(receipts.length, 3);
          assert.match(receipts[0], /^False \d+ True$/);
          assert.match(receipts[1], /^True \d+ True$/);
          assert.match(receipts[2], /^True \d+ False$/);
        }
        compare();
        if (withImages) await verifyGallery(hub, root);
        return results;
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
        assert.equal(active.count, result.count);
        assert.equal(active.attempts, 0);
        await hub.dom.click('.work-pages button:nth-of-type(4)');
        await hub.wait(async () => (await inspect(browser))?.text === result.text, 'Immutable history');
        const reopened = await inspect(browser);
        assert.equal(reopened.bold, result.bold);
        assert.equal(reopened.headers, result.headers);
        assert.equal(reopened.code, result.code);
      }
      compare();
      return results;
    },
    observe: inspect,
  });
}
