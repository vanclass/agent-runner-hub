import assert from 'node:assert/strict';
import path from 'node:path';
import { appendFile, copyFile, mkdir, rm, writeFile } from 'node:fs/promises';
import { nativeSuite } from '../../tools/native-probe/suite.mjs';
import { HubActions } from './webdriver/hub-actions.mjs';
import { disposableInstallation, openRenameManagement, request, submitHeldQuery } from './webdriver/project-management.mjs';
import { readyInstalledHub, visibleConnection } from './webdriver/runner-flow.mjs';
import { identities, processes } from './webdriver/replacement.mjs';
import { managementChildren, setExternalCount } from './webdriver/workload-management.mjs';

let root;
nativeSuite([{
  id: 'worker-restarts', presentation: 'background', replaceView: true,
  async ready(browser, { profile }) {
    ({ root } = await disposableInstallation(process.env.HUB_RUNNER_ACCEPTANCE_ROOT, profile));
    const site = path.join(root, 'local/runtime/python-env/Lib/site-packages');
    await copyFile(new URL('./webdriver/external-work-queries.py', import.meta.url), path.join(site, 'external_work_queries.py'));
    await appendFile(path.join(site, 'sitecustomize.py'), '\nimport external_work_queries\n', 'utf8');
    await mkdir(path.join(root, 'local/profiles/codex/accounts/fixture'), { recursive: true });
    await writeFile(path.join(root, 'local/config/runner-settings.json'), '{"agent":"codex"}', { flag: 'wx' });
    await readyInstalledHub(browser, root);
  },
  async run(browser, view) {
    const hub = new HubActions(browser);
    const { tabs, dom, settings } = hub;
    const { pid } = await view.snapshot();
    const pool = async () => processes((await managementChildren(pid)).map(pid => ({ pid })));
    const inventory = async () => {
      let rows;
      await hub.wait(async () => {
        rows = await view.activity();
        return rows.length === 2 && rows.every(r => r.current && !r.incomplete && r.connection === 'ready');
      }, 'Visible and standby connections');
      return rows;
    };
    const inspect = () => browser.execute(() => {
      const group = document.querySelector('.operation-list > [data-operation-id^="restart:"]');
      if (!group) return null;
      return { title: group.querySelector('.operation-group-name')?.textContent,
        progress: group.querySelector('.operation-target')?.textContent,
        rows: [...group.querySelectorAll('.operation-children > li')].map(row => ({
          id: row.dataset.operationId, state: row.dataset.status, text: row.querySelector('button').innerText,
        })) };
    });
    async function held(label, count) {
      if (!(await tabs.inspectRestartProgress())?.expanded) await dom.click('.operation-toggle');
      const selector = '.operation-list > [data-operation-id^="restart:"] .operation-group-row';
      await hub.wait(() => dom.state(selector), 'Missing restart group');
      await dom.click(selector);
      let panel;
      await hub.wait(async () => {
        panel = await inspect();
        return panel?.progress === count && panel.rows.some(row => row.text.includes(label));
      }, label).catch(error => { console.log('Panel', panel); throw error; });
      assert.equal(panel.rows.filter(row => row.id.startsWith('restart:worker:')).length, 2);
      assert.equal(panel.rows.filter(row => row.state === 'pending').length, 1);
      console.log(JSON.stringify(panel));
      return panel;
    }
    const retired = () => hub.wait(async () => !(await tabs.restartStatus()).presented, 'Restart did not retire');
    const tab = await tabs.add('runner');
    await visibleConnection(browser, root);
    await hub.draft('runner', 'unsent');
    await settings.edit('language', 'ko');
    const before = await inventory();
    const original = await processes(before.filter(row => row.tab === tab));
    const initial = await pool();
    assert.equal(initial.length, 2);
    const marker = path.join(root, 'temp/hold-workload-query');
    await writeFile(marker, '', { flag: 'wx' });
    let active, intermediate, idleWork;
    try {
      await submitHeldQuery(browser, 'workload_management_submit', 'restart-inventory', 'workload.inventory',
        { scope: { kind: 'direct-run' }, view: 'export' });
      await hub.wait(() => dom.state('[data-operation-id="main:restart-inventory"][data-status="running"]'), 'Inventory assignment');
      await tabs.restartAll('restart-standby');
      active = await held('작업 완료 대기', '2 / 3');
      intermediate = await pool();
      assert.equal(intermediate.filter(p => initial.some(old => old.pid === p.pid)).length, 1);
      await settings.edit('language', 'en');
      await openRenameManagement(browser);
      assert.equal((await request(browser, 'projects.list')).outcome, 'success');
      idleWork = await browser.execute(() => window.projectProbe.requests.at(-1).worker);
      assert.ok(active.rows.some(row => row.state === 'success' && row.text.includes('→ #' + idleWork)));
      await browser.switchToWindow('main');
    } finally { await rm(marker, { force: true }); }
    const inventoryReply = await browser.execute(async () => {
      const reply = await window.heldQuery;
      return { worker: reply.workerId, outcome: reply.response.outcome };
    });
    assert.equal(inventoryReply.outcome, 'success');
    assert.ok(active.rows.some(row => row.state === 'pending' && row.id.endsWith(':' + inventoryReply.worker)));
    await retired();
    const dedicated = await inventory();
    assert.equal(await browser.execute(() => document.querySelectorAll('.termination-failures').length), 0);
    const after = await pool();
    assert.ok(after.every(p => !initial.some(old => old.pid === p.pid)));
    const visible = rows => rows.filter(row => row.tab === tab);
    assert.deepEqual(identities(visible(dedicated)), identities(visible(before)));
    assert.deepEqual(await processes(visible(dedicated)), original);
    assert.notEqual(before.find(r => !r.tab).pid, dedicated.find(r => !r.tab).pid);
    assert.equal(await tabs.active(), tab);
    assert.equal((await dom.state('textarea[data-instruction]')).value, 'unsent');
    console.log(JSON.stringify({ original, initial, intermediate, after, idleWork, inventoryReply }));

    await browser.switchToWindow('project-management');
    const opening = await request(browser, 'registration.open', { kind: 'new', language: 'en' });
    assert.equal(opening.outcome, 'success', JSON.stringify(opening.diagnostic));
    const draft = opening.result;
    const worker = await browser.execute(id => window.projectProbe.drafts[id].worker, draft.draft_id);
    await browser.switchToWindow('main');
    await settings.edit('language', 'ko');
    await tabs.restartAll();
    const retained = await held('핸들 해제 대기', '3 / 4');
    assert.ok(retained.rows.some(row => row.state === 'pending' && row.id.endsWith(':' + worker)));
    const leased = await pool();
    assert.equal(leased.filter(p => after.some(old => old.pid === p.pid)).length, 1);
    await browser.switchToWindow('project-management');
    const params = { draft_id: draft.draft_id };
    const interaction = await request(browser, 'registration.view', { ...params, language: 'en' });
    assert.equal(interaction.outcome, 'success', JSON.stringify(interaction.diagnostic));
    assert.equal(interaction.result.draft_id, draft.draft_id);
    assert.equal(await browser.execute(() => window.projectProbe.requests.at(-1).worker), worker);
    const back = await request(browser, 'registration.back', { ...params, interaction_id: interaction.result.interaction_id });
    assert.equal(back.outcome, 'accepted', JSON.stringify(back.diagnostic));
    await browser.switchToWindow('main');
    await retired();
    const final = await inventory();
    assert.ok(final.every(row => !dedicated.some(old => old.pid === row.pid)));
    const replaced = await pool();
    assert.ok(replaced.every(p => !after.some(old => old.pid === p.pid)));
    await settings.edit('language', 'en');
    await setExternalCount(hub, 1);
    await hub.wait(async () => (await managementChildren(pid)).length === 1, 'Resize after restart');
    return { initial, intermediate, after, inventoryReply, idleWork, active, retained, worker, leased, replaced,
      original, before: identities(before), dedicated: identities(dedicated), final: identities(final) };
  },
}], { root: process.cwd(), target: path.resolve('local/native-probe/target') });
