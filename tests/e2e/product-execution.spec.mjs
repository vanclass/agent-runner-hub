import { test, expect, useRunnerTestSettings, transport, configure, launchProduct, activePty } from './runner-test-setup.mjs';
import { quickField, chooseQuick } from './quick-settings-actions.mjs';
import { openTabMenu } from './runner-tab-actions.mjs';
import { drop } from './composer-drop.mjs';
import { chooseAppPreference } from './application-menu.mjs';
import { exportTransport } from './work-notification-fixture.mjs';

useRunnerTestSettings();
const input = page => page.locator('textarea[data-instruction]');
const note = '색상 🌙\n  keep  spacing';
const padded = '  ' + note + '\t ';
const bare = { operation: 'run.invoke', api_version: 1 };

async function crossProducts(page, one, two) {
  await page.evaluate(([one, two]) => {
    const sessions = window.__nativeFixture.sessions;
    const first = sessions.get(one).feature, second = sessions.get(two).feature;
    const foreign = structuredClone(second.work);
    foreign.event_id += 100;
    foreign.submission_request_id = first.work.submission_request_id;
    foreign.observation_id = first.work.observation_id;
    foreign.discussion.state = 'incorporated';
    foreign.discussion.discussion_run_id = first.retainDiscussion();
    first.push(foreign, 'updated');
    first.push({ ...foreign, observation_id: 'api:9999' }, 'updated');
  }, [one, two]);
}

async function settleDiscussion(page, id, result) {
  await page.evaluate(async ({ id, result }) => {
    const f = window.__nativeFixture, { feature, control } = f.sessions.get(id);
    const prior = structuredClone(feature.work);
    const work = feature.work;
    const checkpoint = feature.retainDiscussion();
    if (result === 'replaced') {
      control.presentationGeneration++;
      control.runnerSessionId = 'replacement';
    }
    const view = control.observation;
    if (result === 'changed concept') {
      if (view.run_mode === 'art-run') view.art_run.concepts = ['minigame'];
      else view.design_run.concept_id = 'minigame';
    }
    if (result === 'changed') (view.art_run ?? view.design_run).target.product_id = 'other';
    await f.publish(id);
    const incorporated = !['failed', 'interrupted', 'unknown'].includes(result);
    work.event_id++;
    work.discussion.state = incorporated ? 'incorporated' : result;
    work.discussion.discussion_run_id = incorporated ? result === 'mismatch' ? 'f'.repeat(32) : checkpoint : null;
    for (const item of [work, prior, work]) feature.push(structuredClone(item), 'updated');
    await f.publish(id);
  }, { id, result });
}

async function recoverDiscussion(page, id, checkpoint) {
  await page.evaluate(async ({ id, checkpoint }) => {
    const f = window.__nativeFixture, s = f.sessions.get(id);
    const view = s.control.observation;
    if (checkpoint) {
      s.control.presentationGeneration++;
      s.control.runnerSessionId = 'recovered';
      s.feature.features.results.push({ feature: 'recovery', operation: 'recovery.adopt', id: 9000,
        state: 'accepted', phase: 'completed', reply: { recovery_status: 'recovered', outcome_unknown: false,
          reference: { family: view.run_mode, run_id: checkpoint } } });
    }
    (view.art_run ?? view.design_run).discussion_run_id = checkpoint;
    await f.publish(id);
  }, { id, checkpoint });
}

async function checkDiscussionExports(page, id, workload) {
  for (let count = 1; count <= 3; count++) {
    if (count === 2) {
      await input(page).fill('Continue');
      await input(page).press('Enter');
      await expect.poll(async () => (await deliveries(page, id)).work.length).toBe(2);
    }
    if (count === 3) await recoverDiscussion(page, id, workload.run_id);
    const menu = await openTabMenu(page.locator('.runner-row.active'));
    const action = menu.locator('[data-context-item="export"]');
    await expect(action).toContainText(workload.run_id);
    await action.click();
    const exports = () => page.evaluate(() => window.exportFixture.requests.filter(r => r.method === 'export.start'));
    await expect.poll(exports).toHaveLength(count);
    expect((await exports()).at(-1).params.workload).toEqual(workload);
  }
  // Runner withholds the checkpoint during turns and after some failures. The stored discussion stays exportable.
  await recoverDiscussion(page, id, null);
  await page.evaluate(async id => {
    const f = window.__nativeFixture;
    Object.assign(f.sessions.get(id).control, { state: 'disconnected', detail: 'Runner control frame exceeded v1 limit' });
    await f.publish(id);
  }, id);
  const requests = method => page.evaluate(method => window.exportFixture.requests.filter(r => r.method === method).length, method);
  const choose = async () => {
    const menu = await openTabMenu(page.locator('.runner-row.active'));
    const action = menu.locator('[data-context-item="export"]');
    await expect(action).toContainText(workload.run_id);
    await action.click();
  };
  await choose();
  await expect.poll(() => requests('export.start')).toBe(4);
  // Incomplete inventory cannot establish deletion. Complete inventory can.
  for (const complete of [false, true]) {
    await page.evaluate(complete => Object.assign(window.exportFixture, { inventory: [], complete }), complete);
    const before = await requests('inventory');
    await choose();
    await expect.poll(() => requests('inventory')).toBe(before + 1);
  }
  await expect.poll(async () => {
    const menu = await openTabMenu(page.locator('.runner-row.active'));
    const count = await menu.locator('[data-context-item="export"]').count();
    await page.keyboard.press('Escape');
    return count;
  }).toBe(0);
  expect(await requests('export.start')).toBe(4);
}

async function setup(page) {
  await transport(page, undefined, { auto: true, work: true, quick: true, brief: true,
    runResult: 'pending', workMode: 'succeeded', design: {} });
  await configure(page);
}
async function open(page, mode) {
  await launchProduct(page, mode);
  await expect(quickField(page, 'Design')).toHaveText('—');
  const id = await activePty(page);
  await input(page).fill(note);
  await input(page).press('Control+Enter');
  await expect(input(page)).toHaveValue(note);
  if (mode === 'design-run') await chooseQuick(page, 'Design', 'web-app-ui New');
  else {
    await chooseQuick(page, 'Design', 'Store UI');
    await input(page).press('Control+Enter');
    await expect(input(page)).toHaveValue(note);
    await chooseQuick(page, 'Design', 'Full inspection');
  }
  return id;
}
const deliveries = (page, id) => page.evaluate(id => {
  const f = window.__nativeFixture, s = f.sessions.get(id);
  return { work: f.deliveredSets.filter(item => item.id === id).map(item => [item.instruction, item.ids.length]),
    runs: s.run.requests.filter(item => item.operation === 'run.invoke'), brief: s.briefRequests ?? [] };
}, id);

test('concurrent Products isolate same request numbers and out-of-order evidence', async ({ page }) => {
  await setup(page);
  const start = async product => {
    const id = await open(page, 'design-run');
    await page.evaluate(async ({ id, product }) => {
      const f = window.__nativeFixture, s = f.sessions.get(id);
      s.feature.holdDiscussion = true;
      Object.assign(s.control.observation.design_run.target, { product, product_id: product });
      await f.publish(id);
    }, { id, product });
    await input(page).fill(padded);
    await input(page).press('Control+Enter');
    await expect.poll(() => page.evaluate(id => window.__nativeFixture.sessions.get(id).feature.work?.terminal, id)).toBe(true);
    return id;
  };
  const one = await start('A'), two = await start('B');
  await crossProducts(page, one, two);
  await settleDiscussion(page, one, 'incorporated');
  await expect.poll(async () => (await deliveries(page, one)).runs).toEqual([bare]);
  expect((await deliveries(page, two)).runs).toEqual([]);
  await settleDiscussion(page, two, 'failed');
  expect((await deliveries(page, two)).runs).toEqual([]);
});

for (const mode of ['design-run', 'art-run']) {
  test(mode + ' ordinary discussion without checkpoint support cannot start a separate Run', async ({ page }) => {
    await setup(page);
    const id = await open(page, mode);
    await page.evaluate(async id => {
      const f = window.__nativeFixture;
      delete f.sessions.get(id).feature.features.work.discussion_run_id;
      await f.publish(id);
    }, id);
    await input(page).fill(padded);
    await input(page).press('Control+Enter');
    await expect.poll(() => deliveries(page, id)).toEqual({ work: [[padded, 0]], runs: [], brief: [] });
    await input(page).fill('Next');
    await input(page).press('Enter');
    await expect.poll(() => deliveries(page, id)).toEqual({ work: [[padded, 0], ['Next', 0]], runs: [], brief: [] });
  });

  test(mode + ' exports the discussion through control loss until its deletion is confirmed', async ({ page }) => {
    await exportTransport(page, (page, _, options) => transport(page, undefined,
      { ...options, quick: true, brief: true, runResult: 'pending', workMode: 'succeeded', design: {} }));
    await configure(page);
    const id = await open(page, mode);
    const run_id = 'd'.repeat(32);
    const workload = { kind: mode, identity: 'discussion-' + run_id, target_folder: '', role_id: '', run_id };
    await page.evaluate(({ id, workload }) => {
      const s = window.__nativeFixture.sessions.get(id);
      delete s.feature.features.work.product_discussion;
      window.exportFixture.inventory = [{ workload: { ...workload, identity: 'registration' } }, { workload }];
      window.exportFixture.complete = true;
      window.exportFixture.uniqueOperations = 1;
    }, { id, workload });
    await input(page).fill(padded);
    await input(page).press('Control+Enter');
    await expect.poll(() => deliveries(page, id)).toEqual({ work: [[padded, 0]], runs: [], brief: [] });
    await checkDiscussionExports(page, id, workload);
  });

  test(mode + ' execution takes over a retained discussion even before observation catches up', async ({ page }) => {
    await page.goto('/');
    const result = await page.evaluate(async mode => {
      const { RecentRunnerWork } = await import('/src/hub/RecentRunnerWork.ts');
      const recent = new RecentRunnerWork(), key = mode.replace('-', '_'), id = 'd'.repeat(32);
      const target = { project: 'P', generation: 'g', product: 'A', product_id: 'a' };
      const subject = { target, domain: 'shop', operation: mode === 'design-run' ? 'new' : 'inspect', discussion_run_id: id };
      const observation = { run_mode: mode, [key]: subject, target: { owner: 'Project', binding_state: 'bound', project: 'P' } };
      const control = { sessionId: 'pty', work: { presentedAttempts: [] }, recovery: {}, observationFresh: true,
        snapshot: { observation, runnerSessionId: 'runner', presentationGeneration: 1,
          features: { generation: 1, work: { discussion_run_id: true } } } };
      const read = () => {
        recent.reconcile('tab', control, 'root');
        return recent.eligible('tab')?.selection;
      };
      if (mode === 'art-run') subject.concepts = ['main'];
      else subject.concept_id = 'main';
      const before = read();
      control.typedRun = { designRun: { invocation_request_id: 5, initiation_status: 'started',
        [mode.split('-')[0]]: subject, repository_execution: { requested: true, execution_id: 'e'.repeat(32) } } };
      const evidence = [before, read(), read()];
      delete subject.discussion_run_id;
      if (mode === 'art-run') subject.concepts = ['minigame'];
      else subject.concept_id = 'minigame';
      control.typedRun.designRun = undefined;
      return [...evidence, read()];
    }, mode);
    expect(result).toMatchObject([{ discussionId: 'd'.repeat(32) }, { executionId: 'e'.repeat(32) }, { executionId: 'e'.repeat(32) },
      { executionId: 'e'.repeat(32) }]);
  });

  test(mode + ' recent export resolves the exact inventory selector', async ({ page }) => {
    await exportTransport(page, (page, _, options) => transport(page, undefined,
      { ...options, quick: true, brief: true, runResult: 'pending', workMode: 'succeeded', design: {} }));
    await configure(page);
    const id = await open(page, mode);
    const scope = { kind: mode };
    const workload = { kind: mode, identity: mode === 'art-run' ? 'inspection_1' : 'registration',
      target_folder: mode === 'art-run' ? '' : 'a'.repeat(64), role_id: '', run_id: '1'.repeat(32) };
    await page.evaluate(({ id, workload }) => {
      const session = window.__nativeFixture.sessions.get(id);
      window.exportFixture.inventory = [{ workload: { ...workload, run_id: '2'.repeat(32) } }, { workload }];
      window.exportFixture.complete = true;
      session.design.art = { workload_id: workload.run_id, outcome: 'inspected' };
      const project = session.run.project;
      session.run.project = () => ({ ...project(), repository_execution: { requested: true, execution_id: workload.run_id } });
    }, { id, workload });
    await input(page).press('Control+Enter');
    const menu = await openTabMenu(page.locator('.runner-row.active'));
    const action = menu.locator('[data-context-item="export"]');
    await expect(action).toContainText(workload.run_id);
    await action.click();
    await expect.poll(() => page.evaluate(() => window.exportFixture.requests.filter(r => r.method !== 'operations.get')))
      .toMatchObject([{ method: 'inventory', params: { scope, view: 'export' } },
        { method: 'export.start', params: { scope, workload } }]);
  });

  test(mode + ' binds one local attachment to the appropriate request', async ({ page }) => {
    await setup(page);
    const id = await open(page, mode);
    await drop(page, ['/fixture/local.txt']);
    await expect(page.locator('.attachment-chip')).toHaveCount(1);
    await input(page).press('Control+Enter');
    await expect.poll(() => deliveries(page, id)).toEqual(mode === 'design-run'
      ? { work: [], runs: [{ ...bare, text: note }], brief: [] }
      : { work: [[note, 1]], runs: [bare], brief: [] });
    expect(await page.evaluate(() => window.__nativeFixture.referenceRequests.filter(r =>
      r.request.operation === 'references.register'))).toHaveLength(1);
  });

  test(mode + ' Korean Run leads work controls and keeps the local draft', async ({ page }) => {
    await setup(page);
    const id = await open(page, mode);
    await chooseAppPreference(page, 'settings', 'language', 'ko');
    await page.keyboard.press('Escape');
    const menu = await openTabMenu(page.locator('.runner-row.active'));
    await expect(menu.getByRole('group', { name: '작업 제어' }).getByRole('menuitem').first()).toHaveText('작업 실행');
    await menu.locator('[data-context-item="run"]').click();
    await expect.poll(() => deliveries(page, id)).toEqual({ work: [], runs: [bare], brief: [] });
    await expect(input(page)).toHaveValue(note);
  });

  test(mode + ' rejected invocation leaves submitted text in Undo history', async ({ page }) => {
    await setup(page);
    const id = await open(page, mode);
    await page.evaluate(id => { window.__nativeFixture.sessions.get(id).run.mode = 'rejected'; }, id);
    await input(page).press('Control+Enter');
    await expect(page.locator('.runner-output-diagnostic')).toBeVisible();
    await expect(page.getByRole('button', { name: /Restore failed draft|실패한 초안 복원/ })).toHaveCount(0);
    await expect(input(page)).toHaveValue('');
    await input(page).press('Control+z');
    await expect(input(page)).toHaveValue(note);
    expect(await deliveries(page, id)).toEqual({ work: [], runs: [{ ...bare, text: note }], brief: [] });
  });

  for (const result of ['incorporated', 'failed', 'interrupted', 'unknown', 'mismatch', 'replaced', 'changed', 'changed concept']) {
    test(mode + ' Advisor settles before ' + result, async ({ page }) => {
      await setup(page);
      const id = await open(page, mode);
      await page.evaluate(id => { window.__nativeFixture.sessions.get(id).feature.holdDiscussion = true; }, id);
      await input(page).fill(padded);
      await input(page).press('Control+Enter');
      await expect.poll(() => page.evaluate(id => window.__nativeFixture.sessions.get(id).feature.work?.terminal, id)).toBe(true);
      await expect(page.locator('.hub-activity')).toBeEmpty();
      await expect(page.locator('.runner-output-status')).toHaveCount(0);
      expect(await deliveries(page, id)).toEqual({ work: [[padded, 0]], runs: [], brief: [] });
      await input(page).fill('next draft');
      await settleDiscussion(page, id, result);
      if (result === 'incorporated') await expect.poll(async () => (await deliveries(page, id)).runs).toEqual([bare]);
      await expect(input(page)).toHaveValue('next draft');
      expect(await deliveries(page, id)).toEqual({ work: [[padded, 0]], runs: result === 'incorporated' ? [bare] : [], brief: [] });
    });
  }

  test(mode + ' queues explicit input during Product confirmation', async ({ page }) => {
    await setup(page);
    const id = await open(page, mode);
    await page.evaluate(id => { window.__nativeFixture.sessions.get(id).feature.holdDiscussion = true; }, id);
    await input(page).fill(padded);
    await input(page).press('Control+Enter');
    await expect.poll(() => deliveries(page, id)).toEqual({ work: [[padded, 0]], runs: [], brief: [] });
    const commands = () => page.evaluate(() => window.__nativeFixture.commands.map(c => c.command));
    const before = await commands();
    for (const text of ['/status', 'Another question']) {
      await input(page).fill(text);
      await input(page).press('Enter');
      await expect(input(page)).toHaveValue('');
    }
    expect(await commands()).toEqual(before);
    expect(await deliveries(page, id)).toEqual({ work: [[padded, 0]], runs: [], brief: [] });
    await page.evaluate(id => { window.__nativeFixture.sessions.get(id).feature.holdDiscussion = false; }, id);
    await settleDiscussion(page, id, 'incorporated');
    await expect.poll(commands).toEqual([...before, '/status']);
    await expect.poll(() => deliveries(page, id)).toEqual({ work: [[padded, 0], ['Another question', 0]],
      runs: [bare], brief: [] });
  });

  test(mode + ' inline and repeated Ctrl+Enter', async ({ page }) => {
    await setup(page);
    const id = await open(page, mode);
    const blank = ' \n\t ';
    await input(page).fill(blank);
    await input(page).press('Control+Enter');
    await expect(input(page)).toHaveValue(blank);
    expect(await deliveries(page, id)).toEqual({ work: [], runs: [], brief: [] });
    await input(page).fill(note);
    await input(page).press('Control+Enter');
    await input(page).press('Control+Enter');
    await expect.poll(() => deliveries(page, id)).toEqual({ work: [], runs: [{ ...bare, text: note }], brief: [] });
    await expect(input(page)).toHaveValue('');
  });

  test(mode + ' preserves exact discussion and attachment before bare execution', async ({ page }) => {
    await setup(page);
    const id = await open(page, mode);
    await drop(page, ['/fixture/one.txt']);
    await expect(page.locator('.attachment-chip')).toHaveCount(1);
    await input(page).fill(padded);
    await input(page).press('Control+Enter');
    await expect.poll(() => deliveries(page, id)).toEqual({ work: [[padded, 1]], runs: [bare], brief: [] });
    await expect(page.locator('.attachment-chip')).toHaveCount(0);
  });

  test(mode + ' Enter discusses once and active Run preserves the next draft', async ({ page }) => {
    await setup(page);
    const id = await open(page, mode);
    await input(page).press('End');
    await input(page).press('Shift+Enter');
    await expect(input(page)).toHaveValue(note + '\n');
    await input(page).press('Enter');
    await expect.poll(() => deliveries(page, id)).toEqual({ work: [[note + '\n', 0]], runs: [], brief: [] });
    await input(page).fill('keep');
    const menu = await openTabMenu(page.locator('.runner-row.active'));
    await menu.locator('[data-context-item="run"]').click();
    await expect.poll(() => deliveries(page, id)).toEqual({ work: [[note + '\n', 0]], runs: [bare], brief: [] });
    await expect(input(page)).toHaveValue('keep');
  });

  for (const failure of ['rejected-before-work', 'failed', 'incomplete', 'interrupted', 'unknown']) {
    test(mode + ' skips Run after ' + failure, async ({ page }) => {
      await setup(page);
      const id = await open(page, mode);
      await page.evaluate(({ id, failure }) => { window.__nativeFixture.sessions.get(id).feature.mode = failure; }, { id, failure });
      await input(page).fill(padded);
      await input(page).press('Control+Enter');
      await expect(page.getByText(/Discussion was not confirmed/).first()).toBeVisible();
      expect(await deliveries(page, id)).toEqual({ work: [[padded, 0]], runs: [], brief: [] });
    });
  }

  for (const end of ['rejected', 'replaced', 'closed']) {
    test(mode + ' delayed Work with ' + end + ' execution', async ({ page }) => {
      await setup(page);
      const id = await open(page, mode);
      await page.evaluate(id => { window.__nativeFixture.sessions.get(id).feature.holdSubmit = true; }, id);
      await input(page).fill(padded);
      await input(page).press('Control+Enter');
      await expect.poll(() => deliveries(page, id)).toEqual({ work: [[padded, 0]], runs: [], brief: [] });
      await input(page).fill('next');
      await input(page).press('Control+Enter');
      await expect(input(page)).toHaveValue('next');
      await page.evaluate(async ({ id, end }) => {
        const f = window.__nativeFixture, session = f.sessions.get(id);
        if (end === 'replaced') {
          session.control.presentationGeneration++;
          session.control.runnerSessionId = 'replacement';
        }
        if (end === 'closed') f.exit(id, 1);
        if (end === 'rejected') session.run.mode = 'rejected';
        await f.publish(id);
        session.feature.releaseSubmit();
        await f.publish(id);
      }, { id, end });
      if (end === 'rejected') await expect.poll(async () => (await deliveries(page, id)).runs).toEqual([bare]);
      await expect(input(page)).toHaveValue('next');
      expect(await deliveries(page, id)).toEqual({ work: [[padded, 0]], runs: end === 'rejected' ? [bare] : [], brief: [] });
    });
  }

  test(mode + ' background Run leaves both drafts and local file alone', async ({ page }) => {
    await setup(page);
    const id = await open(page, mode);
    await drop(page, ['/fixture/local.txt']);
    const first = page.locator('.runner-row').first();
    const other = await open(page, mode === 'art-run' ? 'design-run' : 'art-run');
    await input(page).fill('unrelated');
    const menu = await openTabMenu(first);
    await expect(menu.getByRole('group', { name: 'Work Control' }).getByRole('menuitem').first()).toHaveText('Run');
    await menu.locator('[data-context-item="run"]').click();
    await expect.poll(() => deliveries(page, id)).toEqual({ work: [], runs: [bare], brief: [] });
    expect(await deliveries(page, other)).toEqual({ work: [], runs: [], brief: [] });
    await expect(input(page)).toHaveValue('unrelated');
    await first.locator('.nav-row').click();
    await expect(input(page)).toHaveValue(note);
    await expect(page.locator('.attachment-chip')).toHaveCount(1);
    expect(await page.evaluate(() => window.__nativeFixture.referenceRequests.filter(r =>
      r.request.operation === 'references.register'))).toEqual([]);
  });
}
