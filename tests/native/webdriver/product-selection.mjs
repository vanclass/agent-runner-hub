import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { settlementMs } from '../../../tools/native-probe/limits.mjs';
import { HubActions } from './hub-actions.mjs';
import { disposableInstallation } from './project-management.mjs';
import { readyInstalledHub, visibleConnection, stopWatching } from './runner-flow.mjs';

export function productSelection(installed) {
  let root;
  return defineNativeCase({
    id: 'product-selection', presentation: 'background', configuredRunnerProfile: true,
    async ready(browser, { profile }) {
      const installation = await disposableInstallation(installed, path.dirname(profile), { configureProject: false });
      root = installation.root;
      const script = fileURLToPath(new URL('./product-selection.py', import.meta.url));
      await promisify(execFile)(installation.python, ['-B', '-I', script, root, installed],
        { cwd: root, windowsHide: true, timeout: settlementMs });
      await readyInstalledHub(browser, root);
    },
    async run(browser) {
      const hub = new HubActions(browser);
      const { dom, tabs, observations } = hub;
      const wait = (fn, name) => hub.wait(fn, name, settlementMs);
      const click = async selector => {
        await hub.wait(() => dom.state(selector), selector);
        await dom.click(selector);
      };
      const field = '.quick-grid [name=design][aria-disabled=false]';
      const option = value => '.quick-option[value="' + value + '"]';
      async function launch(mode, project) {
        await hub.settings.openMenu('project');
        await click('[data-menu-item="project-management"]');
        await wait(async () => (await browser.getWindowHandles()).includes('project-management'), 'Management');
        await browser.switchToWindow('project-management');
        try {
          await wait(() => browser.execute(key => {
            const item = [...document.querySelectorAll('.management-projects li[data-project-key] button:enabled')]
              .find(button => button.textContent.trim() === key);
            item?.click();
            return !!item;
          }, project), project);
          await wait(() => browser.execute(key => {
            const item = document.querySelector('.management-projects button[aria-current=true]:enabled');
            if (item?.textContent.trim() !== key) return false;
            item.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
            return true;
          }, project), 'Product menu');
          await click('.hub-context-menu [data-context-item="' + mode + '-run"]:enabled');
          await wait(async () => (await dom.state('.product-run-feedback'))?.text.includes('Runner '), mode);
        } finally { await browser.switchToWindow('main'); }
        const tab = await visibleConnection(browser, root);
        const read = async () => (await observations.snapshot(tab)).observation?.[mode + '_run'];
        const bound = await hub.wait(async () => (await read())?.target, mode + ' binding').catch(async error => {
          const state = await observations.snapshot(tab);
          const view = state.observation;
          console.log('BINDING FAILURE', mode, view?.run_mode, view?.target, view?.selection.agent_id,
            state.results.map(r => [r.command, r.state, r.code]),
            state.features.results.map(r => [r.operation, r.state, r.code]),
            await browser.execute(() => document.querySelector('.runner-quick-settings')?.innerText));
          throw error;
        });
        assert.equal(bound.product, project);
        assert.ok(bound.product_id);
        console.log('BOUND', mode, project);
        return { tab, read };
      }
      const restored = [];
      const identity = view => [view.target.project, view.target.product, view.target.product_id,
        view.domain, view.concept_id, view.concepts, view.operation];
      async function restart(tab, mode, source) {
        await hub.wait(async () => {
          await tabs.openMenu(tab.tab);
          if (await dom.state('.hub-context-menu [data-context-item=ready]')) return true;
          await dom.key('.hub-context-menu', 'Escape');
          return false;
        }, 'Restart available');
        await click('.hub-context-menu [data-context-item=ready]');
        await wait(() => observations.exited(tab.session), 'retirement');
        await wait(async () => !(await tabs.restartStatus()).pending, 'restart');
        const next = await visibleConnection(browser, root);
        assert.notEqual(next.session, tab.session);
        const view = await verify(next, mode, source);
        console.log('REPLACED', mode, view.domain, view.concepts, view.operation, await tabs.restartStatus());
        for (const key of ['project', 'product', 'product_id']) assert.equal(view.target[key], source.target[key]);
        assert.equal(view.domain, source.domain);
        assert.deepEqual(view.concepts, source.concepts);
        assert.equal(view.operation, source.operation);
        restored.push({ next, mode, source });
      }
      async function verify(next, mode, source) {
        const view = await hub.wait(async () => {
          const current = (await observations.snapshot(next)).observation?.[mode + '_run'];
          return current?.target && current.domain === source.domain && current.operation === source.operation && current;
        }, mode + ' replacement').catch(async error => {
          const state = await observations.snapshot(next);
          console.log('UNRESOLVED', state.observation.run_mode, state.observation.target, state.results.map(
            item => [item.command, item.ownerStatus, item.code]), await tabs.restartStatus(),
            await browser.execute(() => [...document.querySelectorAll('.runner-output-diagnostic, .hub-operation-panel')]
              .map(item => item.textContent)));
          throw error;
        });
        assert.deepEqual(identity(view), identity(source));
        const trigger = mode === 'language' ? 'product' : 'design';
        await hub.wait(async () => (await dom.state('.quick-grid [name=' + trigger + ']'))?.text.includes(source.domain || '\u2014'),
          mode + ' visible selection');
        await hub.wait(async () => (await dom.state('.runner-row.active .nav-row'))?.title?.includes(source.target.product)
          || await browser.execute(key => document.querySelector('.runner-row.active .nav-row')?.title.includes(key),
            source.target.product), 'Product tooltip');
        return view;
      }
      async function registered() {
        const design = await launch('design', 'Game');
        const row = option('web-app-ui minigame');
        await click(field);
        for (const action of ['Back', 'Escape', 'Cancel']) {
          await click(row);
          const panel = '.quick-operation';
          await wait(() => dom.state(panel + ' [role=alert]'), 'Operation prompt');
          if (action === 'Escape') await dom.key(panel, 'Escape');
          else assert.ok(await browser.execute(label => {
            const button = [...document.querySelectorAll('.quick-operation button')]
              .find(item => item.textContent.trim() === label);
            button?.click();
            return !!button;
          }, action));
          await wait(async () => !await dom.state(panel), action);
          assert.ok(!(await design.read()).domain);
          console.log('CANCELLED', action);
          if (action === 'Escape') await click(field);
        }
        const empty = await design.read();
        if (!await dom.state('.quick-popover')) await click(field);
        await click('.quick-add-concept summary');
        await dom.changeValue('.quick-add-concept input', 'shop');
        await dom.changeValue('.quick-add-concept select', 'main');
        await click('.quick-add-concept button:enabled');
        const inherited = await wait(async () => (await design.read()).concept_id === 'shop'
          && await design.read(), 'Inherited selection');
        assert.equal(inherited.inheritance_source, 'main');
        assert.equal(inherited.operation, 'new');
        await restart(design.tab, 'design', empty);
        await click(field);
        await wait(async () => (await dom.state('.quick-popover'))?.text.includes('shop'), 'Previous selection');
        const previous = (await dom.state('.quick-popover')).text;
        assert.match(previous, /Previous selection/);
        assert.match(previous, /shop.*New.*main/);
        await dom.key('.quick-popover', 'Escape');
        console.log('INHERITED', inherited.concept_id, inherited.inheritance_source);
      }
      async function inspect() {
        const art = await launch('art', 'Game');
        const started = Date.now();
        await click(field);
        for (const name of ['minigame', 'main']) {
          await wait(() => browser.execute(key => {
            const label = [...document.querySelectorAll('.quick-concepts label')]
              .find(item => item.textContent.trim() === key);
            const box = label?.querySelector('input');
            if (box && !box.checked) box.click();
            return !!box?.checked;
          }, name), 'Select ' + name);
        }
        await click('.quick-concepts button:enabled');
        const clicked = Date.now();
        await click(option('inspect-with-correction'));
        const operation = Date.now();
        const selected = await wait(async () => (await art.read()).operation && await art.read(), 'inspection choice');
        assert.deepEqual([...selected.concepts].sort(), ['main', 'minigame']);
        assert.equal(selected.operation, 'inspect-with-correction');
        assert.ok(!selected.workload_id);
        console.log('ART_MS', clicked - started, operation - clicked, Date.now() - operation);
        await restart(art.tab, 'art', selected);
      }
      async function languageEntry() {
        const started = Date.now();
        const language = await launch('language', 'Game');
        console.log('LANGUAGE_ENTRY_MS', Date.now() - started);
        await restart(language.tab, 'language', await language.read());
      }
      async function implicit() {
        const blank = await launch('design', 'Blank');
        await click(field);
        await click(option('web-app-ui'));
        const selected = await wait(async () => (await blank.read()).domain && await blank.read(), 'implicit main');
        await restart(blank.tab, 'design', selected);
      }
      async function bulk() {
        // Release the management window's worker handle before restarting the whole pool.
        await browser.switchToWindow('project-management');
        try { await browser.closeWindow(); }
        finally { await browser.switchToWindow('main'); }
        await wait(async () => (await hub.logs.history()).records
          .filter(event => ['spare-promoted', 'spare-prepared'].includes(event.operation))
          .at(-1)?.operation === 'spare-prepared', 'Prepared standby');
        await tabs.restartAll();
        for (const { next } of restored) await wait(() => observations.exited(next.session), 'Bulk retirement');
        const progress = () => browser.execute(() => [...document.querySelectorAll(
          '.operation-children > [data-operation-id^="restart:"]')].map(row => ({
          external: row.dataset.operationId.startsWith('restart:worker:'),
          status: row.dataset.status, detail: row.textContent,
        })));
        for (const { next, mode, source } of restored) {
          await tabs.select(next.tab);
          const current = await visibleConnection(browser, root);
          assert.equal(current.tab, next.tab);
          assert.notEqual(current.session, next.session);
          await verify(current, mode, source);
          console.log('BULK', mode, source.target.product, source.domain, source.operation);
        }
        // External worker handles have separate owners and may remain leased after every tab has settled.
        const rows = await wait(async () => {
          const entries = await progress();
          return entries.every(row => row.external || !['pending', 'running'].includes(row.status)) && entries;
        }, 'Runner replacement outcomes');
        console.log('BULK OUTCOMES', rows);
        for (const row of rows) if (!row.external) assert.equal(row.status, 'success', row.detail);
        return rows.filter(row => row.external);
      }
      try {
        const failures = [];
        for (const step of [registered, inspect, languageEntry, implicit]) {
          try { await step(); }
          catch (error) {
            const detail = await browser.execute(() => [
              document.querySelector('.runner-quick-settings')?.innerText,
              document.querySelector('.quick-popover')?.innerText,
              document.querySelector('.hub-operation-panel')?.innerText,
            ]);
            console.log('FAILED', step.name, error.message, detail);
            failures.push(step.name + ' ' + error.message);
            if (await dom.state('.quick-popover')) await dom.key('.quick-popover', 'Escape');
          }
        }
        assert.deepEqual(failures, []);
        const workers = await bulk();
        return { registered: true, art: true, language: true, implicit: true, workers };
      } finally { await stopWatching(browser); }
    },
  });
}
