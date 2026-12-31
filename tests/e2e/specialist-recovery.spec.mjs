import { test, expect, useRunnerTestSettings, transport, configure, launchProduct, activePty } from './runner-test-setup.mjs';
import { openTabMenu, tabAction } from './runner-tab-actions.mjs';
import { quickField } from './quick-settings-actions.mjs';
import { generatedFixture } from './generated-image-fixture.mjs';
import { startDiscussion } from '../fixtures/language-decisions.mjs';
import { languageBridge } from './language-bridge.mjs';

useRunnerTestSettings();

const workspace = 'agent-runner-hub.workspace.v1';
const limit = 'Runner control frame exceeded v1 limit';
const run = 'd'.repeat(32);
const product = (family, digest = 'a') => ({ version: 1, family, run_id: run, digest: digest.repeat(64) });
const subagent = { version: 1, family: 'subagent-run', role_id: 'worker', workload_name: 'worker_3',
  subagent_run_id: 'subagent-3', original_session_id: 'origin-3' };
const advisor = { ...subagent, role_id: 'language_advisor', workload_name: 'language_advisor_2',
  subagent_run_id: 'advisor-2' };
// Subagent keeps its own native claim. Retained Product discussions release theirs between turns.
const contexts = {
  'subagent-run': { runMode: 'subagent-run', reference: subagent, disposition: 'in_use', history: null,
    lifecycle: { ownership: 'in_use', terminal: false } },
  'design-run': { runMode: 'design-run', reference: product('design-run'), disposition: 'incomplete', history: null,
    lifecycle: { terminal: false } },
  'art-run': { runMode: 'art-run', reference: product('art-run'), disposition: 'incomplete', history: null,
    lifecycle: { terminal: false } },
};
const row = page => page.locator('.runner-row.active');
const tab = page => page.evaluate(key => JSON.parse(localStorage.getItem(key)).tabs[0], workspace);
// Prepared standby Runners make replacement IDs vary. Adoption belongs to the session that received it.
const recoveries = page => page.evaluate(() => [...window.__nativeFixture.sessions].flatMap(([id, session]) =>
  (session.recoveries ?? []).filter(request => request.operation !== 'recovery.current')
    .map(request => ({ id, ...request }))));
const exported = async page => {
  const menu = await openTabMenu(row(page));
  const item = menu.locator('[data-context-item="export"] .hub-context-menu-detail');
  const label = await item.count() ? await item.textContent() : null;
  await page.keyboard.press('Escape');
  return label;
};
const manageable = page => page.addInitScript(() =>
  Object.defineProperty(navigator, 'userAgent', { value: 'Windows desktop fixture' }));
const order = page => page.evaluate(() => window.order.map(step => step.replace(/pty-(?!1$)\d+$/, 'replacement')));
const delivered = page => page.evaluate(() => window.__nativeFixture.deliveredSets.map(item => [item.id, item.instruction]));

async function seed(page, recoveryContexts, options = {}) {
  await transport(page, undefined, { auto: true, work: true, quick: true, workMode: 'succeeded',
    recoveryContexts, specialistRecovery: true, ...options });
  await page.addInitScript(key => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', 'yes');
    localStorage.setItem('agent-runner-hub.installation', '/fixture/install');
    localStorage.setItem(key, JSON.stringify({ version: 1, tabs: [{ id: '10000000-0000-4000-8000-000000000001',
      name: 'Specialist', createdOrder: 1, installationRoot: '/fixture/install', launchOnOpen: true }] }));
  }, workspace);
  await page.goto('/');
  await page.locator('.runner-row .nav-row').click();
  await expect.poll(() => page.evaluate(() =>
    window.__nativeFixture.sessions.get('pty-1')?.recoveries?.[0]?.operation)).toBe('recovery.current');
  // The order of owner release, replacement and adoption belongs to one bridge.
  await page.evaluate(() => {
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    window.order = [];
    native.invoke = (command, args, ...rest) => {
      const operation = args?.request?.request?.operation;
      if (command === 'pty_close') window.order.push('close ' + args.id);
      if (['recovery.recover', 'recovery.adopt'].includes(operation) || operation === 'work.submit') window.order.push(operation + ' ' + args.id);
      if (command === 'workload_management_submit' && window.manage) {
        window.order.push(args.method + (args.params.action ? ' ' + args.params.action : ''));
        return Promise.resolve({ response: { outcome: 'success', result: window.manage(args) } });
      }
      return invoke(command, args, ...rest);
    };
  });
}

const connect = (page, context, id = 'pty-1') => page.evaluate(async ({ context, id }) => {
  const f = window.__nativeFixture, session = f.sessions.get(id);
  session.feature.config.current.run_mode = context.runMode;
  session.connectedRecovery = context;
  f.notify(id, 'recovery.changed', f.connectedRecovery(session));
  await f.publish(id);
}, { context, id });

const disconnect = (page, id = 'pty-1') => page.evaluate(async ({ id, limit }) => {
  const session = window.__nativeFixture.sessions.get(id);
  Object.assign(session.control, { state: 'disconnected', detail: limit });
  await window.__nativeFixture.publish(id);
}, { id, limit });

// Runner owns the confirmation of a Product conversation. The user answers it in the recovered tab.
async function answer(page, accepted = true) {
  await expect(row(page).locator('.status-dot')).toHaveClass(/attention/);
  await expect(page.locator('.xterm-rows')).toContainText('Recover the selected workload?');
  await expect(page.getByRole('textbox', { name: 'Send response' })).toBeEditable();
  await page.evaluate(accepted => [...window.__nativeFixture.sessions.values()]
    .findLast(session => session.answerRecovery).answerRecovery(accepted), accepted);
}

for (const mode of Object.keys(contexts)) test('Recover restores a disconnected live ' + mode, async ({ page }) => {
  const context = contexts[mode], { reference } = context;
  const operation = mode === 'subagent-run' ? 'recovery.recover' : 'recovery.adopt';
  await seed(page, [context], mode === 'subagent-run' ? {} : { brief: true, design: {} });
  await connect(page, context);
  const record = { runMode: mode, reference, state: 'eligible' };
  await expect.poll(async () => (await tab(page)).recovery).toEqual(record);
  await expect(row(page).locator('.status-dot')).toHaveClass('status-dot idle');
  let menu = await openTabMenu(row(page));
  await expect(menu.locator('[data-context-item="ready"]')).toBeVisible();
  await expect(menu.locator('[data-context-item="recover"]')).toHaveCount(0);
  await page.keyboard.press('Escape');

  await disconnect(page);
  await expect(page.locator('.runner-status-incident').filter({ hasText: limit })).toHaveCount(1);
  expect((await tab(page)).recovery).toEqual(record);
  menu = await openTabMenu(row(page));
  await expect(menu.locator('[data-context-item="ready"]')).toBeVisible();
  await menu.locator('[data-context-item="recover"]').click();

  await expect.poll(() => recoveries(page)).toEqual([{ id: expect.any(String), operation,
    api_version: 1, reference }]);
  if (operation === 'recovery.adopt') await answer(page);
  const [{ id: replacement }] = await recoveries(page);
  expect(replacement).not.toBe('pty-1');
  await expect.poll(async () => (await tab(page)).manualRecoveryRequired).toBeUndefined();
  expect(await tab(page)).toMatchObject({ id: '10000000-0000-4000-8000-000000000001', recovery: record });
  expect(await order(page)).toEqual(['close pty-1', operation + ' replacement']);
  await expect(row(page).locator('.status-dot')).toHaveClass('status-dot idle');
  await expect(page.locator('.runner-status-incident')).toHaveCount(0);
  expect(await delivered(page)).toEqual([]);
  await expect(quickField(page, 'Model')).toBeEnabled();

  if (mode !== 'subagent-run') await page.evaluate(async ({ id, mode, run }) => {
    // The restored owner reports its retained subject before accepting dialogue.
    const { feature, control: { observation } } = window.__nativeFixture.sessions.get(id);
    const target = { project: 'Exact', product: 'Exact', product_id: 'P', generation: 'P' };
    feature.config.current.target = 'project:Exact';
    observation.target = { binding_state: 'bound', owner: 'Project', project: 'Exact' };
    observation[mode === 'art-run' ? 'art_run' : 'design_run'] = { target, domain: 'web-app-ui', registered: false,
      stage: 'operation', operation: mode === 'art-run' ? 'inspect' : 'new', concept_id: 'main', concepts: ['main'],
      discussion_run_id: run, reference_integrity: [] };
    await window.__nativeFixture.publish(id);
  }, { id: replacement, mode, run });
  const input = page.locator('textarea[data-instruction]');
  await input.fill('이어서 계속');
  await input.press('Enter');
  await expect.poll(() => delivered(page)).toEqual([[replacement, '이어서 계속']]);
});

test('Recover follows a Product conversation that advanced after disconnection', async ({ page }) => {
  const stale = contexts['design-run'], advanced = { ...stale, reference: product('design-run', 'b') };
  await seed(page, [advanced]);
  await connect(page, stale);
  await expect.poll(async () => (await tab(page)).recovery?.reference).toEqual(stale.reference);
  await disconnect(page);
  await page.evaluate(({ run, reference }) => {
    const unit = (id, identity) => ({ kind: 'design-run', identity, target_folder: '', role_id: '', run_id: id });
    const other = unit('e'.repeat(32), 'discussion-' + 'e'.repeat(32)), same = unit(run, 'discussion-' + run);
    window.manage = ({ method, params }) => method === 'workload.inventory'
      ? { rows: [other, same].map(workload => ({ workload, title: '', folder: '', actions: [] })), complete: true, failures: [] }
      : { rows: params.workload.run_id === run ? [{ workload: params.workload, title: '', eligible: true, reference }] : [],
        complete: true, diagnostics: [] };
  }, { run, reference: advanced.reference });
  await tabAction(row(page), 'recover');
  await expect.poll(async () => (await recoveries(page)).map(request => request.reference))
    .toEqual([stale.reference, advanced.reference]);
  await answer(page);
  await expect.poll(async () => (await tab(page)).recovery)
    .toEqual({ runMode: 'design-run', reference: advanced.reference, state: 'eligible' });
  expect(await order(page)).toEqual(['close pty-1', 'recovery.adopt replacement',
    'workload.inventory', 'workload.actions.resolve recover', 'recovery.adopt replacement']);
  await expect(page.locator('.runner-status-incident')).toHaveCount(0);
  expect(await delivered(page)).toEqual([]);
});

test('A refused Product recovery keeps its target without selecting another run', async ({ page }) => {
  const stale = contexts['design-run'], advanced = { ...stale, reference: product('design-run', 'b') };
  await seed(page, [advanced]);
  await connect(page, stale);
  await expect.poll(async () => (await tab(page)).recovery?.reference).toEqual(stale.reference);
  await disconnect(page);
  await page.evaluate(() => {
    const workload = { kind: 'design-run', identity: 'discussion-' + 'e'.repeat(32), target_folder: '', role_id: '',
      run_id: 'e'.repeat(32) };
    window.manage = () => ({ rows: [{ workload, title: '', folder: '', actions: [] }], complete: true, failures: [] });
  });
  await tabAction(row(page), 'recover');
  await expect(page.locator('.runner-status-incident').filter({ hasText: 'RECOVERY_IDENTITY_MISMATCH' })).toHaveCount(1);
  expect(await tab(page)).toMatchObject({ manualRecoveryRequired: true,
    recovery: { runMode: 'design-run', reference: stale.reference, state: 'identity_conflict' } });
  expect(await recoveries(page)).toHaveLength(1);
  // Restart retries the same retained target.
  await page.evaluate(reference => { window.manage = ({ method, params }) => method === 'workload.inventory'
    ? { rows: [{ workload: { kind: 'design-run', identity: 'x', target_folder: '', role_id: '', run_id: reference.run_id },
      title: '', folder: '', actions: [] }], complete: true, failures: [] }
    : { rows: [{ workload: params.workload, title: '', eligible: true, reference }], complete: true, diagnostics: [] };
  }, advanced.reference);
  await tabAction(row(page), 'ready');
  await answer(page);
  await expect.poll(async () => (await tab(page)).recovery)
    .toEqual({ runMode: 'design-run', reference: advanced.reference, state: 'eligible' });
  expect(await delivered(page)).toEqual([]);
});

test('Declining a Product recovery keeps its target for another attempt', async ({ page }) => {
  const context = contexts['design-run'];
  await seed(page, [context]);
  await connect(page, context);
  await expect.poll(async () => (await tab(page)).recovery?.reference).toEqual(context.reference);
  await disconnect(page);
  await tabAction(row(page), 'recover');
  await answer(page, false);
  await expect(page.locator('.runner-status-incident').filter({ hasText: 'RECOVERY_CANCELLED' })).toHaveCount(1);
  expect(await tab(page)).toMatchObject({ manualRecoveryRequired: true,
    recovery: { runMode: 'design-run', reference: context.reference, state: 'interaction_required' } });
  await tabAction(row(page), 'ready');
  await answer(page);
  await expect.poll(async () => (await tab(page)).recovery).toEqual({ runMode: 'design-run', reference: context.reference, state: 'eligible' });
  await expect.poll(async () => (await tab(page)).manualRecoveryRequired).toBeUndefined();
  expect(await delivered(page)).toEqual([]);
});

for (const start of ['restart', 'reload']) test('A ' + start + ' never asks to confirm a retained Product conversation', async ({ page }) => {
  const context = contexts['design-run'];
  await seed(page, [context], { brief: true, design: {} });
  await connect(page, context);
  await expect.poll(async () => (await tab(page)).recovery?.reference).toEqual(context.reference);
  if (start === 'restart') await tabAction(row(page), 'ready');
  else await page.reload();
  await expect.poll(() => page.evaluate(() => [...window.__nativeFixture.sessions.values()].some(session =>
    session.recoveries?.some(request => request.operation === 'recovery.current')))).toBe(true);
  await expect.poll(async () => (await tab(page)).recovery?.reference).toBeUndefined();
  expect(await recoveries(page)).toEqual([]);
  await expect(page.locator('.runner-status-incident').filter({ hasText: 'RECOVERY_' })).toHaveCount(0);
});

test('Recover is limited to an established control loss with a retained context', async ({ page }) => {
  await seed(page, [contexts['design-run']]);
  const recover = async () => {
    const menu = await openTabMenu(row(page));
    const count = await menu.locator('[data-context-item="recover"]').count();
    await page.keyboard.press('Escape');
    return count;
  };
  await disconnect(page);
  await expect(page.locator('.runner-status-incident').filter({ hasText: limit })).toHaveCount(1);
  expect(await recover()).toBe(0);
  // A disconnected authenticated connection never resumes. The next Hub start opens another Runner.
  await page.reload();
  await page.locator('.runner-row .nav-row').click();
  await expect.poll(() => page.evaluate(() =>
    window.__nativeFixture.sessions.get('pty-1')?.recoveries?.[0]?.operation)).toBe('recovery.current');
  await connect(page, contexts['design-run']);
  await expect.poll(async () => (await tab(page)).recovery?.reference).toEqual(contexts['design-run'].reference);
  await page.evaluate(async () => {
    const { control } = window.__nativeFixture.sessions.get('pty-1');
    Object.assign(control, { deliveryIncomplete: true, activity: 'unknown' });
    await window.__nativeFixture.publish('pty-1');
  });
  await expect(row(page).locator('.status-dot')).toHaveClass(/unknown/);
  expect(await recover()).toBe(0);
});

test('A settled specialist run leaves no recovery target', async ({ page }) => {
  await seed(page, []);
  await connect(page, contexts['design-run']);
  await expect.poll(async () => (await tab(page)).recovery?.reference).toEqual(contexts['design-run'].reference);
  await connect(page, { ...contexts['design-run'], reference: { ...product('design-run', 'c'), run_id: 'f'.repeat(32) },
    disposition: 'completed', ineligible: true, lifecycle: { terminal: true } });
  await expect.poll(async () => (await tab(page)).recovery).toEqual({ runMode: 'design-run', state: 'eligible' });
});

for (const plan of ['same', 'changed', 'registration']) test('Language Recover with the ' + plan + ' plan', async ({ page }) => {
  const { calls, set } = await startDiscussion(page, (page, features) => languageBridge(page, features, [], true));
  const id = await activePty(page);
  const context = { runMode: 'language-run', reference: advisor, disposition: 'in_use',
    lifecycle: { run_mode: 'subagent-run', ownership: 'in_use', terminal: false } };
  await connect(page, context, id);
  await expect.poll(() => tab(page)).toMatchObject({ initializingMode: 'language-run',
    productRun: { mode: 'language-run', product: 'side', registration: 'b'.repeat(32), discussion: 'first' },
    recovery: { runMode: 'language-run', reference: advisor, state: 'eligible' } });
  await disconnect(page, id);
  if (plan === 'registration') set('publication_pending', { next_action: 'resume', recoverable: true });
  else set('recoverable', { next_action: 'resume', recoverable: true, ...(plan === 'changed' && { discussion_run_id: 'second' }) });
  const start = calls.length;
  await tabAction(row(page), 'recover');
  const operations = () => calls.slice(start).map(request => request.operation).filter(name => name !== 'observe');
  await expect.poll(operations).toEqual(['language.product', 'language.bind', ...(plan === 'same' ? ['language.resume'] : [])]);
  if (plan === 'same') {
    const resumed = calls.slice(start).find(request => request.operation === 'language.resume');
    expect(resumed.checkpoint).toMatch(/^C\d+$/);
  }
  if (plan === 'changed') {
    await expect(page.locator('.runner-status-incident').filter({ hasText: 'LANGUAGE_DISCUSSION_CHANGED' })).toHaveCount(1);
    expect(await tab(page)).toMatchObject({ manualRecoveryRequired: true, productRun: { discussion: 'first' } });
  } else {
    await expect.poll(async () => (await tab(page)).manualRecoveryRequired).toBeUndefined();
    expect((await tab(page)).productRun).toMatchObject({ product: 'side', discussion: 'first' });
  }
  // The Advisor allocation never stands in for the plan, and nothing is submitted again.
  expect(await recoveries(page)).toEqual([]);
  expect(await delivered(page)).toEqual([]);
});

test('Subagent export survives control loss, Recover and Restart', async ({ page }) => {
  await manageable(page);
  const context = contexts['subagent-run'], label = 'worker / worker_3';
  await seed(page, [context]);
  await connect(page, context);
  await expect.poll(() => exported(page)).toBe(label);
  await disconnect(page);
  expect(await exported(page)).toBe(label);
  await tabAction(row(page), 'recover');
  await expect.poll(async () => (await recoveries(page)).length).toBe(1);
  await expect.poll(async () => (await tab(page)).manualRecoveryRequired).toBeUndefined();
  expect(await exported(page)).toBe(label);
  const sessions = () => page.evaluate(() => [...window.__nativeFixture.sessions.keys()].at(-1));
  const before = await sessions();
  await tabAction(row(page), 'ready');
  await expect.poll(sessions).not.toBe(before);
  expect(await exported(page)).toBe(label);
  expect(await delivered(page)).toEqual([]);
});

test('Language export keeps its Advisor through control loss and plan restoration', async ({ page }) => {
  await manageable(page);
  const { set } = await startDiscussion(page, (page, features) => languageBridge(page, features, [], true));
  const id = await activePty(page), label = 'language_advisor / language_advisor_2';
  await connect(page, { runMode: 'language-run', reference: advisor, disposition: 'in_use',
    lifecycle: { run_mode: 'subagent-run', ownership: 'in_use', terminal: false } }, id);
  await expect.poll(() => exported(page)).toBe(label);
  await disconnect(page, id);
  expect(await exported(page)).toBe(label);
  set('recoverable', { next_action: 'resume', recoverable: true });
  await tabAction(row(page), 'recover');
  await expect.poll(async () => (await tab(page)).manualRecoveryRequired).toBeUndefined();
  expect(await exported(page)).toBe(label);
});

test('Repeated Design conversations with large Korean replies stay usable', async ({ page }) => {
  const images = generatedFixture();
  await transport(page, undefined, { auto: true, work: true, quick: true, brief: true, workMode: 'succeeded',
    design: {}, recoveryContexts: [contexts['design-run']], specialistRecovery: true, ...images });
  await configure(page);
  await launchProduct(page, 'design-run');
  await expect(quickField(page, 'Run Mode')).toHaveText('Design Run');
  const id = await activePty(page);
  await page.evaluate(async ({ id, context }) => {
    const f = window.__nativeFixture, session = f.sessions.get(id), { control, feature } = session;
    Object.assign(control.observation.design_run, { domain: 'web-app-ui', operation: 'new', concept_id: 'main', registered: false });
    f.replies = 0;
    const submit = feature.submit.bind(feature);
    feature.submit = request => {
      if (request.operation === 'work.submit') {
        f.emit(id, '배치와 색상 제안입니다. '.repeat(1500) + '\r\n대화 ' + ++f.replies + '\r\n');
        // Runner announces the turn with the previous checkpoint and writes the next one afterwards.
        if (session.connectedRecovery) f.notify(id, 'recovery.changed', f.connectedRecovery(session));
        session.connectedRecovery = { ...context,
          reference: { ...context.reference, digest: ' abc'[f.replies].repeat(64) } };
      }
      return submit(request);
    };
    await f.publish(id);
  }, { id, context: contexts['design-run'] });
  const input = page.locator('textarea[data-instruction]'), dot = row(page).locator('.status-dot');
  for (const [index, digest] of ['a', 'b', 'c'].entries()) {
    await input.fill('제안을 다듬어 주세요 ' + index);
    await input.press('Enter');
    await expect.poll(async () => (await delivered(page)).length).toBe(index + 1);
    await expect.poll(async () => (await tab(page)).recovery?.reference.digest).toBe(digest.repeat(64));
    await expect(dot).toHaveClass('status-dot idle');
    await expect(input).toBeEnabled();
    await expect(quickField(page, 'Model')).toBeEnabled();
  }
  await expect(page.locator('.runner-status-incident')).toHaveCount(0);
  await page.locator('.gallery-entry').click();
  await expect(page.locator('.gallery-tile')).not.toHaveCount(0);
});

for (const announced of [true, false]) test('A Design registration run from the terminal stays exportable '
  + (announced ? 'through its own recovery event' : 'when no recovery event announces it'), async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true, quick: true, brief: true, design: {},
    recoveryContexts: [contexts['design-run']], specialistRecovery: true });
  await configure(page);
  await launchProduct(page, 'design-run');
  await expect(quickField(page, 'Run Mode')).toHaveText('Design Run');
  const id = await activePty(page), registration = 'e'.repeat(32);
  const observe = (discussion, activity) => page.evaluate(async ({ id, discussion, activity }) => {
    const f = window.__nativeFixture, { control } = f.sessions.get(id);
    Object.assign(control.observation.design_run, { domain: 'web-app-ui', operation: 'new', concept_id: 'main',
      discussion_run_id: discussion });
    control.activity = activity;
    await f.publish(id);
  }, { id, discussion, activity });
  const reads = () => page.evaluate(id => window.__nativeFixture.sessions.get(id).recoveries
    .filter(request => request.operation === 'recovery.current').length, id);
  await observe(run, 'idle');
  await connect(page, contexts['design-run'], id);
  await expect.poll(() => exported(page)).toBe('design-run · ' + run);
  const before = await reads();

  await observe(null, 'running');
  expect(await exported(page)).toBe('design-run · ' + run);
  const context = { ...contexts['design-run'], reference: { ...product('design-run', 'c'), run_id: registration } };
  if (announced) {
    await connect(page, context, id);
    await expect.poll(() => exported(page)).toBe('design-run · ' + registration);
  }
  await page.evaluate(({ id, context }) => { window.__nativeFixture.sessions.get(id).connectedRecovery = context; },
    { id, context: { ...context, disposition: 'completed', ineligible: true, lifecycle: { terminal: true } } });
  await observe(null, 'idle');
  await expect.poll(() => exported(page)).toBe('design-run · ' + registration);
  // One read replaces a checkpoint that no event explained. Nothing polls afterwards.
  await observe(null, 'idle');
  expect(await reads() - before).toBe(announced ? 0 : 1);
  await disconnect(page, id);
  await expect(page.locator('.runner-status-incident').filter({ hasText: limit })).toHaveCount(1);
  expect(await exported(page)).toBe('design-run · ' + registration);
  expect(await delivered(page)).toEqual([]);
});
