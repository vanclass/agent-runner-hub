import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { test, expect, configure, launchProduct, transport } from './runner-test-setup.mjs';

const root = process.env.HUB_LANGUAGE_RUNNER;
const live = !!process.env.RUNNER_LANGUAGE_NATIVE;

test('Language Run explains an older Runner without changing its mode', async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true, quick: true });
  await configure(page);
  await launchProduct(page, 'language-run');
  await page.locator('.quick-grid [name=product]').click();
  await expect(page.locator('.quick-popover')).toContainText('Restart Runner');
  expect(await page.evaluate(() => window.__nativeFixture.commands)).toEqual([]);
});

async function bridge(page, features, recoveryContexts) {
  await transport(page, undefined, { auto: true, work: true, quick: true,
    extraTargetProjects: ['local'], languageFeatures: features, recoveryContexts });
  await configure(page);
  await page.evaluate(async () => {
    const { ActivityStore } = await import('/src/hub/runnerStructuredActivity.ts');
    const mount = ActivityStore.prototype.mount;
    ActivityStore.prototype.mount = function () {
      window.languageActivity = this;
      return mount.call(this);
    };
    const fixture = window.__nativeFixture, bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    const requests = new Map();
    bridge.invoke = async (command, args, ...rest) => {
      const session = fixture.sessions.get(args?.id);
      if (session && command === 'runner_refresh_observation' && session.control.observation.language_run) {
        const { observation } = await window.languageCall({ operation: 'observe' });
        session.control.observation.language_run = observation.language_run;
      }
      if (session && command === 'runner_feature') {
        const { feature, request } = args.request;
        if (['language','interaction'].includes(feature) || request.operation === 'work.submit') {
          const reply = await window.languageCall(request);
          const id = reply.request_id;
          const receipt = { id, feature, operation: request.operation, state: reply.status, phase: reply.phase,
            reply, code: reply.code, admission: 'queued' };
          requests.set(id, receipt);
          if (reply.original) Object.assign(requests.get(reply.original.request_id), { phase: 'completed',
            state: reply.original.status, reply: reply.original, code: reply.original.code });
          if (request.operation === 'language.bind' && reply.language_run) {
            session.feature.config.current.run_mode = 'language-run';
            session.control.observation.language_run = reply.language_run;
          } else if (request.operation === 'language.leave') {
            session.feature.config.current.run_mode = reply.run_mode;
            delete session.control.observation.language_run;
          }
          session.feature.features.results.push(receipt);
          if (request.operation === 'work.submit' && reply.work) {
            session.feature.observations.set(reply.work.observation_id, reply.work);
            void window.languageCall({ operation: 'work.status', api_version: 1, submission_request_id: id })
              .then(({ work }) => {
                session.feature.observations.set(work.observation_id, work);
                session.feature.push(work, 'updated');
              });
          }
          await fixture.publish(args.id);
          return { id, state: 'submitted', generation: session.feature.features.generation };
        }
      }
      return invoke(command, args, ...rest);
    };
  });
  await launchProduct(page, 'language-run', 'side', ['local','side'], 'b'.repeat(32));
}

test('Language decisions and sibling copy with simulated foreground interactions', async ({ page }) => {
  test.setTimeout(90000);
  const { exerciseDecisions } = await import('../fixtures/language-decisions.mjs');
  await exerciseDecisions(page, bridge, expect);
});

async function restartedPicker(page, catalog, beforeList) {
  const { startDiscussion } = await import('../fixtures/language-decisions.mjs');
  const { tabAction } = await import('./runner-tab-actions.mjs');
  const { calls, set } = await startDiscussion(page, (page, features) => bridge(page, features, []), undefined, catalog);
  const trigger = page.locator('.quick-grid [name=product]');
  await expect(trigger).toHaveAttribute('title', /existing/);
  set('idle', { concept: null, discussion_run_id: null, operation: null, proposal_id: null, recoverable: false });
  const start = calls.length;
  await tabAction(page.locator('.runner-row.active'), 'ready');
  await expect.poll(() => calls.slice(start).filter(r => r.operation === 'language.bind')).toHaveLength(1);
  await expect(trigger).not.toHaveAttribute('title', /existing/);
  await trigger.click();
  await page.getByRole('button', { name: 'Language Concepts', exact: true }).click();
  await expect(page.locator('.language-sheet')).toContainText('Previous selection');
  await beforeList?.(page.locator('.language-sheet'));
  await page.getByRole('button', { name: 'Registered concepts · side' }).click();
  return () => calls.slice(start).filter(r => r.operation === 'language.subject').map(r => r.action);
}

const prior = { id: 'existing', name: 'First', revision: 2 };
const another = { id: 'other', name: 'Second', revision: 1 };
for (const choice of ['other', 'new']) test('Language restart respects explicit ' + choice, async ({ page }) => {
  const actions = await restartedPicker(page, [prior, another]);
  await expect(page.locator('input[value=existing]')).toBeChecked();
  await expect(page.locator('.language-row[aria-current=true]')).toHaveCount(0);
  const sheet = page.locator('.language-sheet');
  if (choice === 'other') await sheet.locator('input[value=other]').check();
  else await sheet.getByRole('button', { name: 'New concept', exact: true }).click();
  await sheet.getByRole('button', { name: 'Registered concepts · side' }).click();
  if (choice === 'other') await expect(sheet.locator('input[value=other]')).toBeChecked();
  else await expect(sheet.locator('[aria-pressed=true]')).toContainText('New concept');
  expect(actions()).toEqual(['list']);
});

test('Language restart lets New supersede a delayed catalog result', async ({ page }) => {
  const actions = await restartedPicker(page, [prior], () => page.evaluate(async () => {
    const { RunnerLanguage } = await import('/src/hub/RunnerLanguage.ts');
    const load = RunnerLanguage.prototype.concepts;
    RunnerLanguage.prototype.concepts = async function (...args) {
      const rows = await load.apply(this, args);
      await new Promise(resolve => { window.releaseCatalog = resolve; });
      return rows;
    };
  }));
  await page.waitForFunction(() => !!window.releaseCatalog);
  const sheet = page.locator('.language-sheet');
  await sheet.getByRole('button', { name: 'New concept', exact: true }).click();
  await page.evaluate(() => window.releaseCatalog());
  await expect(sheet.getByRole('radio')).toBeVisible();
  await expect(sheet.getByRole('radio')).not.toBeChecked();
  await expect(sheet.locator('[aria-pressed=true]')).toContainText('New concept');
  await expect(sheet).not.toContainText('Previous selection');
  expect(actions()).toEqual(['list']);
});

test('Language restart keeps a New draft entered before discovery', async ({ page }) => {
  const actions = await restartedPicker(page, [prior], sheet => sheet.getByLabel('Concept name').fill('Original'));
  const sheet = page.locator('.language-sheet');
  await expect(sheet.getByRole('radio')).not.toBeChecked();
  await expect(sheet.getByLabel('Concept name')).toHaveValue('Original');
  await expect(sheet.locator('[aria-pressed=true]')).toContainText('New concept');
  expect(actions()).toEqual(['list']);
});

test('Language restart keeps explicit operations when reusing the catalog', async ({ page }) => {
  const actions = await restartedPicker(page, [prior, another]);
  const sheet = page.locator('.language-sheet');
  await sheet.locator('input[value=other]').check();
  for (const op of ['Rename', 'Fresh replacement', 'Modify', 'Independent copy']) {
    await sheet.getByRole('button', { name: op, exact: true }).click();
    const list = sheet.getByRole('button', { name: 'Registered concepts · side' });
    if (op === 'Independent copy') {
      await list.click();
      await expect(sheet.locator('input:checked')).toHaveCount(0);
      await sheet.locator('input[value=other]').check();
    }
    await list.click();
    await expect(sheet.locator('[aria-pressed=true]')).toContainText(op);
    await expect(sheet.locator('input[value=other]')).toBeChecked();
  }
  expect(actions()).toEqual(['list']);
});

for (const catalog of [[], [another], [{ ...prior, revision: 3 }]]) {
  test('Language restart drops stale suggestion ' + (catalog[0]?.id ?? 'empty'), async ({ page }) => {
    const actions = await restartedPicker(page, catalog);
    const sheet = page.locator('.language-sheet');
    await expect(sheet).not.toContainText('Previous selection');
    await expect(sheet.locator('input:checked')).toHaveCount(0);
    await expect(sheet.locator('[aria-pressed=true]')).toContainText('New concept');
    expect(actions()).toEqual(['list']);
  });
}

test('Language groups optional subjects under the observed domain', async ({ page }) => {
  const { startDiscussion } = await import('../fixtures/language-decisions.mjs');
  const { set } = await startDiscussion(page, bridge);
  set('ready_for_review', { concept: { name: '첫 이름', id: 'existing', subdomain: '사용자' } });
  await page.evaluate(async () => {
    const f = window.__nativeFixture;
    const { observation } = await window.languageCall({ operation: 'observe' });
    f.sessions.get('pty-1').control.observation.language_run = observation.language_run;
    await f.publish('pty-1');
    const send = window.languageCall;
    window.languageCall = async request => {
      const reply = await send(request);
      if (request.action === 'list') {
        const doc = JSON.parse(reply.document.content);
        doc.concepts.push({ ...doc.concepts[0], id: 'plain', name: 'Plain', subject: {} });
        reply.document.content = JSON.stringify(doc);
      }
      return reply;
    };
  });
  const trigger = page.locator('.quick-grid [name=product]');
  await expect(trigger).toHaveAttribute('title', /system · 사용자 · 첫 이름.*existing/);
  await expect(page.locator('.runner-row.active .runner-name')).toHaveText(/^Runner \d+$/);
  await expect(page.locator('.runner-row.active .nav-row')).toHaveAttribute('title', /side · system · 사용자 · 첫 이름 · existing · New concept/);
  await trigger.click();
  await page.getByRole('button', { name: 'Language Concepts', exact: true }).click();
  await page.getByRole('button', { name: 'Registered concepts · side' }).click();
  const list = page.locator('.language-sheet');
  await expect(list.getByRole('heading')).toHaveText(['system', '사용자']);
  await expect(list.locator('.concept-group .concept-group .language-row')).toContainText('첫 이름');
  await expect(list.locator('.language-row[aria-current=true]')).toContainText('✓');
  await expect(list.locator('.concept-group > .concept-children > .language-row').first()).toContainText('Plain');
});

test('Language reuses lists by source Product until explicit refresh', async ({ page }) => {
  const { startDiscussion } = await import('../fixtures/language-decisions.mjs');
  const { calls, set } = await startDiscussion(page, bridge);
  await page.evaluate(() => {
    const send = window.languageCall;
    window.languageCall = async request => {
      const reply = await send(request);
      if (request.action === 'list') {
        const doc = reply.document;
        if (request.offset === 0) {
          doc.content = doc.content.slice(0, 1);
          doc.next_offset = 1;
        } else {
          doc.content = doc.content.slice(1);
          doc.offset = 1;
        }
      }
      return reply;
    };
  });
  const click = name => page.getByRole('button', { name, exact: true }).click();
  const list = async product => {
    await click('Registered concepts · ' + product);
    await expect(page.getByRole('radio')).toBeVisible();
  };
  await page.locator('.quick-grid [name=product]').click();
  await click('Language Concepts');
  await list('side');
  await page.keyboard.press('Escape');
  await click('Language Concepts');
  await list('side');
  await click('Independent copy');
  await page.getByLabel('Source Product').selectOption('local');
  await list('local');
  await page.getByLabel('Source Product').selectOption('side');
  await list('side');
  await page.keyboard.press('Escape');
  await click('Refresh state');
  await click('Language Concepts');
  await list('side');
  expect(calls.filter(r => r.action === 'list').map(r => [r.product ?? 'side', r.offset]))
    .toEqual([['side', 0], ['side', 1], ['local', 0], ['local', 1], ['side', 0], ['side', 1]]);
  set('ready_for_review');
  await page.evaluate(async () => {
    const f = window.__nativeFixture;
    const { observation } = await window.languageCall({ operation: 'observe' });
    f.sessions.get('pty-1').control.observation.language_run = observation.language_run;
    await f.publish('pty-1');
  });
  await click('Language Concepts');
  await list('side');
  const reads = calls.filter(r => r.action === 'list');
  expect(reads).toHaveLength(8);
  expect(reads[6].checkpoint).not.toBe(reads[4].checkpoint);
});

test('Language routes advertised dialogue input and preserves the independent draft', async ({ page }) => {
  const { startDiscussion } = await import('../fixtures/language-decisions.mjs');
  const { HubActions } = await import('../native/webdriver/hub-actions.mjs');
  const { testBrowser } = await import('./test-browser.mjs');
  const { mountedRunner } = await import('../native/webdriver/mounted-runner.mjs');
  const browser = testBrowser(page);
  const messages = [];
  const { promise, resolve } = Promise.withResolvers();
  let delivered;
  await startDiscussion(page, bridge, (request, reply) => {
    if (request.operation === 'work.status') return promise.then(() => ({ ...reply, work: delivered }));
    messages.push(request);
    if (messages.length === 1)
      return { ...reply, status: 'rejected', code: 'LANGUAGE_REFRESH_REQUIRED' };
    const id = reply.request_id;
    const work = { observation_id: 'api:' + id, origin: 'api', submission_request_id: id, run_mode: 'language-run',
      admission: 'admitted', event_id: 1, started_event_id: 0, owner_revision: 0, execution_id: '', code: '',
      owner: 'input_delivery', work_id: { kind: 'dialogue_input', id: 'message' },
      state: 'pending', terminal: false, outcome: 'pending' };
    delivered = { ...work, state: 'delivered', event_id: 2, terminal: true, outcome: 'succeeded' };
    return { ...reply, receipt: 'dispatch_received', work };
  });
  await expect(page.locator('.quick-grid [name=product]')).toContainText('Ready for review');
  const input = page.locator('.runner-composer textarea');
  const identity = await mountedRunner(browser, 'identity');
  const generation = await page.evaluate(id => {
    window.__wg3Observation = {};
    return window.__nativeFixture.sessions.get(id).feature.features.generation;
  }, identity.session);
  expect(await mountedRunner(browser, 'retain-work-session', { ...identity, generation })).toBe(true);
  await new HubActions(browser).attachments.dropPaths('runner', ['/fixture/later.txt']);
  const chip = page.locator('.attachment-chip');
  await expect(chip).toHaveCount(1);
  await page.evaluate(async () => {
    const f = window.__nativeFixture, { control } = f.sessions.get('pty-1');
    control.activity = 'running';
    Object.assign(control.observation.execution, { fresh_work_eligible: false, owned_execution_alive: true,
      work_disposition: 'dialogue_input' });
    Object.assign(control.observation.language_run, { consultation_ready: false, state: 'consulting', checkpoint: 'active' });
    await f.publish('pty-1');
  });
  const text = 'Review the second heading';
  await input.fill(text);
  await input.press('Enter');
  await expect.poll(() => messages.length).toBe(1);
  await expect(input).toHaveValue(text);
  await expect(chip).toHaveCount(1);
  await input.press('Enter');
  await expect.poll(() => messages.length).toBe(2);
  const receipt = () => mountedRunner(browser, 'retained-work', {
    ...identity, generation, requestId: delivered.submission_request_id,
  });
  try {
    await expect.poll(receipt).toMatchObject({ state: 'pending', terminal: false });
    await input.fill('Independent draft');
  } finally {
    resolve();
  }
  await expect.poll(receipt).toMatchObject({ state: 'delivered', terminal: true });
  for (const request of messages) expect(request).toMatchObject({ instruction: text, checkpoint: 'active' });
  await expect(input).toHaveValue('Independent draft');
  await expect(chip).toHaveCount(1);
  expect(await page.evaluate(() => window.__nativeFixture.referenceRequests.filter(
    r => r.request.operation === 'references.register'))).toEqual([]);
});

for (const scenario of live ? ['registration'] : ['registration', 'subdomain', 'refinement', 'restore']) test(
  scenario === 'subdomain' ? 'Language registers and selects a concept with a subdomain' :
  scenario === 'restore' ? 'Language restores a saved discussion from another session' :
  scenario === 'refinement' ? 'Language refinement and rejection through the private pipe' : 'Language Run through authenticated disposable Git Product',
  async ({ page }, info) => {
  test.skip(!root || live && !process.env.LKL_REFERENCE_ROOT, 'Requires Runner source and, for live work, reviewed LKL');
  test.setTimeout(['registration', 'subdomain'].includes(scenario) ? 1800000 : 900000);
  page.setDefaultTimeout(90000);
  const deadline = Date.now() + info.timeout;
  const child = spawn('python', ['-B', '-X', 'utf8', fileURLToPath(new URL('../fixtures/language_control.py', import.meta.url)),
    String(deadline)],
    { cwd: root, windowsHide: true, env: { ...process.env, PYTHONPATH: [root + '/src', root].join(process.platform === 'win32' ? ';' : ':') } });
  const closed = once(child, 'close');
  child.stderr.pipe(process.stderr);
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const call = async data => {
    child.stdin.write(JSON.stringify(data) + '\n');
    const reply = JSON.parse((await lines.next()).value);
    console.log([Date.now(), data.operation, data.action, reply.status, reply.code, reply.language_run?.state,
      reply.work?.discussion?.state, reply.work?.execution_id, reply.original?.status, reply.original?.code,
      reply.original?.language_run?.state, reply.original?.publication?.revision,
      reply.observation?.language_run?.state].filter(Boolean).join(' '));
    return reply;
  };
  const click = name => page.getByRole('button', { name, exact: true }).click({ timeout: 100000 });
  const capture = async name => info.attach(name, { body: await page.screenshot({ path: info.outputPath(name + '.png') }), contentType: 'image/png' });
  const trigger = page.locator('.quick-grid [name=product]');
  const bar = page.locator('.quick-popover');
  const check = expect.configure({ timeout: 120000 });
  const registration = expect.configure({ timeout: info.timeout });
  try {
    const { capabilities } = await call({ operation: 'observe' });
    await page.exposeFunction('languageCall', call);
    await bridge(page, { languageRun: capabilities.language_run, interaction: capabilities.interaction,
      work: capabilities.work }, []);
    await check(trigger).toHaveAccessibleName(/Language Concepts/).catch(async error => {
      await trigger.click();
      throw new Error(error.message + '\n' + await bar.textContent());
    });
    await trigger.click();
    await click('Language Concepts');
    await page.getByLabel('Concept name').fill('Alpha 🚀 | 저녁');
    if (scenario === 'subdomain') {
      await page.getByLabel('Persistent subdomain').fill('Inbox');
      await page.getByLabel('Why this subdomain').fill('Only notifications in the inbox use this wording.');
    }
    await capture('concepts');
    await click('Begin · New concept');
    await expect(bar).toContainText('Alpha', { timeout: 120000 });
    const input = page.locator('textarea[data-instruction]');
    await input.click();
    await input.fill('일반 성인용 앱입니다. 원고 목록에서 원고 한 건을 보관한 직후에 보일 한국어 결과 알림만 다룹니다. 성공하면 목록에서 빠지고 보관함에 들어가며 실패하면 목록에 그대로 있고 보관함에 들어가지 않습니다. 공식 용어는 원고와 보관함이고 이 사실은 확정됐습니다. 삭제, 재시도, 동기화, 취소는 언급하지 마세요. 결과를 먼저 전달하는 친근한 해요체로 사용자를 탓하지 마세요. 글자 수 제한이나 고정 문구, 다른 예외는 없습니다. 두 예시와 전체 제안을 준비해 주세요.');
    await input.press('Enter');
    await expect(trigger).toContainText('Response incorporated', { timeout: live ? 340000 : 120000 });
    await trigger.click();
    if (scenario === 'refinement') {
      const identity = async () => page.evaluate(() =>
        window.__nativeFixture.sessions.get('pty-1').control.observation.language_run.discussion_run_id);
      const original = await identity();
      await click('Proposal and changes');
      await click('Reject draft');
      await check(bar).toContainText('Draft rejected');
      await input.click();
      await input.fill('두 문구의 조건을 더 자세히 설명해 주세요.');
      await input.press('Enter');
      await check(trigger).toContainText('Response incorporated');
      await trigger.click();
      await check(bar).toContainText('Ready for review');
      expect(await identity()).toBe(original);
      await click('Complete proposal');
      await check(page.locator('.language-sheet')).toContainText('달라진 점을 먼저 말해요.');
      return;
    }
    if (scenario === 'restore') {
      await call({ operation: 'peer' });
      await click('Refresh state');
      await check(bar).toContainText('Beta');
      await expect(bar.getByRole('button', { name: 'Preparation review' })).toHaveCount(0);
      await expect(bar).not.toContainText('LANGUAGE_RESUME_REQUIRED');
      await expect(page.locator('.language-sheet')).toHaveCount(0);
      await click('Restore discussion');
      await check(bar).toContainText('Ready for review');
      await click('Preparation review');
      await check(page.locator('.language-sheet')).toContainText('Beta');
      await expect(page.locator('.language-sheet')).not.toContainText('Alpha');
      await click('Back to consultation');
      await click('Return to Product Settings');
      await check(bar).toHaveCount(0);
      return;
    }
    await click('Advisor response');
    await check(page.locator('.language-sheet')).toBeVisible();
    await capture('consultation');
    await click('Back to consultation');
    if (live && (await bar.textContent()).includes('on hold')) return;
    await click('Preparation review');
    await check(page.locator('.language-sheet')).toContainText('READY');
    await capture('review');
    await click('Back to consultation');
    await click('Proposal and changes');
    await check(page.locator('.language-sheet')).toContainText('Alpha');
    await capture('proposal');
    if (live) return;
    await click('Register proposal');
    await registration(page.locator('.workload-confirmation')).toBeVisible();
    await capture('confirmation');
    const choice = async decision => {
      const index = await page.evaluate(key => window.__nativeFixture.sessions.get('pty-1').feature.features.results
        .filter(r => r.operation === 'interaction.observe').at(-1).reply.interaction.choices.findIndex(c => c.decision === key), decision);
      expect(index).toBeGreaterThanOrEqual(0);
      await page.locator('.workload-confirm-choice').nth(index).click();
      await registration(page.locator('.workload-confirmation')).toHaveCount(0);
    };
    await choice('no');
    await click('Back to consultation');
    await click('Language Concepts');
    await page.getByLabel('Concept name').fill('Discard candidate');
    await click('Begin · New concept');
    await registration(page.locator('.workload-confirmation')).toBeVisible();
    await capture('unfinished');
    await choice('no');
    await click('Back to consultation');
    await click('Proposal and changes');
    await click('Register proposal');
    await registration(page.locator('.workload-confirmation')).toBeVisible();
    await choice('yes');
    await registration(bar).toContainText('Registration complete');
    let registered;
    if (!live) {
      const { tabAction } = await import('./runner-tab-actions.mjs');
      const { observation } = await call({ operation: 'observe' });
      const original = observation.language_run;
      registered = original.concept;
      expect(registered).toMatchObject({ name: 'Alpha 🚀 | 저녁', id: expect.any(String),
        subdomain: scenario === 'subdomain' ? 'Inbox' : null });
      await page.keyboard.press('Escape');
      await call({ operation: 'restart' });
      await tabAction(page.locator('.runner-row.active'), 'ready');
      await check(trigger).toHaveAccessibleName(/Language Concepts/);
      await trigger.click();
      await check(bar.getByRole('button', { name: 'Language Concepts', exact: true })).toBeVisible();
      const after = (await call({ operation: 'observe' })).observation.language_run;
      expect(after).toMatchObject({ target: original.target, domain: original.domain, state: 'completed',
        operation: original.operation, concept: registered, discussion_run_id: original.discussion_run_id });
      expect(await trigger.getAttribute('title')).toContain(registered.id);
      await check(bar).toContainText(registered.name);
      if (registered.subdomain) await check(bar).toContainText(registered.subdomain);
    }
    await click('Language Concepts');
    await click('Registered concepts · side');
    if (registered) {
      const current = page.locator('.language-row[aria-current=true] input');
      await check(current).toHaveValue(registered.id);
      await expect(current).not.toBeChecked();
      await expect(page.locator('.language-sheet')).not.toContainText('Previous selection');
    }
    await page.getByRole('radio').check({ timeout: info.timeout });
    if (scenario === 'subdomain')
      await expect(page.locator('.language-sheet').getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible();
    await capture('selection');
    await click('Committed original');
    await check(page.locator('.language-sheet details')).toContainText('Alpha');
    await click('Begin · Modify');
    await check(page.locator('.language-sheet')).toHaveCount(0);
    await check(bar).toContainText('Modify');
    await input.click();
    await input.fill('다시 검토해 주세요');
    await input.press('Enter');
    await check(trigger).toContainText('Response incorporated');
    await trigger.click();
    await click('Return to Product Settings');
    await check(bar).toHaveCount(0);
  } finally {
    child.stdin.end();
    expect((await closed)[0]).toBe(0);
  }
});
