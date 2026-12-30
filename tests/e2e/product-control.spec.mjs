import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import path from 'node:path';
import { test, expect, useRunnerTestSettings, transport, configure, launchProduct, activePty } from './runner-test-setup.mjs';

import { quickField, quickMenu } from './quick-settings-actions.mjs';

useRunnerTestSettings();
const source = process.env.HUB_PRODUCT_RUNNER_SOURCE;

// Only the Product requests and evidence cross the authenticated channel. Shell and PTY are simulated.
async function connect(page, mode, scenario, exercise) {
  const child = spawn('python', ['-B', '-X', 'utf8', path.resolve('tests/fixtures/product-control.py'), mode, scenario], {
    cwd: source, windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'],
    env: { ...process.env, PYTHONPATH: [path.join(source, 'src'), source].join(path.delimiter) },
  });
  const closed = once(child, 'close');
  const replies = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const read = async () => JSON.parse((await replies.next()).value);
  const requests = [];
  try {
    const initial = await read();
    await page.exposeFunction('productRequest', async request => {
      if (request.operation !== 'run.status') requests.push(request);
      child.stdin.write(JSON.stringify(request) + '\n');
      const reply = await read();
      if (request.operation === 'command') console.log(request.command, reply.result.owner_status,
        reply.result.stage, reply.result.failure_code, reply.subject?.domain, reply.subject?.concepts);
      return reply;
    });
    await exercise(initial, requests);
  } finally {
    child.stdin.end();
    expect((await closed)[0]).toBe(0);
  }
}

async function selectSubject(page, choice, requests) {
  const field = quickField(page, 'Design'), menu = quickMenu(page);
  await field.click();
  const domain = 'web-app-ui', selected = choice === 'design' ? 'minigame' : choice;
  if (selected.includes(' ')) {
    for (const name of selected.split(' ')) await menu.getByRole('checkbox', { name, exact: true }).check({ timeout: 65000 });
    await menu.getByRole('button', { name: 'Select concepts' }).click();
  } else await menu.locator('button[value="' + [domain, selected].filter(Boolean).join(' ') + '"]').click({ timeout: 65000 });
  if (choice !== 'design') await menu.locator('button[value="inspect"]').click({ timeout: 180000 });
  else {
    await expect(menu.getByRole('alert')).toContainText('web-app-ui · minigame', { timeout: 65000 });
    await expect(field).toHaveText('—');
    await menu.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(menu.locator('[value="web-app-ui minigame"]')).toBeFocused({ timeout: 65000 });
    await menu.locator('[value="web-app-ui minigame"]').click({ timeout: 65000 });
    await expect(menu.getByRole('alert')).toBeVisible({ timeout: 65000 });
    await page.keyboard.press('Escape');
    await expect(field).toBeFocused({ timeout: 65000 });
    await expect(field).toHaveText('—');
    await field.click();
    await menu.locator('[value="web-app-ui minigame"]').click();
    await menu.getByRole('button', { name: /Modify existing concept|기존 컨셉 수정/ }).click({ timeout: 65000 });
  }
  await expect(field).toHaveAttribute('title', new RegExp((selected || 'main minigame').replace(' ', ' \\+ ')), { timeout: 65000 });
  await expect(page.locator('.runner-row.active .nav-row')).toHaveAttribute('title',
    choice === 'design' ? /Modify existing concept/ : /Full inspection/, { timeout: 65000 });
  if (choice === 'design') {
    await field.click();
    const add = menu.locator('details').filter({ hasText: domain });
    await add.locator('summary').click({ timeout: 65000 });
    await add.getByRole('textbox').fill('shop');
    await add.getByRole('combobox').selectOption('main');
    await add.getByRole('button').click();
    await expect(field).toContainText('shop · New', { timeout: 65000 });
    await field.click();
    await expect(menu).toContainText('Inherit from · main');
    await expect(menu.locator('button[value="web-app-ui main"]')).toBeVisible({ timeout: 65000 });
    await page.keyboard.press('Escape');
  }
  if (choice === 'design') expect(requests.filter(r => r.action).map(r => r.action)).toEqual(['back', 'cancel', 'select']);
  expect(requests.filter(r => r.command).map(r => r.command)).toEqual(['/subject --list', ['/subject', domain, selected].filter(Boolean).join(' '),
    ...(choice === 'design' ? ['/subject web-app-ui minigame', '/subject web-app-ui minigame', '/subject web-app-ui +shop from main']
      : ['/subject --list', '/subject inspect'])]);
}

async function bindSubjects({ id, initial, key }) {
  const fixture = window.__nativeFixture, session = fixture.sessions.get(id);
  const control = session.control;
  control.presentationGeneration++;
  control.runnerSessionId = initial.session;
  control.observation[key] = initial.subject;
  const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
  const features = session.feature.features;
  features.interaction = { version: 1, operations: ['interaction.observe', 'interaction.respond'] };
  let next = 5000;
  native.invoke = async (method, args, ...rest) => {
    if (method === 'runner_feature' && args.id === id && args.request.feature === 'interaction') {
      const request = args.request.request;
      const { input, result, subject } = await window.productRequest(request);
      features.results.push({ id: ++next, feature: 'interaction', operation: request.operation,
        state: input.status, phase: 'completed', admission: 'queued', reply: input });
      if (result) {
        control.observation[key] = subject;
        Object.assign(control.results[0], result, { state: result.status, ownerStatus: result.owner_status });
      }
      await fixture.publish(id);
      return { state: 'submitted', id: next, generation: features.generation };
    }
    if (method !== 'runner_command' || args.id !== id) return invoke(method, args, ...rest);
    const row = { command: args.command };
    const { result, subject } = await window.productRequest({ operation: 'command', command: row.command });
    if (subject) control.observation[key] = subject;
    Object.assign(row, result, { id: result.request_id, state: result.status,
      ownerStatus: result.owner_status, code: result.failure_code });
    control.results = [row];
    await fixture.publish(id);
    return { state: 'submitted', id: row.id, generation: control.features.generation };
  };
  await fixture.publish(id);
}

async function bind({ id, initial, key }) {
  const fixture = window.__nativeFixture, session = fixture.sessions.get(id);
  const { feature, control, run } = session;
  control.presentationGeneration++;
  control.runnerSessionId = initial.session;
  control.observation[key] = initial.subject;
  feature.features.work = initial.capability;
  const submit = feature.submit.bind(feature);
  const send = async (name, request) => {
    const { id, status, changes, subject, ...reply } = await window.productRequest(request);
    feature.features.results.push({ id, feature: name, operation: request.operation, state: status,
      phase: 'completed', admission: 'queued', reply });
    if (changes) {
      session.final = changes.pop();
      session.advisor = changes.find(work => work.terminal);
      for (const work of changes) feature.push(work, 'updated');
      session.retained = subject;
    } else if (request.operation === 'run.invoke') session.runStatus = status;
    return { state: 'submitted', id, generation: feature.features.generation };
  };
  feature.submit = request => request.operation === 'work.submit' ? send('work', request) : submit(request);
  run.submit = request => send('run', request);
  await fixture.publish(id);
}

for (const choice of ['main', 'minigame', 'main minigame', '', 'design', 'history']) {
  test('authenticated concept selection · ' + (choice || 'domain'), async ({ page }) => {
    test.skip(!source, 'Set HUB_PRODUCT_RUNNER_SOURCE to the local Runner test checkout');
    test.setTimeout(600000);
    const history = choice === 'history';
    const mode = history || choice === 'design' ? 'design-run' : 'art-run';
    await connect(page, mode, history ? 'history' : 'concepts', async (initial, requests) => {
      const key = mode.replace('-', '_'), product = initial.subject.target.project;
      await transport(page, undefined, { auto: true, work: true, quick: true, brief: true, design: {},
        runResult: 'pending', extraTargetProjects: [product] });
      await configure(page);
      await launchProduct(page, mode, product);
      const id = await activePty(page);
      await expect.poll(() => page.evaluate(id => window.__nativeFixture.sessions.get(id).design?.binding?.project, id))
        .toBe(product);
      await page.evaluate(bindSubjects, { id, initial, key });
      if (history) {
        const menu = quickMenu(page), field = quickField(page, 'Design');
        const check = expect.configure({ timeout: 65000 });
        await field.click();
        await menu.getByRole('button', { name: 'Change design operation' }).click({ timeout: 65000 });
        await check(menu.getByRole('alert')).toContainText(/Changing the operation starts|설계 방식을 변경/);
        await menu.getByRole('button', { name: 'Back', exact: true }).click();
        await menu.locator('[value="web-app-ui minigame"]').click({ timeout: 65000 });
        await check(menu.getByRole('alert')).toContainText(/Reopen the previous discussion|이전 대화/);
        await menu.getByRole('button', { name: 'Cancel', exact: true }).click();
        await check(menu.getByRole('alert')).toHaveCount(0);
        await check(field).toContainText('main');
        expect(await page.evaluate(id => window.__nativeFixture.sessions.get(id).control.observation.design_run,
          id)).toMatchObject({ concept_id: 'main', operation: 'modify', discussion_run_id: initial.subject.discussion_run_id });
        return;
      }
      await selectSubject(page, choice, requests);
    });
  });
}

for (const mode of ['design-run', 'art-run']) {
  for (const scenario of ['normal', 'processing', 'persistence', 'interrupt']) {
    test(mode + ' authenticated Product ' + scenario, async ({ page }) => {
      test.skip(!source, 'Set HUB_PRODUCT_RUNNER_SOURCE to the local Runner test checkout');
      test.setTimeout(600000);
      await connect(page, mode, scenario, async (initial, requests) => {
        const key = mode.replace('-', '_'), product = initial.subject.target.project;
        await transport(page, undefined, { auto: true, work: true, quick: true, brief: true, design: {},
          runResult: 'pending', extraTargetProjects: [product] });
        await configure(page);
        await launchProduct(page, mode, product);
        const id = await activePty(page);
        await expect.poll(() => page.evaluate(id => window.__nativeFixture.sessions.get(id).design?.binding?.project, id))
          .toBe(product);
        await page.evaluate(bind, { id, initial, key });
        const input = page.locator('textarea[data-instruction]');
        await input.fill('  Keep paper ');
        await input.press('Control+Enter');
        const state = () => page.evaluate(id => window.__nativeFixture.sessions.get(id).final, id);
        await expect.poll(state, { timeout: 240000 }).toBeTruthy();
        expect(requests.map(r => r.operation)).toEqual(['work.submit']);
        const final = await state();
        const advisor = await page.evaluate(id => window.__nativeFixture.sessions.get(id).advisor, id);
        expect(advisor.discussion.state).toBe('pending');
        expect(final.event_id).toBeGreaterThan(advisor.event_id);
        expect(final.execution_id).toBe(advisor.execution_id);
        expect(final.result).toEqual(advisor.result);
        expect(final.outcome).toBe('succeeded');
        const success = scenario === 'normal';
        expect(final.discussion.state).toBe(success ? 'incorporated' : scenario === 'interrupt' ? 'interrupted' : 'failed');
        await page.evaluate(async ({ id, key }) => {
          const f = window.__nativeFixture, s = f.sessions.get(id);
          s.control.observation[key] = s.retained;
          await f.publish(id);
          s.feature.push(s.final, 'updated');
          s.feature.push(s.final, 'updated');
          await f.publish(id);
        }, { id, key });
        if (success) await expect.poll(() => page.evaluate(id => window.__nativeFixture.sessions.get(id).runStatus, id),
          { timeout: 120000 })
          .toBe('accepted');
        await expect(input).toHaveValue('');
        console.log(mode, scenario, final.observation_id, final.event_id, final.discussion.state,
          final.discussion.code, final.discussion.discussion_run_id, requests.map(r => r.operation));
        expect(requests.map(r => r.operation)).toEqual(success ? ['work.submit', 'run.invoke'] : ['work.submit']);
      });
    });
  }
}
