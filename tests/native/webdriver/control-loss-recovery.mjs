import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { glob, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { HubActions } from './hub-actions.mjs';
import { stageProducer } from './issue-sidebar-lifecycle.mjs';
import { mountedRunner } from './mounted-runner.mjs';
import { observeSession } from './runner-observations.mjs';
import { interaction, readyInstalledHub, visibleConnection } from './runner-flow.mjs';

const exportItem = '.hub-context-menu [data-context-item="export"]';
const readArchive = `import json, sys, zipfile
with zipfile.ZipFile(sys.argv[1]) as archive:
    documents = [json.loads(archive.read(name)) for name in archive.namelist() if name.endswith("discussion.json")]
    registrations = [json.loads(archive.read(name)) for name in archive.namelist() if name.endswith("/registration.json") or name == "registration.json"]
    print(json.dumps(dict(manifest=json.loads(archive.read("export_manifest.json")), corrupt=archive.testzip(),
                          registrations=[dict(token=item["token"], done=bool(item.get("done"))) for item in registrations],
                          discussions=[item["id"] for item in documents], turns=[len(item["history"]) for item in documents])))`;

/** Export through the tab menu and the independent management Worker, then read the published ZIP. */
async function exportProduct(browser, hub, root, runId, registration = false) {
  await browser.execute(() => {
    const native = window.__TAURI_INTERNALS__;
    window.zipResults = [];
    return native.invoke('plugin:event|listen', { event: 'workload-management-result',
      target: { kind: 'WebviewWindow', label: 'main' },
      handler: native.transformCallback(({ payload }) => window.zipResults.push(payload)) });
  });
  const label = (await hub.dom.state(exportItem + ' .hub-context-menu-detail'))?.text;
  assert.equal(label, 'design-run · ' + runId);
  await hub.dom.click(exportItem);
  let receipt;
  await hub.wait(async () => !!(receipt = await browser.execute(() => window.zipResults.at(-1))), 'ZIP export result', 120000);
  if (receipt.outcome !== 'success') {
    // The receipt names only a code. The operation row carries Runner's diagnostic.
    if (await hub.dom.state('.hub-operation-panel[data-expanded="false"]')) await hub.dom.click('.hub-operation-panel .operation-toggle');
    await hub.dom.click('.hub-operation-panel [data-operation-id] .operation-row');
    assert.fail(JSON.stringify(receipt) + ' ' + (await hub.dom.state('.hub-operation-panel')).text);
  }
  assert.equal(receipt.workload.run_id, runId);
  assert.equal(receipt.workload.identity, registration ? 'registration' : 'discussion-' + runId);
  const { stdout } = await promisify(execFile)(path.join(root, 'local/runtime/python-env/Scripts/python.exe'),
    ['-I', '-B', '-c', readArchive, receipt.archive], { windowsHide: true, timeout: 60000 });
  const contents = JSON.parse(stdout);
  assert.equal(contents.corrupt, null);
  assert.deepEqual(contents.discussions, registration ? [] : [runId]);
  assert.deepEqual(contents.registrations, registration ? [{ token: runId, done: true }] : []);
  return { label, workload: receipt.workload, identity: contents.manifest.logical_identity, turns: contents.turns };
}

const tab = '10000000-0000-4000-8000-000000000002';

/** Recover a retained Design conversation whose control channel fails while its Runner stays alive. */
export function controlLossRecovery(source) {
  let root, reference;
  return defineNativeCase({
    id: 'control-loss-recovery', presentation: 'nonactivating',
    async ready(browser, { profile }) {
      if (root) return;
      root = path.join(profile, 'design');
      const { envRoot } = await stageProducer(source, root, true, './control-loss-bootstrap.py');
      await promisify(execFile)(path.join(envRoot, 'Scripts/python.exe'), ['-B', '-X', 'utf8', '-m', 'runner', 'seed'],
        { cwd: root, windowsHide: true, timeout: 180000 });
      reference = JSON.parse(await readFile(path.join(root, 'signals/reference.json'), 'utf8'));
      await readyInstalledHub(browser, root);
    },
    async run(browser) {
      // Tabs keep the installation as Hub resolved it; management compares that exact root.
      const { saved: installationRoot } = await new HubActions(browser).installationState();
      await browser.execute(row => localStorage.setItem('agent-runner-hub.workspace.v1',
        JSON.stringify({ version: 1, tabs: [row] })), { id: tab, createdOrder: 1, installationRoot,
        name: 'Design', launchOnOpen: true, manualRecoveryRequired: true, recovery: { reference, runMode: 'design-run', state: 'eligible' } });
      return reference.run_id;
    },
    async afterRestart(browser) {
      const hub = new HubActions(browser);
      await hub.wait(async () => (await hub.tabs.inventory()).domains.some(({ tabs }) =>
        tabs.some(({ id }) => id === tab)), 'Restored tab');
      await hub.tabs.select(tab);
      return tab;
    },
    async observe(browser) {
      const hub = new HubActions(browser);
      const state = () => mountedRunner(browser, 'state');
      const row = async () => (await hub.tabs.inventory()).domains.flatMap(domain => domain.tabs).find(({ id }) => id === tab);
      const saved = () => browser.execute(id => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1'))
        .tabs.find(tab => tab.id === id), tab);
      const retained = async () => (await saved())?.recovery?.reference;
      const submissions = async session => (await observeSession(browser, session)).features.results
        .filter(result => result.operation === 'work.submit').length;
      const restored = async prior => {
        // Runner confirms every Design recovery. The answer enters through the tab's response input.
        await hub.wait(async () => {
          const current = await state();
          return current?.identity.session && current.identity.session !== prior && current.activity === 'attention';
        }, 'Recovery confirmation', 90000);
        const connection = await visibleConnection(browser, root);
        let question;
        await hub.wait(async () => {
          question = (await interaction(hub, connection, { operation: 'interaction.observe' })).interaction;
          return question.state === 'active';
        }, 'Recovery question');
        const yes = question.choices.findIndex(({ choice_id: id, label }) => id === 'yes' || /^yes/i.test(label));
        assert.ok(yes >= 0, JSON.stringify(question));
        await hub.draft('runner', String(yes + 1));
        await hub.submit('runner');
        await hub.wait(async () => {
          const current = await state();
          return current?.connection === 'ready' && current.fresh && current.activity === 'idle'
            && current.identity.session !== prior && current.observation?.session?.run_mode !== 'task-run';
        }, 'Restored Design conversation', 90000);
        const { identity } = await state();
        const receipt = (await observeSession(browser, identity.session)).features.results
          .find(result => result.operation === 'recovery.adopt');
        assert.equal(receipt?.reply.recovery_status, 'recovered', JSON.stringify(receipt));
        assert.equal((await retained()).run_id, reference.run_id);
        // Restoration never submits an instruction.
        assert.equal(await submissions(identity.session), 0);
        return identity.session;
      };
      const discuss = async (session, text) => {
        const before = await submissions(session);
        const prior = await retained();
        await hub.draft('runner', text);
        await hub.submit('runner');
        await hub.wait(async () => await submissions(session) === before + 1, 'Design submission');
        await hub.wait(async () => {
          const current = await state();
          return current.fresh && current.activity === 'idle' && current.work?.terminal
            && (await retained()).digest !== prior.digest;
        }, 'Completed Design turn', 60000);
        assert.equal((await retained()).run_id, reference.run_id);
        const { marker, label } = await row();
        return { marker, label, outcome: (await state()).work.outcome };
      };
      const menuLabel = async () => {
        await hub.tabs.openMenu(tab);
        const label = (await hub.dom.state(exportItem + ' .hub-context-menu-detail'))?.text;
        await browser.keys(['Escape']);
        return label;
      };
      // Runner receives /run as terminal input. Hub sends no Run request and holds no typed receipt.
      const register = async session => {
        const requests = async () => (await observeSession(browser, session)).features.results
          .filter(result => result.operation === 'run.invoke').length;
        const discussion = await menuLabel();
        assert.equal(discussion, 'design-run · ' + reference.run_id);
        for (const keys of ['/run', '\r']) await mountedRunner(browser, 'input', keys);
        let label;
        await hub.wait(async () => (label = await menuLabel()) !== discussion && !!label, 'Registration export target', 120000);
        const journal = async () => {
          const files = [];
          for await (const file of glob('conversation/**/design-run/*/registration.json', { cwd: root })) files.push(file);
          assert.equal(files.length, 1);
          return JSON.parse(await readFile(path.join(root, files[0]), 'utf8'));
        };
        // Activity can turn idle between registration steps. The journal records completion.
        let token, done;
        await hub.wait(async () => ({ token, done } = await journal()) && !!done, 'Completed registration', 120000);
        await hub.wait(async () => {
          const current = await state();
          return current.fresh && current.activity === 'idle';
        }, 'Idle Runner after registration');
        assert.equal(await menuLabel(), label);
        assert.equal(await requests(), 0);
        assert.equal(label, 'design-run · ' + token);
        const { runnerSessionId } = await observeSession(browser, session);
        await writeFile(path.join(root, 'signals/overflow-' + runnerSessionId), '');
        await hub.wait(async () => (await state())?.connection === 'disconnected', 'Control failure after registration');
        await hub.tabs.openMenu(tab);
        return { discussion, label, archive: await exportProduct(browser, hub, root, token, true) };
      };
      try {
        const original = await restored();
        const turns = [];
        for (const turn of [1, 2, 3]) turns.push(await discuss(original, `디자인 ${turn}차 검토 ` + '한국어 '.repeat(400)));

        const { runnerSessionId } = await observeSession(browser, original);
        await writeFile(path.join(root, 'signals/overflow-' + runnerSessionId), '');
        await hub.wait(async () => (await state())?.connection === 'disconnected', 'Control failure');
        const before = await retained();
        const lost = { ...await state(), row: await row() };
        assert.equal(lost.process, 'running');
        assert.equal(await hub.observations.exited(original), false);
        await hub.tabs.openMenu(tab);
        const items = await browser.execute(() => Array.from(
          document.querySelectorAll('.hub-context-menu [data-context-item]'), item =>
            [item.dataset.contextItem, item.innerText.trim(), item.getAttribute('aria-disabled') === 'true' || item.disabled]));
        assert.ok(items.some(([id, , disabled]) => id === 'recover' && !disabled), JSON.stringify(items));
        assert.ok(items.some(([id]) => id === 'ready'), JSON.stringify(items));
        const archive = await exportProduct(browser, hub, root, reference.run_id);
        assert.equal((await state()).connection, 'disconnected');
        await hub.tabs.openMenu(tab);
        await hub.dom.click('.hub-context-menu [data-context-item="recover"]');

        const replacement = await restored(original);
        assert.equal(await hub.observations.exited(original), true);
        const settled = await retained();
        assert.deepEqual(settled, before);
        const continued = await discuss(replacement, '이어서 여백도 유지해 주세요');
        const configuration = [await hub.field('provider'), await hub.field('mode')]
          .map(({ text, disabled }) => ({ text, disabled }));
        const registration = await register(replacement);
        const evidence = { registration, reference, before, turns, lost: { process: lost.process, activity: lost.activity,
          connection: lost.connection, row: lost.row }, items, archive, continued, after: await retained(), configuration };
        console.log(JSON.stringify(evidence));
        return evidence;
      } catch (error) {
        const { observation, work, ...current } = await state() ?? {};
        const { features } = await observeSession(browser, current.identity?.session).catch(() => ({}));
        console.log(JSON.stringify(current), await row(), JSON.stringify(await saved()),
          JSON.stringify(features?.results.filter(result => result.feature === 'recovery')),
          (await hub.terminal.buffer())?.full?.slice(-800),
          await readFile(path.join(root, 'signals/error'), 'utf8').catch(() => ''));
        throw error;
      }
    },
  });
}
