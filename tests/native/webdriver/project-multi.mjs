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

export async function exerciseRepository({ browser, hub, click, drift, game, other, waitForSettings }) {
  const editor = '.repository-settings';
  const scm = '.management-content > .project-return + button';
  const choice = editor + ' .repository-field select:has(option[value="Other"])';
  const accept = editor + ' [role="alert"] button';
  const primary = editor + ' .management-buttons button:first-child';
  const wait = (test, message) => waitForSettings(browser, test, message, startupMs);
  const read = selector => hub.dom.state(selector);
  const review = async name => {
    await click(scm);
    await wait(() => read(choice), 'Conflict selection');
    assert.equal((await read(primary)).disabled, true);
    assert.ok((await read(editor + ' [role="alert"]')).text.includes(name));
    await hub.dom.changeValue(choice, 'Other');
    await click(accept);
    await click(primary);
    await wait(() => read(editor + ' > dl'), 'Review');
    assert.ok((await read(editor + ' > dl')).text.includes(name));
    assert.ok(!(await read(editor)).text.includes('fixture-token'));
    if (name === 'observed') await drift();
    await click(primary);
  };
  await click(game + ' button');
  await review('observed');
  const alert = '.management-feedback [role="alert"]';
  await wait(() => read(alert), 'Stale Repository Review');
  const diagnostic = (await read('.management-feedback')).text;
  assert.match(diagnostic, /REPOSITORY_REVIEW_STALE/);
  assert.match(diagnostic, /Reload Review/);
  assert.ok(!diagnostic.includes('fixture-token'));
  await click(editor + ' .management-buttons button:last-child');
  await review('current');
  await wait(async () => !await read(editor), 'Shared SCM settlement');
  await click(other + ' button');
  await click(scm);
  await wait(() => read(editor), 'Sibling Repository');
  assert.equal(await read(choice), null);
  assert.equal(await read(accept), null);
  assert.equal((await read(editor + ' input[type="checkbox"]')).checked, true);
  assert.ok((await read(editor)).text.includes('current'));
  assert.ok(!(await read(editor)).text.includes('fixture-token'));
  return { source: 'Other', stale: 'REPOSITORY_REVIEW_STALE', acceptedOrigin: 'current', siblingRead: true };

}

export async function exerciseMulti({ browser, hub, open, interrupt, establishHistory, openRegistration, registrationView, selectRegistration,
  publication, typeField, selectType, projectRow, click, clickEntry, request, waitForSettings }) {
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
    let original, published, continuation;
    const list = async () => (await request(browser, 'operations.list')).result.operations
      .filter(item => item.project === 'Alpha' && item.operation === 'settings_apply');
    if (child) {
      await wait(() => hub.dom.state('.management-feedback [role="alert"]'), 'Structure interruption');
      await click('.management-feedback button');
      await ready(selected);
      const pending = (await list()).find(item => item.request_id !== converted[0].operation);
      original = pending.request_id;
      const stopped = (await request(browser, 'operations.get', { operation_id: original })).result.operation;
      assert.equal(stopped.owner_presence, 'dead');
      assert.equal(stopped.outcome, 'unverified');
      published = await publication();
      assert.equal(published.root, '');
      await click(selected);
      await ready('.management-settings [data-entry-id="apply"] button');
      draft = await browser.execute(() => document.querySelector('.management-settings').dataset.draftId);
      const recovered = await browser.execute(id => {
        const { recovery, execution } = window.projectProbe.drafts[id].view;
        return { request: recovery.request_id, review: execution.review_id };
      }, draft);
      assert.equal(recovered.request, original);
      continuation = recovered.review;
      await click('.management-settings details.management-review > summary');
      assert.ok((await hub.dom.state('.management-settings details.management-review[open]')).text.includes(original));
      assert.ok((await hub.dom.state('.management-settings section.management-review')).text.includes(child));
      assert.equal((await list()).length, 2);
      await clickEntry('apply');
    }
    const receipt = () => browser.execute(previous => Object.values(window.projectProbe.operations)
      .find(item => item.project === 'Alpha' && item.operation === 'settings_apply' &&
        item.terminal && !previous.includes(item.request_id)), converted.map(item => item.operation));
    await waitForSettings(browser, receipt, 'Structure Apply receipt', startupMs);
    const result = await receipt();
    assert.equal(result.outcome, 'success', JSON.stringify(result.diagnostic));
    if (original) {
      assert.equal(result.request_id, original);
      const final = await publication();
      assert.equal(final.head, published.head);
      assert.equal(final.root, child);
      assert.equal(final.docs.replaceAll('\\', '/'), child + '/docs');
      assert.equal(final.registration, first.project.registration_id);
      assert.equal(final.request, original);
      const completed = await list();
      assert.deepEqual(completed.map(item => item.request_id).sort(), [converted[0].operation, original].sort());
      assert.deepEqual(completed.map(item => item.state), ['completed', 'completed']);
      assert.equal(result.result.published_revision, published.head);
      converted.push({ published, final, continuation, requests: completed.length });
    }
    const group = (await inventory()).repositories.find(repo => repo.repository_id === first.id);
    assert.equal(group.structure, child ? 'multi' : 'single');
    assert.deepEqual(group.projects, [first.project]);
    await wait(async () => (await hub.dom.state(selected))?.disabled === false &&
      !!await hub.dom.state('.repository-heading[title="' + first.id + '"]') === !!child, 'Conversion selection and grouping');
    converted.push({ structure: group.structure, operation: result.request_id, review: review.review_id });
    await click(selected);
  }
  await convert(null);
  await convert('Client');
  const second = await create('Beta', first.id);
  const sibling = projectRow(second.project);
  await click(row + ' button');
  await ready(selected);
  const heading = '.repository-heading[title="' + first.id + '"]';
  const draftId = () => browser.execute(() => document.querySelector('.management-settings')?.dataset.draftId);
  const draft = await draftId();
  assert.ok(draft);
  await click(heading);
  assert.equal(await hub.dom.state(row), null);
  const search = '.management-projects input[type="search"]';
  await hub.dom.changeValue(search, 'Alpha');
  await ready(selected);
  assert.equal(await hub.dom.state(sibling), null);
  await hub.dom.changeValue(search, '');
  assert.equal(await hub.dom.state(row), null);
  const prior = (await inventory()).projects;
  const anchor = prior.find(item => item.project === 'Game');
  assert.ok(prior.indexOf(anchor) < prior.findIndex(item => item.project === 'Alpha'));
  assert.ok(await hub.dom.drag(heading, projectRow(anchor)));
  await wait(() => hub.dom.state('li:has(' + heading + ') + ' + projectRow(anchor)), 'Collapsed group order');
  const moved = (await inventory()).projects;
  const position = moved.findIndex(item => item.project === 'Game');
  assert.deepEqual(moved.slice(position - 2, position), [first.project, second.project]);
  await click(heading);
  await ready(selected);
  assert.equal(await draftId(), draft);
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
  await wait(() => hub.dom.state(sibling + ' + ' + row), 'Sibling order');
  await openRegistration('unlink');
  const unlink = await selectRegistration('Alpha');
  assert.equal(unlink.result.registration_removed, true);
  await open();
  await ready(sibling + ' button[aria-current="true"]');
  const remaining = (await inventory()).repositories.find(repo => repo.repository_id === first.id);
  assert.equal(remaining.structure, 'multi');
  assert.deepEqual(remaining.projects, [second.project]);
  assert.ok(await hub.dom.state(heading));
  return { first, converted, second, siblingRead: true, unlink: unlink.operation_id,
    moved: moved.map(item => item.project ?? item.owner), retainedDraft: draft };
}
