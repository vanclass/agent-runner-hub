import assert from 'node:assert/strict';
import { startupMs } from '../../../tools/native-probe/limits.mjs';

export async function exerciseManaged({ browser, hub, click, clickEntry, project, waitForSettings }) {
  await click(project + ' button');
  await clickEntry('structure');
  const input = '.management-settings .management-input';
  await waitForSettings(browser, () => hub.dom.state(input + ' input'), 'Structure input');
  await hub.dom.changeValue(input + ' input', 'App');
  await hub.dom.changeValue(input + ' label:last-of-type textarea', 'build.js');
  await click(input + ' button[type="submit"]');
  const account = '.management-settings .management-review select';
  await waitForSettings(browser, () => hub.dom.state(account), 'Configured account', startupMs);
  const apply = '.management-settings [data-entry-id="apply"] button';
  assert.equal((await hub.dom.state(apply)).disabled, true);
  await hub.dom.changeValue(account, 'fixture');
  await click(apply);
  const receipt = () => browser.execute(() => Object.values(window.projectProbe.operations)
    .find(item => item.project === 'Game' && item.operation === 'settings_apply' && item.terminal));
  await waitForSettings(browser, receipt, 'Managed Apply', startupMs);
  const result = await receipt();
  assert.equal(result.outcome, 'success', JSON.stringify(result.diagnostic));
  return { controlledProvider: true, operation: result.request_id, outcome: result.outcome };
}

export async function exerciseMulti({ browser, hub, open, interrupt, establishHistory, openRegistration, registrationView, selectRegistration,
  typeField, selectType, projectRow, click, clickEntry, request, waitForSettings }) {
  const inventory = async () => (await request(browser, 'projects.list')).result;
  const wait = (test, message) => waitForSettings(browser, test, message, startupMs);
  const ready = selector => wait(async () => (await hub.dom.state(selector))?.disabled === false, selector);
  async function create(name, repo) {
    await openRegistration('new');
    const choice = (await registrationView()).entries.find(row => row.structure === 'multi' &&
      (repo ? row.repository_id === repo : !row.repository_id));
    assert.ok(choice, 'Expected a projected Multi option for ' + name);
    await selectRegistration(choice.id);
    await typeField('__project_id__', name);
    await typeField('project.metadata.product_name', name);
    await typeField('project.metadata.organization_name', 'Fixture Co');
    await typeField('__project_folder__', 'studio/' + name);
    await selectRegistration('continue');
    await selectType('type:General');
    await selectRegistration('continue');
    await selectRegistration('continue');
    const review = await selectRegistration('continue');
    assert.equal(review.review.structure, 'multi');
    if (repo) assert.equal(review.review.repository.repository_id, repo);
    const created = await selectRegistration('start');
    assert.equal(created.result.project_id, name);
    await open();
    const list = await inventory();
    const project = list.projects.find(row => row.project === name);
    assert.ok(project.registration_id);
    await ready(projectRow(project) + ' button');
    const group = list.repositories.find(r => r.projects.some(p => p.project === name));
    assert.equal(group.structure, 'multi');
    return { project, id: group.repository_id, operation: created.operation_id };
  }

  const first = await create('Alpha');
  await establishHistory();
  const row = projectRow(first.project);
  const selected = row + ' button[aria-current="true"]';
  await click(row + ' button');
  const converted = [];
  async function convert(child) {
    await ready('.management-settings [data-entry-id="structure"] button');
    await clickEntry('structure');
    const input = '.management-settings .management-input';
    await ready(input + ' button[type="submit"]');
    if (child) await hub.dom.changeValue(input + ' input', child);
    await click(input + ' button[type="submit"]');
    await ready('.management-settings [data-entry-id="apply"] button');
    let draft = await browser.execute(() => document.querySelector('.management-settings').dataset.draftId);
    const review = await browser.execute(id => window.projectProbe.drafts[id].view.execution, draft);
    assert.equal(review.account_required, false);
    if (child) await interrupt();
    await clickEntry('apply');
    let original;
    if (child) {
      await wait(() => hub.dom.state('.management-feedback [role="alert"]'), 'Structure interruption');
      await click('.management-feedback button');
      await ready(selected);
      const list = async () => (await request(browser, 'operations.list')).result.operations
        .filter(item => item.project === 'Alpha' && item.operation === 'settings_apply');
      const pending = (await list()).find(item => item.request_id !== converted[0].operation);
      original = pending.request_id;
      const stopped = (await request(browser, 'operations.get', { operation_id: original })).result.operation;
      assert.equal(stopped.owner_presence, 'dead');
      assert.equal(stopped.outcome, 'unverified');
      await click(selected);
      await ready('.management-settings [data-entry-id="apply"] button');
      draft = await browser.execute(() => document.querySelector('.management-settings').dataset.draftId);
      const recovered = await browser.execute(id => window.projectProbe.drafts[id].view.recovery, draft);
      assert.equal(recovered.request_id, original);
      assert.equal((await list()).length, 2);
      await clickEntry('apply');
    }
    const receipt = () => browser.execute(previous => Object.values(window.projectProbe.operations)
      .find(item => item.project === 'Alpha' && item.operation === 'settings_apply' &&
        item.terminal && !previous.includes(item.request_id)), converted.map(item => item.operation));
    await waitForSettings(browser, receipt, 'Structure Apply receipt', startupMs);
    const result = await receipt();
    assert.equal(result.outcome, 'success', JSON.stringify(result.diagnostic));
    if (original) assert.equal(result.request_id, original);
    const group = (await inventory()).repositories.find(repo => repo.repository_id === first.id);
    assert.equal(group.structure, child ? 'multi' : 'single');
    assert.deepEqual(group.projects, [first.project]);
    await wait(async () => (await hub.dom.state(selected))?.disabled === false &&
      !!await hub.dom.state(row + ' .repository-heading') === !!child, 'Conversion selection and grouping');
    converted.push({ structure: group.structure, operation: result.request_id, review: review.review_id });
    await click(selected);
  }
  await convert(null);
  await convert('Client');
  const second = await create('Beta', first.id);
  const sibling = projectRow(second.project);
  await click(row + ' button');
  const scm = '.management-content > .project-return + button';
  await click(scm);
  const checkbox = '.repository-field input[type="checkbox"]';
  await ready(checkbox);
  const initial = (await hub.dom.state(checkbox)).checked;
  await click(checkbox);
  const primary = '.repository-settings .management-buttons button:first-child';
  await click(primary);
  await wait(() => hub.dom.state('.repository-settings > dl'), 'Shared Review');
  await click(primary);
  await wait(async () => !await hub.dom.state('.repository-settings'), 'Synchronous Repository Apply');
  await click(sibling + ' button');
  await click(scm);
  await ready(checkbox);
  assert.equal((await hub.dom.state(checkbox)).checked, !initial);
  await click('.repository-settings .management-buttons button:last-child');
  await ready(selected.replace(row, sibling));
  assert.ok(await hub.dom.drag(sibling, row));
  await wait(() => hub.dom.state(sibling + ' .repository-heading'), 'Sibling order');
  await openRegistration('unlink');
  const unlink = await selectRegistration('Alpha');
  assert.equal(unlink.result.registration_removed, true);
  await open();
  await ready(sibling + ' button[aria-current="true"]');
  const remaining = (await inventory()).repositories.find(repo => repo.repository_id === first.id);
  assert.equal(remaining.structure, 'multi');
  assert.deepEqual(remaining.projects, [second.project]);
  return { first, converted, second, siblingRead: true, unlink: unlink.operation_id };
}
