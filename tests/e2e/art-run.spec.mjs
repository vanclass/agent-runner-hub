import { test, expect, useRunnerTestSettings, transport, configure, launchProduct, create, activePty } from './runner-test-setup.mjs';
import { chooseQuick, quickField, quickMenu } from './quick-settings-actions.mjs';

useRunnerTestSettings();
const input = page => page.locator('textarea[data-instruction]');
async function send(page, text) {
  await input(page).fill(text);
  await input(page).press('Enter');
}
async function open(page, projects = [], single = false) {
  await transport(page, undefined, { auto: true, work: true, quick: true, brief: true,
    runResult: 'pending', workMode: 'succeeded', extraTargetProjects: projects, design: {} });
  await configure(page);
  await launchProduct(page, 'art-run');
  await expect(quickField(page, 'Project / Target')).toContainText('Exact');
  if (single) await send(page, 'Preserve controls');
  await expect(quickField(page, 'Design')).toHaveText('—');
  return activePty(page);
}
async function concepts(page, id) {
  await page.evaluate(id => {
    const { design, control } = window.__nativeFixture.sessions.get(id);
    const command = design.command.bind(design);
    design.command = result => {
      command(result);
      const art = control.observation.art_run;
      if (result.stage === 'domain') {
        result.subjects.push(...['web-app-ui', 'web-app-ui main', 'web-app-ui minigame',
          'web-app-ui  bad', 'web-app-ui invalid\n/run'].map(id => ({ id, registered: true })));
      } else if (result.command.startsWith('/subject web-app-ui')) {
        const ids = result.command.split(' ').slice(2);
        art.concepts = ids.length ? ids.sort() : ['main', 'minigame'];
        art.reference_integrity = art.concepts.map(concept_id => ({ concept_id, path: 'ref.png',
          purpose: 'mood', expected: 'original', observed: 'changed', status: 'changed' }));
      }
    };
  }, id);
}

for (const combined of [false, true]) test('Art restart restores ' + (combined ? 'combined correction' : 'individual inspection'),
  async ({ page }) => {
    const { tabAction } = await import('./runner-tab-actions.mjs');
    const id = await open(page);
    await concepts(page, id);
    const field = quickField(page, 'Design'), menu = quickMenu(page);
    await field.click();
    if (combined) {
      for (const name of ['main', 'minigame']) await menu.getByRole('checkbox', { name, exact: true }).check();
      await menu.getByRole('button', { name: 'Select concepts' }).click();
    } else await menu.locator('[value="web-app-ui minigame"]').click();
    const operation = combined ? 'inspect-with-correction' : 'inspect';
    await menu.locator('[value="' + operation + '"]').click();
    const label = combined ? 'Full inspection and correction' : 'Full inspection';
    await expect(field).toContainText(label);
    const before = await field.getAttribute('title');
    await tabAction(page.locator('.runner-row.active'), 'ready');
    await expect.poll(() => activePty(page)).not.toBe(id);
    await expect(field).toContainText(label);
    await expect(field).toHaveAttribute('title', before.replace('⚠ · ', ''));
    expect(await page.evaluate(id => window.__nativeFixture.commands.filter(c => c.id === id)
      .map(c => c.command), await activePty(page))).toEqual(['/subject product Exact',
      '/subject web-app-ui ' + (combined ? 'main minigame' : 'minigame'), '/subject ' + operation]);
  });

async function select(page, correction = false) {
  await quickField(page, 'Design').click();
  await expect(quickMenu(page)).toContainText('Restore service');
  await expect(quickMenu(page).locator('button[value="draft"],button[value="retired"]')).toHaveCount(0);
  await chooseQuick(page, 'Design', 'Store UI');
  const label = correction ? 'Full inspection and correction' : 'Full inspection';
  await expect(quickMenu(page).getByRole('button', { name: label, exact: true })).toBeVisible();
  await chooseQuick(page, 'Design', label);
  await expect(quickField(page, 'Design')).toContainText(label);
}
for (const selection of ['', ' main', ' minigame', ' main minigame']) {
  test('Art concept choice · web-app-ui' + selection, async ({ page }) => {
    const id = await open(page);
    await concepts(page, id);
    await quickField(page, 'Design').click();
    const menu = quickMenu(page);
    await expect(menu.locator('button[value="web-app-ui minigame"]')).toBeVisible();
    await expect(menu.locator('button[value="shop"]')).toBeVisible();
    await expect(menu.locator('button[value*="invalid"]')).toHaveCount(0);
    if (selection === ' main minigame') {
      for (const name of ['main', 'minigame']) await menu.getByRole('checkbox', { name, exact: true }).check();
      await menu.getByRole('button', { name: 'Select concepts' }).click();
    } else await menu.locator('button[value="web-app-ui' + selection + '"]').click();
    await expect(menu).toContainText('Full inspection');
    await expect(menu).toContainText('ref.png');
    await chooseQuick(page, 'Design', 'Full inspection');
    const expected = selection.trim().split(' ').join(' + ') || 'main + minigame';
    await expect(quickField(page, 'Design')).toHaveAttribute('title', new RegExp(expected.replace('+', '\\+')));
    await expect(quickField(page, 'Design')).toContainText(expected.includes('+') ? 'main +1' : expected);
    expect(await page.evaluate(() => window.__nativeFixture.commands.map(c => c.command)))
      .toContain('/subject web-app-ui' + selection);
    await quickField(page, 'Design').click();
    await expect(menu).not.toContainText('Refresh choices');
    await menu.locator('[value="inspect"]').click();
    await expect(quickField(page, 'Design')).toBeFocused();
    await chooseQuick(page, 'Design', 'Full inspection and correction');
    await expect(quickField(page, 'Design')).toContainText('Full inspection and correction');
    expect(await page.evaluate(() => window.__nativeFixture.commands.map(c => c.command)
      .filter(text => text === '/subject --list' || text.startsWith('/subject inspect'))))
      .toEqual(['/subject --list', '/subject --list', '/subject inspect', '/subject inspect-with-correction']);
  });
}

const requests = (page, id) => page.evaluate(id => window.__nativeFixture.sessions.get(id).run.requests, id);
const result = (page, id, art, owner) => page.evaluate(({ id, art, owner }) => {
  Object.assign(window.__nativeFixture.sessions.get(id).design, { owner, art: {
    workload_id: 'survey', pending: null, completed: ['header'], result_path: 'report.json', ...art } });
}, { id, art, owner });

test('Art recovery and result association stay with the selected concept', async ({ page }) => {
  const id = await open(page);
  await concepts(page, id);
  await quickField(page, 'Design').click();
  await quickMenu(page).locator('button[value="web-app-ui main"]').click();
  await chooseQuick(page, 'Design', 'Full inspection and correction');
  const select = name => page.evaluate(async ({ id, name }) => {
    const f = window.__nativeFixture;
    f.sessions.get(id).control.observation.art_run.concepts = [name];
    await f.publish(id);
  }, { id, name });
  await page.evaluate(id => window.__nativeFixture.sessions.get(id).run.mode = 'lost-admission', id);
  await send(page, '/run');
  await expect.poll(() => requests(page, id)).toHaveLength(1);
  await select('minigame');
  await send(page, '/resume');
  await expect(page.getByRole('button', { name: /Runner input ownership changed/ })).toBeVisible();
  expect(await page.evaluate(() => window.__nativeFixture.commands.some(c => c.command === '/resume'))).toBe(false);
  await expect(quickField(page, 'Design')).toContainText('minigame');
  await select('main');
  await result(page, id, { concepts: ['minigame'], outcome: 'corrected', correction: 'corrected',
    publication_revision: 'wrong-revision' });
  await send(page, '/resume');
  await quickField(page, 'Design').click();
  await expect(quickMenu(page)).not.toContainText('wrong-revision');
  await assertRecovery(page, id, select);
});

async function assertRecovery(page, id, select) {
  await page.keyboard.press('Escape');
  await result(page, id, { concepts: ['main'], related_concepts: ['minigame'],
    outcome: 'corrected', correction: 'corrected', publication_revision: 'right-revision' });
  await send(page, '/resume');
  await quickField(page, 'Design').click();
  await expect(quickMenu(page)).toContainText('Published · right-revision');
  await expect(quickMenu(page)).toContainText('Related concepts · minigame');
  await select('minigame');
  await expect(quickField(page, 'Design')).toContainText('minigame');
  await expect(quickMenu(page)).not.toContainText('right-revision');
  expect((await requests(page, id)).map(r => r.operation)).toEqual(['run.invoke']);
  expect(await page.evaluate(() => window.__nativeFixture.commands.filter(c => c.command === '/resume'))).toHaveLength(2);
}

test('Art retains instructions until operation selection without starting inspection', async ({ page }) => {
  const id = await open(page, [], true);
  const instructions = () => page.evaluate(() => window.__nativeFixture.deliveredSets.map(r => r.instruction));
  await expect(quickMenu(page)).toBeVisible();
  await expect(input(page)).toHaveValue('Preserve controls');
  expect(await instructions()).toEqual([]);
  await page.keyboard.press('Escape');
  await select(page);
  await input(page).press('Enter');
  await expect.poll(instructions).toEqual(['Preserve controls']);
  await send(page, 'Discuss the selection');
  await expect.poll(instructions).toEqual(['Preserve controls', 'Discuss the selection']);
  await expect(page.locator('.xterm-rows')).toContainText('Advisor response');
  await send(page, '/brief');
  await expect(page.locator('.xterm-rows')).toContainText('Advisor brief');
  expect(await requests(page, id)).toEqual([]);
  await send(page, '/run  keep checkout');
  await expect.poll(async () => (await requests(page, id)).length).toBe(2);
  const [invoke, status] = await requests(page, id);
  expect(invoke).toEqual({ operation: 'run.invoke', api_version: 1, text: ' keep checkout' });
  expect(status).toEqual({ operation: 'run.status', api_version: 1, invocation_request_id: 8001 });
  await quickField(page, 'Design').click();
  await expect(quickMenu(page)).toContainText('dispatching');
  await page.keyboard.press('Escape');
  await result(page, id, { inspection: 'inspected', outcome: 'inspected' });
  await send(page, '/resume');
  await quickField(page, 'Design').click();
  await expect(quickMenu(page)).toContainText('report.json');
  expect((await requests(page, id)).filter(item => item.operation === 'run.invoke')).toHaveLength(1);
});

test('Active Art checkpoints show progress until the original invocation settles', async ({ page }) => {
  const id = await open(page);
  await select(page, true);
  await send(page, '/run');
  await expect.poll(() => requests(page, id)).toHaveLength(2);
  await quickField(page, 'Design').click();
  for (const pending of ['inventory', 'orders-ui', 'publication']) {
    await page.evaluate(async ({ id, pending }) => {
      const f = window.__nativeFixture;
      Object.assign(f.sessions.get(id).control.observation.art_run, { workload_id: 'survey', pending });
      await f.publish(id);
    }, { id, pending });
    await expect(quickMenu(page)).toContainText(pending);
    await expect(quickMenu(page)).not.toContainText('/resume');
  }
  await result(page, id, { inspection: 'inspected', correction: 'corrected',
    outcome: 'corrected', publication_revision: 'published-sha' });
  await page.evaluate(id => window.__nativeFixture.sessions.get(id).run.publish(), id);
  await expect(quickMenu(page)).toContainText('Published · published-sha');
  expect((await requests(page, id)).filter(r => r.operation === 'run.invoke')).toHaveLength(1);
});

test('Art Run reconciles the same receipt on reconnect without sending another instruction', async ({ page }) => {
  const id = await open(page);
  await select(page);
  await send(page, '/run');
  await expect.poll(async () => (await requests(page, id)).length).toBe(2);
  await result(page, id, { inspection: 'inspected', outcome: 'inspected' });
  await page.evaluate(async id => {
    const f = window.__nativeFixture;
    const { control } = f.sessions.get(id);
    control.features.generation++;
    control.presentationGeneration++;
    await f.publish(id);
  }, id);
  await quickField(page, 'Design').click();
  await expect(quickMenu(page)).toContainText('report.json');
  const [invoke, status, ...later] = await requests(page, id);
  expect(invoke.operation).toBe('run.invoke');
  expect(later).toEqual([status]);
});

test('Lost Art status keeps the receipt and reconciles publication without replay', async ({ page }) => {
  const id = await open(page);
  await select(page, true);
  await page.evaluate(id => {
    const { run } = window.__nativeFixture.sessions.get(id);
    const submit = run.submit.bind(run);
    run.submit = async request => {
      const admission = await submit(request);
      if (request.operation === 'run.status' && run.requests.length === 2) throw new Error('status transport lost');
      return admission;
    };
  }, id);
  await send(page, '/run');
  await quickField(page, 'Design').click();
  await expect(quickMenu(page)).toContainText('status transport lost');
  await expect(quickMenu(page)).not.toContainText('/resume');
  await expect(quickMenu(page)).not.toContainText('Published');
  await page.keyboard.press('Escape');
  await result(page, id, { outcome: 'corrected', correction: 'corrected', publication_revision: 'original' });
  await send(page, '/resume');
  await quickField(page, 'Design').click();
  await expect(quickMenu(page)).toContainText('Published · original');
  const [invoke, status, ...later] = await requests(page, id);
  expect(invoke.operation).toBe('run.invoke');
  expect(later).toEqual([status]);
  expect(await page.evaluate(() => window.__nativeFixture.commands.some(c => c.command === '/resume'))).toBe(false);
});

test('Surveyor and repeated Artist turns do not announce overall completion', async ({ page }) => {
  const { exportTransport } = await import('./work-notification-fixture.mjs');
  await exportTransport(page, transport);
  await page.addInitScript(() => localStorage.setItem('agent-runner-hub.preferences.v1', JSON.stringify({
    version: 1, language: 'en', theme: 'light', singleEntry: {}, desktopWorkPopups: true,
  })));
  await configure(page);
  await create(page);
  const id = await activePty(page);
  await expect.poll(() => page.evaluate(id => window.__nativeFixture.sessions.get(id).feature.requests
    .some(request => request.operation === 'work.list'), id)).toBe(true);
  await page.evaluate(async id => {
    const { terminalWork } = await import('/tests/fixtures/work.ts');
    for (const [i, role_id] of ['art_surveyor', 'artist', 'artist', 'design_advisor'].entries()) {
      const work = terminalWork(i + 1, i + 1, { run_mode: 'art-run', state: 'succeeded',
        terminal: true, outcome: 'succeeded', owner: 'subagent_settlement',
        work_id: { kind: 'subagent_turn', id: 'inspection', role_id,
          workload_name: 'inspection_1', original_session_id: 'original' } });
      window.__nativeFixture.notify(id, 'work.changed', { change: 'updated', work });
    }
  }, id);
  await expect.poll(() => page.evaluate(() => window.exportFixture.cards.map(c => c.heading)))
    .toEqual(['Work Completed']);
});

test('Art history renders separate retries, usage and one committed completion', async ({ page }) => {
  await transport(page);
  await page.goto('/');
  const restored = await page.evaluate(async () => {
    const { selector } = await import('/src/hub/runnerPageStream.ts');
    const { readHistory } = await import('/src/hub/runnerPageHistory.ts');
    const key = selector({ run_mode: 'art-run', workload_name: 'inspection_1', role_id: 'artist',
      subagent_run_id: 'inspection', original_session_id: 'original', invocation_id: 'second' });
    const lines = ['Art Surveyor · started', 'Artist · retry', 'Artist · 125 tokens', 'Inspection complete'];
    return readHistory(key, async cursor => ({
      state: 'accepted', phase: 'completed', reply: {
        next_cursor: cursor ? '' : 'second', coverage: 'observed',
        items: (cursor ? [2, 3] : [0, 1]).map(index => ({
          sequence: index + 1, kind: index === 3 ? 'completion' : 'agent_message',
          text: lines[index], style: '', final_fragment: true, terminate_line: true,
        })),
      },
    }));
  });
  expect(restored.incomplete).toBe(false);
  expect(restored.text.trim().split('\r\n')).toEqual([
    'Art Surveyor · started', 'Artist · retry', 'Artist · 125 tokens', 'Inspection complete']);
});

test('Art selection follows Shared and an empty project', async ({ page }) => {
  await open(page, ['Shared', 'Empty']);
  await select(page);
  await chooseQuick(page, 'Project / Target', 'Shared');
  await expect(quickField(page, 'Design')).toHaveText('—');
  await select(page, true);
  await chooseQuick(page, 'Project / Target', 'Empty');
  await quickField(page, 'Design').click();
  await expect(quickMenu(page)).toContainText('ART_RUN_FAILED');
  await expect(page.locator('.xterm-rows')).toContainText('No registered design concepts');
});

test('Unknown Art admission allows only explicit recovery with the original selection', async ({ page }) => {
  const id = await open(page);
  await select(page, true);
  await page.evaluate(id => { window.__nativeFixture.sessions.get(id).run.mode = 'lost-admission'; }, id);
  await send(page, '/run');
  await quickField(page, 'Design').click();
  await expect(quickMenu(page)).toContainText('Run admission receipt lost');
  await page.keyboard.press('Escape');
  await send(page, '/run');
  await expect(input(page)).toHaveValue('/run');
  await send(page, '/resume new text');
  await expect(input(page)).toHaveValue('/resume new text');
  await result(page, id, { outcome: 'compliant', inspection: 'inspected', correction: 'compliant' });
  await send(page, '/resume');
  await expect(input(page)).toHaveValue('');
  await quickField(page, 'Design').click();
  await expect(quickMenu(page)).toContainText('compliant');
  expect((await requests(page, id)).map(r => r.operation)).toEqual(['run.invoke']);
  expect(await page.evaluate(() => window.__nativeFixture.commands.map(c => c.command)
    .filter(text => text.startsWith('/resume')))).toEqual(['/resume']);
});

for (const outcome of ['compliant', 'corrected', 'partial', 'interrupted']) {
  test('Art correction · ' + outcome, async ({ page }) => {
    const id = await open(page);
    await select(page, true);
    const interrupted = outcome === 'interrupted';
    await result(page, id, { inspection: 'inspected', correction: interrupted ? 'corrected' : outcome,
      pending: interrupted ? 'publication' : null, publication_revision: outcome === 'corrected' ? 'published-sha' : null,
      outcome: interrupted ? null : outcome }, interrupted ? 'REJECTED' : 'SUCCESS');
    await send(page, '/run');
    await quickField(page, 'Design').click();
    await expect(quickMenu(page)).toContainText('report.json');
    await expect(quickMenu(page)).toContainText(interrupted ? 'Publication unconfirmed' : outcome);
    if (interrupted) await expect(quickMenu(page)).toContainText('publication · /resume');
    if (outcome === 'corrected') await expect(quickMenu(page)).toContainText('Published · published-sha');
    else await expect(quickMenu(page)).not.toContainText('Published');
  });
}
