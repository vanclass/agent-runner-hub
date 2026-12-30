import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { settlementMs, startupMs } from '../../../tools/native-probe/limits.mjs';

async function checkTemplates(editor, root, { action, click, confirm, inventory, settled, wait, dom }) {
  const target = path.join(root, 'temp', 'Roaming', 'Godot', 'export_templates', editor.templates.version);
  assert.equal(path.relative(target, editor.templates.path), '');
  const check = async status => {
    await settled();
    const current = (await inventory()).engines.find(row => row.key === editor.key);
    assert.equal(current.templates.status, status);
    assert.equal(path.relative(target, current.templates.path), '');
    assert.ok(await dom.state('[data-template-status="' + status + '"]'));
  };
  const review = async operation => {
    await action(operation);
    await wait(() => dom.state('.engine-review[open] [data-engine-confirm]'), 'Review ' + operation);
    const reviewed = (await dom.state('.engine-review[open] p')).text;
    assert.equal(path.relative(target, reviewed), '', JSON.stringify({ target, reviewed }));
  };
  await check('missing');
  await review('install_templates');
  await click('.engine-review[open] button:first-child');
  await check('missing');
  await review('install_templates');
  await fs.mkdir(target, { recursive: true });
  const marker = path.join(target, 'version.txt');
  await fs.writeFile(marker, 'fixture', { flag: 'wx' });
  await confirm();
  await check('independent');
  const rejection = (await dom.state('.engine-management [role="alert"]')).text;
  assert.match(rejection, /independent/);
  assert.equal(await fs.readFile(marker, 'utf8'), 'fixture');
  await fs.unlink(marker);
  await click('[data-engine-refresh]');
  await check('missing');
  await review('install_templates');
  await confirm();
  await check('installed');
  const version = (await fs.readFile(marker, 'utf8')).trim();
  assert.equal(version, editor.templates.version);
  await review('delete_templates');
  await click('.engine-review[open] button:first-child');
  await check('installed');
  await review('delete_templates');
  await confirm();
  await check('missing');
  await assert.rejects(fs.stat(marker), { code: 'ENOENT' });
  return { target, rejection, version, installCancelled: true, deleteCancelled: true, deleted: true };
}

async function checkSettings(browser, request, { click, change, wait, dom, visible }) {
  const scope = '.management-settings ';
  const row = id => scope + '[data-entry-id="' + id + '"] ';
  const choose = id => click(row(id) + 'button');
  const back = () => click(scope + '.settings-back');
  const draft_id = await browser.execute(() => document.querySelector('.management-settings').dataset.draftId);
  const read = async () => {
    const { result } = await request(browser, 'settings.view', { draft_id });
    assert.equal(result.draft_id, draft_id);
    return result;
  };
  const toggle = async id => {
    const input = row(id) + 'input';
    await click(input + ':not(:checked)');
    await wait(() => visible(input + ':checked'), id);
    assert.equal((await read()).entries.find(item => item.id === id).field.value, true);
  };
  const editor = 'component.Godot.EditorIntegration.WorkspaceGodotMCP';
  await choose('domain:Project Type/Godot/Editor Integration');
  await toggle(editor + '.selected');
  await toggle(editor + '.option.enabled');
  await choose('domain:Add-ons');
  await toggle('component.BuildWeave.selected');
  const options = 'buildweave:settings';
  const order = process.env.HUB_GODOT_ACTIONS ?? 'before';
  assert.ok(['before', 'after'].includes(order));
  const discover = async () => {
    if (await visible(row(options) + 'button[aria-expanded=false]')) await choose(options);
    await click(row(options) + 'button:not([aria-expanded])');
    await wait(() => visible(row('br:godot') + 'button'), 'Godot build action');
    assert.ok((await read()).entries.some(item => item.id === 'br:godot' && item.enabled));
  };
  await choose(options);
  await choose('domain:Build');
  const module = 'component.BuildWeave.Distribution.Package.option.modules.godot';
  await toggle(module);
  await back();
  await wait(() => visible(row(options) + 'button'), options);
  if (order === 'before') await discover();
  await toggle('component.data_sheet_pipeline.selected');
  await choose('data_sheet:deployments');
  await choose('deployment:type');
  await choose('deployment:type:gdscript');
  await wait(async () => (await dom.state(row('deployment:type') + 'button'))?.text.includes('GDScript'),
    'GDScript deployment');
  await choose('deployment:path');
  await wait(() => visible('#project-setting-input'), 'Deployment input');
  assert.equal((await read()).user_action.setting_id, 'data_sheet.deployment_path');
  await change('#project-setting-input', '../outside');
  await click(scope + '.management-input button[type=submit]');
  await wait(() => browser.execute(() => document.body.innerText.includes('SETTINGS_INPUT_REJECTED')),
    'Rejected deployment destination');
  const pending = await read();
  assert.equal(pending.user_action.setting_id, 'data_sheet.deployment_path');
  assert.ok(pending.guidance);
  await back();
  await wait(async () => !await dom.state('#project-setting-input'), 'Leave rejected input');
  await choose('deployment:path');
  await change('#project-setting-input', 'Game Data');
  await click(scope + '.management-input button[type=submit]');
  await choose('deployment:accept');
  await wait(() => visible(row('deployment:1') + 'button'), 'Accepted deployment');
  await back();
  await wait(() => visible(row('data_sheet:deployments') + 'button'), 'Add-ons');
  if (order === 'after') {
    await discover();
    await back();
    assert.deepEqual((await read()).path, ['Add-ons']);
  }
  await back();
  await choose('review');
  await wait(() => visible(row('apply') + 'button'), 'Review available');
  const { review, review_id } = await read();
  const text = (await dom.state(scope + 'div.management-review')).text;
  const deployment = review.changes.filter(item => ['data_sheet.deployment.1.type',
    'data_sheet.deployment.1.path'].includes(item.setting_id)).map(item => item.after);
  assert.deepEqual(deployment, ['GDScript', 'Game Data']);
  for (const value of deployment) assert.ok(text.includes(value));
  for (const id of [module, editor + '.selected', editor + '.option.enabled']) {
    assert.equal(review.changes.find(item => item.setting_id === id)?.after, true);
    assert.ok(text.includes(id), id);
  }
  assert.ok(review_id);
  await choose('return');
  await wait(() => visible(row('review') + 'button'), 'Return to root');
  await click(scope + ':is([data-discard], [data-entry-id="discard"] button)');
  await wait(async () => !await dom.state('.management-settings'), 'Discard reviewed changes');
  return { order, draft_id, review_id, deployment, module, editor, guidance: pending.guidance, discarded: true };
}

export async function exerciseGodot(browser, hub, installation, open, request) {
  const { dom } = hub;
  const { root } = installation;
  const tag = '4.5.1-stable';
  const results = { runner: installation.runner };
  const visible = async selector => {
    const state = await dom.state(selector);
    return state?.rect.width && !state.disabled ? state : null;
  };
  const wait = async (test, label, timeout = startupMs) => {
    try { return await browser.waitUntil(test, { timeout, timeoutMsg: label }); }
    catch (error) {
      const state = await browser.execute(() => ({
        title: document.title, text: document.body.innerText.slice(0, 1100),
        entries: [...document.querySelectorAll('[data-entry-id]')].filter(e => e.offsetWidth).map(e => e.dataset.entryId),
        log: document.querySelector('.engine-log pre')?.textContent.slice(-350),
        error: document.querySelector('dialog[open] [role=alert]')?.textContent,
      }));
      throw new Error(label + ' ' + JSON.stringify({ results, state }), { cause: error });
    }
  };
  const click = async selector => {
    await wait(() => visible(selector), selector);
    await dom.click(selector);
  };
  const change = async (selector, text) => {
    await wait(() => visible(selector), selector);
    await dom.changeValue(selector, text);
  };
  const action = name => click('[data-engine-action="' + name + '"]');
  const confirm = () => click('dialog[open] [data-engine-confirm]');
  const inventory = async () => (await request(browser, 'godot.manage', { operation: 'view' })).result;
  const settled = () => wait(() => visible('[data-engine-refresh]'), 'Management readback', settlementMs);
  const install = async scope => {
    if (!await visible(scope + '[data-engine-install]')) await click(scope + '[data-engine-catalog]');
    await wait(() => visible(scope + '[data-engine-install]'), 'Official stable catalog', startupMs);
    await change(scope + 'select:first-of-type', tag);
    await click(scope + '[data-engine-install]');
    await wait(() => visible('dialog[open] [data-engine-confirm]'), 'Install review', startupMs);
    assert.ok((await dom.state('.engine-review[open]')).text.includes(tag));
  };
  const remove = async () => {
    await action('remove');
    await confirm();
    await settled();
    assert.equal((await inventory()).engines.length, 0);
  };

  const start = Date.now();
  await open('godot');
  results.coldMs = Date.now() - start;
  assert.equal((await inventory()).engines.length, 0);
  const folder = path.join(root, 'temp', 'Engine storage');
  await change('#engine-root', 'relative');
  await action('keep');
  await wait(() => dom.state('.engine-management [role="alert"]'), 'Runner failure');
  results.rejected = (await dom.state('.engine-management [role="alert"]')).text;
  await change('#engine-root', folder);
  await action('keep');
  await settled();
  assert.equal(path.relative((await inventory()).root, folder), '');
  await install('.engine-management ');
  await confirm();
  await settled();
  await wait(() => visible('.engine-management .engine-item'), 'Installed engine');
  const [editor] = (await inventory()).engines;
  assert.equal(editor.tag, tag);
  assert.equal((await inventory()).default, editor.key);
  results.version = editor.version;
  results.templates = await checkTemplates(editor, root, { action, click, confirm, inventory, settled, wait, dom });
  const moved = path.join(root, 'temp', 'Moved engines');
  await change('#engine-root', moved);
  await action('move');
  await confirm();
  await settled();
  const state = await inventory();
  assert.equal(path.relative(state.root, moved), '');
  const executable = state.engines[0].executable;
  assert.ok(executable.startsWith(state.root + path.sep));
  assert.ok((await dom.state('.engine-details')).text.includes(executable));
  const external = path.join(root, 'temp', path.basename(executable));
  await fs.copyFile(executable, external);
  await change('[data-engine-path]', external);
  await click('[data-engine-register]');
  await confirm();
  await settled();
  const registered = (await inventory()).engines.find(item => item.external);
  assert.equal(path.relative(registered.executable, external), '');
  await action('default');
  await settled();
  assert.equal((await inventory()).default, registered.key);
  await action('unregister');
  await confirm();
  await settled();
  assert.ok(!(await inventory()).default);
  assert.ok((await fs.stat(external)).isFile());
  await remove();
  await assert.rejects(fs.stat(executable), { code: 'ENOENT' });
  results.management = (await dom.state('.engine-log pre')).text;
  await browser.closeWindow();
  await browser.switchToWindow('main');
  const size = await browser.getWindowRect();
  await browser.setWindowRect(size.x, size.y, 440, size.height);
  await wait(() => visible('[data-menu-trigger="compact"]'), 'Compact menu');
  await open('godot', true);
  await click('[data-engine-refresh]');
  await settled();
  assert.equal((await dom.state('#engine-root')).value, state.root);
  results.compact = true;
  await browser.switchToWindow('main');
  await browser.setWindowRect(size.x, size.y, size.width, size.height);
  await wait(() => visible('[data-menu-trigger="project"]'), 'Normal menu');

  const wizard = ':is(.project-wizard,.project-connection-screen):not([hidden]) ';
  const settings = '.management-settings ';
  const field = id => '[data-entry-id="' + id + '"] ';
  const type = async scope => {
    if (scope === wizard) await click(wizard + field('product:type') + 'button[aria-expanded]');
    const selector = scope + 'select:has(option[value="type:Godot"])';
    await change(selector, 'type:Godot');
    await wait(() => visible(scope + '[data-engine-choose]'), 'Godot fields');
  };
  const pick = async (scope, flow) => {
    const choose = scope + '[data-engine-choose]';
    const picker = '.engine-picker[open] ';
    const identity = () => browser.execute(selector => {
      const el = document.querySelector(selector).closest('[data-registration-draft], [data-draft-id]');
      return [el.dataset.draftId ?? el.dataset.registrationDraft, el.dataset.registrationInteraction,
        [...el.querySelectorAll('.project-field input')].map(node => node.value)];
    }, choose);
    await wait(() => visible(choose), flow + ' engine control');
    const before = await identity();
    await click(choose);
    await install(picker);
    await click('.engine-review[open] button:first-child');
    await wait(async () => !await visible('.engine-picker[open]'), 'Cancel ' + flow);
    assert.deepEqual(await identity(), before);
    assert.equal((await inventory()).engines.length, 0);
    await click(choose);
    await install(picker);
    await confirm();
    await wait(async () => !await dom.state('.engine-picker[open]'), flow + ' immediate selection', settlementMs);
    await wait(() => visible(choose), flow + ' resumed');
    assert.equal((await identity())[0], before[0]);
    await click(choose);
    await wait(async () => (await visible(picker + '.engine-item[aria-pressed=true]'))?.text.includes(tag), flow + ' selected');
    assert.equal((await inventory()).engines[0].tag, tag);
    results[flow] = (await dom.state(picker + 'fieldset p')).text;
    await click(picker + '[data-engine-cancel]');
    await wait(async () => !await dom.state('.engine-picker[open]'), flow + ' return');
    await open('godot');
    await remove();
  };

  await open();
  await click('[data-project-key*="Game"] button');
  await type(settings);
  results.settings = await checkSettings(browser, request, { click, change, wait, dom, visible });
  await click('[data-project-key*="Game"] button');
  await wait(() => visible(settings + 'select:has(option[value="type:Godot"])'), 'Reopen clean draft');
  assert.ok(!await visible(settings + '[data-engine-choose]'));
  const draft_id = await browser.execute(() => document.querySelector('.management-settings').dataset.draftId);
  assert.notEqual(draft_id, results.settings.draft_id);
  const { result } = await request(browser, 'settings.view', { draft_id });
  assert.equal(result.draft_id, draft_id);
  assert.ok(!result.review_id && !result.user_action);
  results.settings.reopened = draft_id;
  await type(settings);
  await pick(settings, 'existing');
  await open('new');
  await change(wizard + field('__project_id__') + 'input', 'EngineGame');
  await change(wizard + field('project.metadata.organization_name') + 'input', 'Fixture Co');
  await change(wizard + field('__project_folder__') + 'input', 'EngineGame');
  await click(wizard + field('product:settings') + 'button');
  await type(wizard);
  await pick(wizard, 'new');
  await open('new');
  await click(wizard + '.registration-back');
  await click(wizard + field('structure:multi') + 'input');
  await click(wizard + field('composition:add') + 'button');
  await type(wizard);
  await pick(wizard, 'add');

  const user = path.join(root, 'sources/Existing/project.godot');
  await open('link');
  await change(wizard + field('__link_project_id__') + 'input', 'linked');
  await change(wizard + field('project.metadata.organization_name') + 'input', 'Fixture Co');
  await click(wizard + field('continue') + 'button');
  await change(wizard + field('__project_folder__') + 'input', 'sources/Existing');
  await click(wizard + field('continue') + 'button');
  const scm = wizard + 'select:has(option[value="scm:git"])';
  await wait(() => dom.state(scm), 'Link source control');
  if ((await dom.state(scm)).value === 'scm:git') await click(wizard + '.registration-commands > button:not(.registration-back)');
  else await change(scm, 'scm:git');
  await pick(wizard, 'link');
  assert.equal(await fs.readFile(user, 'utf8'), '[application]\n');
  return results;
}
