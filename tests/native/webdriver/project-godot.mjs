import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { settlementMs, startupMs } from '../../../tools/native-probe/limits.mjs';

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
