import { test, expect, useRunnerTestSettings, transport, configure, create, activePty } from './runner-test-setup.mjs';
import { chooseQuick, quickField, quickMenu } from './quick-settings-actions.mjs';
import { hoverDrop } from './runner-drag-fixture.mjs';
import { display, domain, ids } from './runner-navigation-fixture.mjs';

useRunnerTestSettings();
const input = page => page.locator('textarea[data-instruction]');
const send = async (page, text) => {
  await input(page).fill(text);
  await input(page).press('Enter');
};
async function open(page, design = {}, projects = []) {
  await transport(page, undefined, { auto: true, work: true, quick: true, brief: true,
    runResult: 'pending', workMode: 'succeeded', extraTargetProjects: projects, design });
  await configure(page);
  await create(page);
  await chooseQuick(page, 'Run Mode', 'Design Run');
  await expect(quickField(page, 'Run Mode')).toHaveText('Design Run');
  await expect(quickField(page, 'Design')).toHaveText('—');
  return activePty(page);
}
async function bind(page, project = 'Exact', service = 'web-app-ui') {
  await chooseQuick(page, 'Project / Target', project);
  await expect(quickField(page, 'Project / Target')).toContainText(project);
  await chooseQuick(page, 'Design', service);
  await expect(quickField(page, 'Design')).toContainText(service);
}
const requests = (page, id) => page.evaluate(id => window.__nativeFixture.sessions.get(id).run.requests, id);
const outcome = (page, id, value) => page.evaluate(({ id, value }) => {
  window.__nativeFixture.sessions.get(id).design.outcome = value;
}, { id, value });

test('Single Entry keeps an unbound Design message in its new tab', async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true, quick: true, brief: true,
    runResult: 'pending', workMode: 'succeeded', design: {} });
  await configure(page);
  await chooseQuick(page, 'Run Mode', 'Design Run');
  await chooseQuick(page, 'Project / Target', 'Exact');
  await send(page, 'Start with typography');
  await expect(quickField(page, 'Design')).toHaveText('—');
  await expect(input(page)).toHaveValue('Start with typography');
  await expect(page.locator('.xterm-rows')).not.toContainText('Advisor response');
  await chooseQuick(page, 'Design', 'web-app-ui');
  await input(page).press('Enter');
  await expect(page.locator('.xterm-rows')).toContainText('Advisor response');
});

test('Design commands and invocation work without work.submit or recovery families', async ({ page }) => {
  const id = await open(page, { noSubmit: true });
  await bind(page);
  await send(page, '/brief');
  await expect(page.locator('.xterm-rows')).toContainText('Advisor brief');
  await send(page, '/run');
  await expect(quickField(page, 'Design')).toContainText('Existing');
  await send(page, '/resume');
  await expect(page.locator('.xterm-rows')).toContainText('Resumed registration');
  expect(await page.evaluate(id => window.__nativeFixture.sessions.get(id).feature.requests
    .filter(request => request.operation === 'work.submit'), id)).toEqual([]);
});

test('Design Run selects a project and domain, discusses and registers through Run', async ({ page }) => {
  const id = await open(page);
  await quickField(page, 'Design').click();
  await expect(quickMenu(page)).toContainText('registered project');
  await page.keyboard.press('Escape');
  await bind(page);
  await expect(quickField(page, 'Design')).toContainText('New');
  await display(page, 'run-mode');
  await expect(domain(page, 'design-run').locator('.runner-row')).toHaveCount(1);
  await send(page, 'Keep it simple');
  await expect(page.locator('.xterm-rows')).toContainText('Advisor response');
  for (let index = 1; index <= 2; index++) {
    await send(page, '/brief');
    await expect.poll(() => page.evaluate(() => window.__nativeFixture.commands.filter(c => c.command === '/brief').length)).toBe(index);
  }
  await expect(page.locator('.xterm-rows')).toContainText('Advisor brief');
  await send(page, '/run');
  await expect(quickField(page, 'Design')).toContainText('Existing');
  await quickField(page, 'Design').click();
  await expect(quickMenu(page)).toContainText('Published');
  await expect(quickMenu(page)).toContainText('project-rev');
  await expect(quickMenu(page)).toContainText('concept.json');
  await page.keyboard.press('Escape');
  await outcome(page, id, 'unchanged');
  await send(page, '/run  keep  spacing');
  await expect.poll(async () => (await requests(page, id)).filter(r => r.operation === 'run.invoke')).toEqual([
    { operation: 'run.invoke', api_version: 1 }, { operation: 'run.invoke', api_version: 1, text: ' keep  spacing' }]);
  await quickField(page, 'Design').click();
  await expect(quickMenu(page)).toContainText('Unchanged');
});

test('Design Run keeps domain IDs and reference evidence and routes resume as a command', async ({ page }) => {
  const drift = ['changed', 'missing', 'unsupported'].map(status => ({ path: status + '.png', purpose: 'spacing',
    expected: 'a'.repeat(64), observed: status === 'changed' ? 'b'.repeat(64) : null, status }));
  const id = await open(page, { drift }, ['Second']);
  await bind(page, 'Second', 'editor-layout');
  await expect(quickField(page, 'Design')).toContainText('Existing');
  await quickField(page, 'Design').click();
  for (const item of [...drift.map(d => d.path), 'spacing', 'a'.repeat(64), 'b'.repeat(64), '/run reference accept'])
    await expect(quickMenu(page)).toContainText(item);
  await page.keyboard.press('Escape');
  await outcome(page, id, 'decision');
  await send(page, '/run reference accept changed.png');
  await expect.poll(async () => (await requests(page, id)).length).toBeGreaterThan(0);
  await quickField(page, 'Design').click();
  await expect(quickMenu(page)).toContainText('Decision required');
  await page.keyboard.press('Escape');
  await send(page, '/resume');
  await expect(page.locator('.xterm-rows')).toContainText('Resumed registration');
  await quickField(page, 'Design').click();
  await expect(quickMenu(page)).toContainText('resumed-rev');
  expect((await requests(page, id)).filter(r => r.operation === 'run.invoke')).toHaveLength(1);
});

test('Design Run rejects duplicate registration and permits correction after interruption', async ({ page }) => {
  const id = await open(page);
  await bind(page);
  await outcome(page, id, 'pending');
  await send(page, '/run restart');
  await expect.poll(async () => (await requests(page, id)).some(r => r.operation === 'run.status')).toBe(true);
  await send(page, '/run restart');
  await expect(input(page)).toHaveValue('/run restart');
  expect((await requests(page, id)).filter(r => r.operation === 'run.invoke')).toHaveLength(1);
  await page.evaluate(id => {
    const session = window.__nativeFixture.sessions.get(id);
    session.design.outcome = 'CANCELLED';
    session.run.mode = 'pending';
  }, id);
  await outcome(page, id, 'published');
  await send(page, '/run reference replace sample => new');
  await expect(quickField(page, 'Design')).toContainText('Existing');
  await send(page, '/run reference remove new');
  await expect.poll(async () => (await requests(page, id)).filter(r => r.operation === 'run.invoke').map(r => r.text))
    .toEqual(['restart', 'reference replace sample => new', 'reference remove new']);
});

test('Design Run discovery diagnostics, retry, invalid selection and cancellation', async ({ page }) => {
  const id = await open(page);
  await chooseQuick(page, 'Project / Target', 'Exact');
  for (const error of ['Configure Design Knowledge Library in /settings', 'No supported domains']) {
    await page.evaluate(({ id, error }) => { window.__nativeFixture.sessions.get(id).design.error = error; }, { id, error });
    await quickField(page, 'Design').click();
    await expect(quickMenu(page)).toContainText('DESIGN_RUN_REJECTED');
    await expect(page.locator('.xterm-rows')).toContainText(error);
    await page.keyboard.press('Escape');
  }
  await page.evaluate(id => { window.__nativeFixture.sessions.get(id).design.error = ''; }, id);
  await quickField(page, 'Design').click();
  await expect(quickMenu(page)).toContainText('web-app-ui');
  await page.keyboard.press('Escape');
  await expect(quickField(page, 'Design')).toHaveText('—');
  await send(page, '/domain invalid');
  await expect(page.locator('.xterm-rows')).toContainText('Unsupported /domain invalid');
  await chooseQuick(page, 'Design', 'web-app-ui');
  await expect(quickField(page, 'Design')).toContainText('New');
});

test('Design placement, delayed discovery and restored tabs keep separate identities', async ({ page }) => {
  const id = await open(page, {}, ['Second']);
  await chooseQuick(page, 'Project / Target', 'Exact');
  await expect(quickField(page, 'Project / Target')).toContainText('Exact');
  await display(page, 'run-mode');
  const group = domain(page, 'design-run');
  const first = await group.locator('.runner-row').getAttribute('data-runner-id');
  await page.evaluate(() => window.__nativeFixture.pauseWrites());
  await quickField(page, 'Design').click();
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.commands.at(-1)?.command)).toBe('/domain');
  await page.keyboard.press('Escape');
  await group.locator('.add-runner').click();
  await expect(group.locator('.runner-row')).toHaveCount(2);
  await page.evaluate(() => window.__nativeFixture.resumeWrites());
  await chooseQuick(page, 'Run Mode', 'Design Run');
  await bind(page, 'Second', 'editor-layout');
  const before = await ids(group);
  await hoverDrop(page, group.locator('.runner-row').last(), group.locator('.runner-row').first(), false);
  await page.mouse.up();
  await expect.poll(() => ids(group)).toEqual([...before].reverse());
  await expect(quickField(page, 'Design')).toContainText('editor-layout');
  await group.locator('[data-runner-id="' + first + '"] .nav-row').first().click();
  await expect(quickField(page, 'Design')).toHaveText('—');
  expect(await activePty(page)).toBe(id);
  await expect(quickField(page, 'Project / Target')).toContainText('Exact');
  await page.reload();
  await expect.poll(() => ids(group)).toEqual([...before].reverse());
});

test('An empty reselected discussion can resume without invoking registration', async ({ page }) => {
  const id = await open(page);
  await bind(page);
  await send(page, '/resume');
  await expect(quickField(page, 'Design')).toContainText('Existing');
  await quickField(page, 'Design').click();
  await expect(quickMenu(page)).toContainText('resumed-rev');
  expect(await requests(page, id)).toEqual([]);
});

test('Design Run reconciles a missed completion without replaying the invocation', async ({ page }) => {
  const id = await open(page);
  await bind(page);
  await outcome(page, id, 'pending');
  await send(page, '/run register');
  const statuses = async () => (await requests(page, id)).filter(r => r.operation === 'run.status');
  await expect.poll(statuses).toHaveLength(1);
  await page.evaluate(async id => {
    const f = window.__nativeFixture;
    const session = f.sessions.get(id);
    session.subscription = null;
    await f.publish(id);
    session.design.outcome = 'published';
    session.subscription = 2;
    await f.publish(id);
  }, id);
  await expect.poll(statuses).toHaveLength(2);
  expect((await requests(page, id)).filter(r => r.operation === 'run.invoke')).toHaveLength(1);
  await expect(quickField(page, 'Design')).toContainText('Existing');
  await quickField(page, 'Design').click();
  await expect(quickMenu(page)).toContainText('project-rev');
});
