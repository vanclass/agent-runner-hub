import { test, expect, useRunnerTestSettings, transport, configure, create } from './runner-test-setup.mjs';
import { entry } from './single-entry-fixture.mjs';
import { drop } from './composer-drop.mjs';
import { quickField, quickMenu } from './quick-settings-actions.mjs';

useRunnerTestSettings();

const roles = Array.from({ length: 12 }, (_, index) => ({
  id: 'role-' + index, label: 'Choice ' + index, description: 'Details ' + index,
  dialogue: index === 0 || index === 2 || index === 4, specialist: index === 1 || index === 2,
  handoff: index !== 0, enabled: index !== 4, disabled_reason: index === 4 ? 'Missing definition' : '',
}));
async function open(page, runResult = 'rejected') {
  await transport(page, undefined, { work: true, auto: true, quick: true, quickConfirm: true, brief: true,
    runResult, roles, destinationCatalogs: ['subagent_roles'] });
  await configure(page);
  await create(page);
  const mode = quickField(page, 'Run Mode');
  await mode.click();
  await quickMenu(page).locator('[value="subagent-run"]').click();
  await expect(quickMenu(page).locator('[value="role-11"]')).toBeVisible();
  return mode;
}

test('role page uses completed catalog, navigation and inert cancellation', async ({ page }) => {
  const mode = await open(page);
  const menu = quickMenu(page);
  await expect(menu.locator('[value="role-4"]')).toHaveAttribute('aria-disabled', 'true');
  await expect(menu.locator('[value="role-4"]')).toContainText('Details 4Missing definition');
  await page.keyboard.press('End');
  await expect(menu.locator('[value="role-11"]')).toBeFocused();
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  expect(await menu.locator('.quick-option').evaluateAll(rows => rows.map(row => row.value))).toEqual([
    'pure-direct-run', 'direct-run', 'task-run', 'issue-run', 'automatic_art_director', 'subagent-run',
  ]);
  await menu.locator('[value="subagent-run"]').click();
  await page.keyboard.press('Escape');
  await expect(mode).toBeFocused();
  expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').run.requests)).toEqual([]);
});

test('rejected role leaves the applied mode and draft intact', async ({ page }) => {
  const mode = await open(page);
  await page.keyboard.press('Escape');
  const input = page.locator('textarea[data-instruction]');
  await input.fill('Keep this');
  await drop(page, ['/fixture/image.png']);
  await expect(page.locator('.attachment-chip')).toContainText('image.png');
  await mode.click();
  await quickMenu(page).locator('[value="subagent-run"]').click();
  await quickMenu(page).locator('[value="role-0"]').click();
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').run.requests))
    .toEqual([{ operation: 'run.invoke', api_version: 1 }]);
  await expect(mode).toHaveText('Subagent Run');
  await expect(input).toHaveValue('Keep this');
  await expect(page.locator('.attachment-chip')).toContainText('image.png');
  await expect(input).toBeEnabled();
});

async function handoff(page, mode, label) {
  await mode.click();
  await quickMenu(page).locator('[value="subagent-run"]').click();
  await quickMenu(page).getByText(label, { exact: true }).click();
  await expect(page.locator('.quick-interaction, .quick-feedback, .role-handoff')).toHaveCount(0);
  const input = page.locator('textarea[data-instruction]');
  await expect(input).toHaveAttribute('aria-label', 'Send response');
  return input;
}

test('formal interaction cancellation preserves a draft and does not submit Work', async ({ page }) => {
  const mode = await open(page);
  await page.keyboard.press('Escape');
  const input = page.locator('textarea[data-instruction]');
  await input.fill('Keep these references');
  await page.evaluate(async () => {
    const fixture = window.__nativeFixture, session = fixture.sessions.get('pty-1');
    session.feature.config.current.run_mode = 'subagent-run';
    session.control.observation.subagent_run = { session_state: 'awaiting_input', role_id: 'role-1',
      subagent_run_id: '', invocation_id: '', input_ready: true };
    await fixture.publish('pty-1');
  });
  await expect(mode).toHaveText('Choice 1');
  await expect(input).toHaveAttribute('placeholder', /investigate/);
  await (await handoff(page, mode, 'Formal input')).press('Escape');
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.handoffResponse?.action))
    .toBe('cancel');
  await expect(input).toHaveValue('Keep these references');
  await expect(input).toBeEnabled();
  expect(await page.evaluate(() => window.__nativeFixture.commands.map(c => c.command))).toEqual(['/handoff']);
  expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.requests
    .filter(r => r.operation === 'work.submit'))).toEqual([]);
});

test('report-only input passes the current structured choice and retains text', async ({ page }) => {
  const mode = await open(page);
  await page.keyboard.press('Escape');
  const input = page.locator('textarea[data-instruction]');
  await input.fill('Keep this draft');
  await page.evaluate(async () => {
    const fixture = window.__nativeFixture, session = fixture.sessions.get('pty-1');
    session.feature.config.current.run_mode = 'subagent-run';
    session.control.observation.subagent_run = { session_state: 'awaiting_input', role_id: 'role-3',
      subagent_run_id: '', invocation_id: '', input_ready: true };
    await fixture.publish('pty-1');
  });
  await expect(mode).toHaveText('Choice 3');
  await expect(input).toBeDisabled();
  const answer = await handoff(page, mode, 'Select report');
  await expect(page.locator('.xterm-rows')).toContainText('Report 7');
  await answer.fill('1');
  await answer.press('Enter');
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.handoffResponse?.action))
    .toBe('select');
  await expect(page.locator('.quick-interaction')).toHaveCount(0);
  await expect(input).toHaveValue('Keep this draft');
  expect(await page.evaluate(() => window.__nativeFixture.commands.map(c => c.command))).toEqual(['/handoff']);
});

test('restored preference, recovered workload and Provider observations follow the live role', async ({ page }) => {
  const mode = await open(page);
  await page.keyboard.press('Escape');
  const observe = (id, workload, provider) => page.evaluate(async ({ id, workload, provider }) => {
    const f = window.__nativeFixture, s = f.sessions.get('pty-1'), config = s.feature.config;
    config.current.run_mode = 'subagent-run';
    config.current.account = config.accounts.find(a => a.agent_id === provider);
    s.control.observation.subagent_run = { role_id: id, session_state: workload ? 'turn_completed' : 'awaiting_input',
      input_ready: true, subagent_run_id: workload, invocation_id: workload && 'turn', active: false };
    await f.publish('pty-1');
  }, { id, workload, provider });
  await observe('role-0', '', 'codex');
  await expect(mode).toHaveText('Choice 0');
  await observe('role-2', 'recovered', 'codex');
  await expect(mode).toHaveText('Choice 2');
  await expect(page.locator('textarea[data-instruction]')).toHaveAttribute('placeholder', /source-bound/);
  await observe('role-1', '', 'claude');
  await expect(mode).toHaveText('Choice 1');
  expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').run.requests)).toEqual([]);
  expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.config.requests
    .filter(r => r.catalog === 'subagent_roles' && r.offset === 0).map(r => r.agent_id))).toEqual(['codex', 'claude']);
});

test('reserving a mode does not start or reserve a role interaction', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async row => {
    const { RunnerRoleSelection } = await import('/src/hub/RunnerRoleSelection.ts');
    const calls = [], control = {
      config: { roles: [row], observedAgentId: 'codex' },
      snapshot: { features: { generation: 1, interaction: {}, run: { run_modes: ['subagent-run'] } },
        observation: { run_mode: 'task-run' } },
      commands: { canRunTyped: true, runTyped: () => calls.push('run') },
    };
    const quick = { confirmation: {}, setting: () => ({ reason: '' }), feedback: { changed() {}, report() {} },
      change: desired => {
        calls.push(desired);
        return { application: { verification: 'verified', plan: { steps: ['run_mode'] },
          result: { apply_status: 'applied', results: [
            { setting: 'run_mode', outcome: 'success', reservation_outcome: 'registered' }] } } };
      } };
    const selection = new RunnerRoleSelection(control, quick);
    await selection.select(row);
    return { calls, pending: selection.pending };
  }, roles[0]);
  expect(result).toEqual({ calls: [{ run_mode: 'subagent-run' }], pending: false });
});

test('Single Entry keeps only applicable completed roles when the collector exits', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async rows => {
    const { i18n } = await import('/src/hub/i18n.ts');
    const { RunnerOptionCatalogs, SingleEntryCatalogs, roleSelector } = await import('/src/hub/RunnerOptionCatalogs.ts');
    const entry = new SingleEntryCatalogs();
    const publish = () => {
      const collector = new RunnerOptionCatalogs(() => {}, entry);
      collector.publishRoles('/install', JSON.stringify(roleSelector('codex')), collector.beginCollection(), rows);
    };
    await i18n.changeLanguage('en');
    publish();
    const registered = entry.quickSettings('/install').roles;
    const qualified = entry.quickSettings('/install', 'codex').roles;
    await i18n.changeLanguage('ko');
    const missing = entry.quickSettings('/install', 'codex').roles;
    await i18n.changeLanguage('en');
    return [registered.every(row => !('enabled' in row)), qualified[4].enabled, !!missing,
      !!entry.quickSettings('/other').roles, !!entry.quickSettings('/install', 'claude').roles,
      entry.quickSettings('/install', 'codex').roles.map(row => row.id)];
  }, roles);
  expect(result).toEqual([true, false, false, false, false, roles.map(row => row.id)]);
});

test('Single Entry unavailable discovery offers no fabricated roles', async ({ page }) => {
  await transport(page, undefined, { work: true, auto: true, quick: true });
  await configure(page);
  await quickField(page, 'Run Mode').click();
  await quickMenu(page).locator('[value="subagent-run"]').click();
  await expect(quickMenu(page)).toContainText('No verified choices');
  await expect(quickMenu(page).locator('.quick-option')).toHaveCount(1);
});

test('Single Entry rejects unavailable Provider definition and restores unsent references', async ({ page }) => {
  const mode = await entryRole(page, 4);
  const input = page.locator('textarea[data-instruction]');
  await input.fill('Unsatisfied definition');
  await drop(page, ['/fixture/image.png']);
  await expect(page.locator('.attachment-chip')).toContainText('image.png');
  await input.press('Enter');
  await page.getByRole('main', { name: 'Runner workspace', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
  await page.getByRole('button', { name: /Restore failed draft/ }).click();
  await expect(mode).toHaveText('Choice 4');
  await expect(input).toHaveValue('Unsatisfied definition');
  await expect(page.locator('.attachment-chip')).toContainText('image.png');
  expect(await page.evaluate(() => window.__nativeFixture.deliveredSets)).toEqual([]);
});

async function entryRole(page, id) {
  await transport(page, undefined, { work: true, auto: true, quick: true, quickConfirm: true, brief: true,
    runResult: 'pending', roles, destinationCatalogs: ['subagent_roles'] });
  await configure(page);
  const mode = quickField(page, 'Run Mode');
  await mode.click();
  await quickMenu(page).locator('[value="subagent-run"]').click();
  await quickMenu(page).locator('[value="role-' + id + '"]').click();
  await expect(mode).toHaveText('Choice ' + id);
  return mode;
}

for (const outcome of ['success', 'unknown', 'cancelled', 'wrong']) test('Single Entry role ' + outcome, async ({ page }) => {
  const mode = await entryRole(page, 0);
  await roleInteraction(page, outcome);
  const input = page.locator('textarea[data-instruction]');
  await input.fill('Ask once');
  await input.press('Enter');
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.answers.length)).toBe(1);
  if (outcome === 'success') {
    await expect.poll(() => page.evaluate(() => window.__nativeFixture.deliveredSets.length)).toBe(1);
  } else {
    await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
    await expect(mode).toHaveText('Choice 0');
    await page.getByRole('button', { name: /Restore failed draft/ }).click();
    await expect(input).toHaveValue('Ask once');
    expect(await page.evaluate(() => window.__nativeFixture.deliveredSets.length)).toBe(0);
  }
});

test('Single Entry restores specialist preselection without Run and opens formal input on assignment', async ({ page }) => {
  const mode = await entryRole(page, 1);
  await page.reload();
  await expect(mode).toHaveText('Choice 1');
  const input = page.locator('textarea[data-instruction]');
  await expect(input).toHaveAttribute('placeholder', /investigate/);
  expect(await page.evaluate(() => [...window.__nativeFixture.sessions.values()].flatMap(s => s.run.requests))).toEqual([]);
  await input.fill('Keep through cancellation');
  await roleInteraction(page, 'success');
  await (await handoff(page, mode, 'Formal input')).press('Escape');
  await expect.poll(() => page.evaluate(() => [...window.__nativeFixture.sessions.values()]
    .some(s => s.feature.handoffResponse?.action === 'cancel'))).toBe(true);
  expect(await page.evaluate(() => window.__nativeFixture.commands.map(c => c.command))).toEqual(['/handoff']);
  await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
  await expect(input).toHaveValue('Keep through cancellation');
  await input.press('Enter');
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.deliveredSets.length)).toBe(2);
});

test('Explicitly unbound Single Entry refuses the bound fixture before selecting any role', async ({ page }) => {
  const mode = await entryRole(page, 0);
  await page.locator('.quick-grid button[name="location"]').click();
  await expect(quickMenu(page)).not.toContainText('Direct / Pure Direct');
  await expect(quickMenu(page).locator('form')).toHaveCount(0);
  await expect(quickMenu(page).locator('[value="project:Exact"]')).toBeVisible();
  await quickMenu(page).locator('.quick-option[value=""]').click();
  await page.reload();
  await expect(mode).toHaveText('Choice 0');
  const input = page.locator('textarea[data-instruction]');
  await input.fill('Require no Target');
  await input.press('Enter');
  await page.getByRole('main', { name: 'Runner workspace', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
  await page.getByRole('button', { name: /Restore failed draft/ }).click();
  await expect(input).toHaveValue('Require no Target');
  expect(await page.evaluate(() => [...window.__nativeFixture.sessions.values()].flatMap(s => s.run.requests))).toEqual([]);
  expect(await page.evaluate(() => window.__nativeFixture.deliveredSets)).toEqual([]);
});

for (const same of [true, false]) test('Single Entry retained role match ' + same, async ({ page }) => {
  await entryRole(page, 0);
  await create(page);
  await page.evaluate(async same => {
    const f = window.__nativeFixture, s = f.sessions.get('pty-1');
    s.feature.config.current.run_mode = 'subagent-run';
    s.control.observation.subagent_run = { role_id: same ? 'role-0' : 'role-1', session_state: 'turn_completed',
      input_ready: true, subagent_run_id: 'original', invocation_id: 'turn', active: false };
    await f.publish('pty-1');
  }, same);
  await entry(page, 'Continue only the selected conversation');
  await roleInteraction(page, 'success');
  await page.locator('textarea[data-instruction]').press('Enter');
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.deliveredSets.map(s => s.id)))
    .toEqual([same ? 'pty-1' : expect.not.stringMatching(/^pty-1$/)]);
  expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').run.requests)).toEqual([]);
});

for (const match of [true, false]) test('Single Entry pinned Target match ' + match, async ({ page }) => {
  await entryRole(page, 0);
  await create(page);
  await page.evaluate(async () => {
    const f = window.__nativeFixture, s = f.sessions.get('pty-1');
    s.feature.config.current.run_mode = 'subagent-run';
    s.control.observation.subagent_run = { role_id: 'role-0', session_state: 'turn_completed',
      input_ready: true, subagent_run_id: 'original', invocation_id: 'turn', active: false,
      selection: { profile: 'first', model: 'm0', reasoning_effort: 'medium', service_tier: 'default',
        target: { owner: 'Project', project: 'Exact' }, source: 'pinned' } };
    await f.publish('pty-1');
  });
  await entry(page, 'Respect the pinned Project');
  await page.locator('.quick-grid button[name="location"]').click();
  await quickMenu(page).locator(match ? '[value="project:Exact"]' : '[value="workspace"]').click();
  await roleInteraction(page, 'success');
  await page.locator('textarea[data-instruction]').press('Enter');
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.deliveredSets.map(s => s.id)))
    .toEqual([match ? 'pty-1' : expect.not.stringMatching(/^pty-1$/)]);
  expect(await page.evaluate(() => {
    const s = window.__nativeFixture.sessions.get('pty-1');
    return [s.feature.config.current.target, s.control.observation.subagent_run.subagent_run_id, s.run.requests];
  })).toEqual(['workspace', 'original', []]);
});

test('Single Entry compares retained execution at allocation and admission', async ({ page }) => {
  await transport(page);
  await page.goto('/');
  const results = await page.evaluate(async roles => {
    const { SingleEntry } = await import('/src/hub/singleEntry.ts');
    const { RunnerRoleSelection } = await import('/src/hub/RunnerRoleSelection.ts');
    const account = { agent_id: 'codex', profile_name: 'first' };
    const pin = { profile: 'first', model: 'resolved', reasoning_effort: 'high', service_tier: 'fast',
      source: 'pinned', target: null };
    const request = { account, modelProvider: 'codex', model: 'resolved', reasoning: 'high', tier: 'fast', target: null };
    async function attempt(execution, selection, late, effective = 'resolved') {
      const live = { selection, role_id: 'role-2', input_ready: true, subagent_run_id: 'original', invocation_id: 'turn' };
      const observation = { subagent_run: live, run_mode: 'subagent-run', selection: { agent_id: 'codex' } };
      const config = { observedAgentId: 'codex', roles, requireRoles: async () => {},
        settings: { target: 'workspace', model: { id: 'other' }, service_tier: 'default' },
        capability: { latest_model_selection: true },
        optionsFor: a => a.profile_name === 'first' && ({ options: { models: [
          { id: 'Latest', agent_id: 'codex', effective_id: effective },
        ] } }) };
      let token, outcome = 'blocked';
      const control = { config, authenticatedConnection: { session: 'one' }, observationFresh: true,
        snapshot: { state: 'ready', observation, features: { interaction: true } },
        fresh: async () => {}, when: async check => check(),
        tabCommand: (_, owner) => ({ state: token === owner ? 'available' : 'blocked' }) };
      const quick = { confirmation: { handoff: async check => {
        if (late === 'formal') live.selection = { ...pin, profile: 'changed' };
        if (check()) outcome = 'handoff';
        return outcome === 'handoff';
      } } };
      const session = { control, quick, roles: new RunnerRoleSelection(control, quick),
        view: { id: 'original', status: 'running' }, assignmentAvailable: true, actions: { reuse: () => true },
        reserve: owner => !!(token = owner), ownsAssignment: owner => token === owner,
        release: () => { token = undefined; }, showDiagnostic: () => {} };
      const entry = new SingleEntry(() => [session], () => { throw Error('unexpected launch'); },
        () => {}, { allocationPolicy: 'reuse-idle', roleId: 'role-2', runMode: 'subagent-run', execution },
        () => {}, () => ({ roles }));
      entry.setDraft('keep me');
      if (late === 'work') {
        entry.attachments.select(['/fixture/reference.txt']);
        await entry.submit(undefined, () => { live.selection = { ...pin, model: 'changed' }; });
        entry.restoreFailedDraft();
        return [entry.runnerId, entry.draft, entry.attachments.checkpoint().map(item => item.path), !!token];
      }
      await entry.handoff(undefined, () => {});
      return entry.runnerId ? outcome : 'excluded';
    }
    const latest = { ...request, model: 'Latest' };
    const mismatches = [{ profile: 'second' }, { model: 'other' }, { reasoning_effort: 'low' },
      { service_tier: 'default' }, { target: { owner: 'Project', project: 'Exact' } },
      { target: { owner: 'Workspace', project: '' } }, { target: undefined }, { source: 'next' }];
    return {
      match: await attempt(request, pin),
      omitted: await attempt({ tier: 'fast' }, { ...pin, profile: 'second', model: 'other' }),
      mismatch: await Promise.all(mismatches.map(delta => attempt(request, { ...pin, ...delta }))),
      absent: await attempt({ target: null }, undefined),
      latest: await attempt(latest, pin),
      changed: await attempt(latest, pin, undefined, 'new'),
      unresolved: await attempt(latest, pin, undefined, ''),
      formal: await attempt(request, pin, 'formal'),
      work: await attempt(request, pin, 'work'),
    };
  }, roles);
  expect(results).toEqual({ match: 'handoff', omitted: 'handoff', mismatch: Array(8).fill('excluded'),
    absent: 'excluded', latest: 'handoff', changed: 'excluded', unresolved: 'excluded',
    formal: 'blocked', work: ['original', 'keep me', ['/fixture/reference.txt'], false] });
});

async function roleInteraction(page, outcome) {
  await page.evaluate(({ roles, outcome }) => {
    const fixture = window.__nativeFixture, bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    fixture.answers = [];
    bridge.invoke = async (command, args) => {
      if (command === 'pty_write' && outcome === 'ambiguous') {
        const response = await invoke(command, args);
        const { control, run } = fixture.sessions.get(args.id);
        control.observation.attention.foreground_interaction_active = false;
        Object.assign(run.run, { initiation_status: 'not_started', dispatch_status: 'returned', owner_status: 'CANCELLED' });
        run.mode = 'role';
        await fixture.publish(args.id);
        return response;
      }
      if (command !== 'runner_feature') return invoke(command, args);
      const { feature, request } = args.request;
      const session = fixture.sessions.get(args.id), { control, run } = session;
      if (feature === 'run' && request.operation === 'run.invoke') {
        const admission = await invoke(command, args);
        control.observation.attention.foreground_interaction_active = true;
        await fixture.publish(args.id);
        return admission;
      }
      if (feature !== 'interaction' || control.results[0]?.command === '/handoff') return invoke(command, args);
      if (outcome === 'stale' && request.operation === 'interaction.respond') {
        fixture.answers.push(request);
        const id = 10000 + control.features.results.length;
        control.features.results.push({ id, feature, operation: request.operation, state: 'rejected',
          admission: 'queued', phase: 'completed', code: 'STALE_INTERACTION', reply: { outcome_unknown: false } });
        await fixture.publish(args.id);
        return { state: 'submitted', id, generation: control.features.generation };
      }
      const choices = roles.map(({ id, ...row }, i) => ({ ...row, choice_id: 'opaque-' + i })).reverse();
      choices[0].description = 'Other language';
      if (outcome === 'ambiguous') choices[0].label = choices[1].label;
      const result = { id: 10000 + control.features.results.length, feature, operation: request.operation,
        admission: 'queued', phase: 'completed', state: 'accepted' };
      if (request.operation === 'interaction.observe') result.reply = { interaction: {
        state: 'active', interaction_id: 'live', prompt: 'Current choices', actions: ['select', 'cancel'], choices } };
      else {
        fixture.answers.push(request);
        if (outcome === 'unknown') result.state = 'outcome-unknown';
        else {
          control.observation.attention.foreground_interaction_active = false;
          const selected = request.action === 'select' && outcome !== 'cancelled';
          const role = { role_id: outcome === 'wrong' ? 'role-1' : 'role-' + request.choice_id.slice(7), session_state: 'awaiting_input', subagent_run_id: '', invocation_id: '', input_ready: true };
          if (selected) control.observation.subagent_run = role;
          Object.assign(run.run, { ...role, initiation_status: 'not_started', dispatch_status: 'returned',
            owner_status: selected ? 'SUCCESS' : 'CANCELLED' });
          run.mode = 'role';
          result.reply = { outcome_unknown: false };
        }
      }
      control.features.results.push(result);
      await fixture.publish(args.id);
      return { state: 'submitted', id: result.id, generation: control.features.generation };
    };
  }, { roles, outcome });
}

for (const outcome of ['success', 'ambiguous', 'stale', 'unknown']) test('owned role interaction ' + outcome, async ({ page }) => {
  const mode = await open(page, 'pending');
  await roleInteraction(page, outcome);
  await quickMenu(page).locator('[value="role-0"]').click();
  const answers = () => page.evaluate(() => window.__nativeFixture.answers);
  if (outcome === 'ambiguous') {
    const input = page.locator('textarea[data-instruction]');
    await expect(input).toHaveAttribute('aria-label', 'Send response');
    await expect(input).toBeEnabled();
    expect(await answers()).toEqual([]);
    await input.press('Escape');
    await expect.poll(() => page.evaluate(() => window.__nativeFixture.writes.length)).toBe(1);
    await expect(input).not.toHaveAttribute('aria-label', 'Send response');
    await expect(mode).toHaveAttribute('aria-disabled', 'false');
    await expect(mode).toHaveText('Subagent Run');
    return;
  }
  await expect.poll(answers).toEqual([{ operation: 'interaction.respond', api_version: 1,
    interaction_id: 'live', action: 'select', choice_id: 'opaque-0' }]);
  if (outcome === 'stale') {
    await expect(page.locator('textarea[data-instruction]')).toBeEnabled();
    await expect(mode).toHaveText('Subagent Run');
    await expect(mode).toHaveAttribute('aria-disabled', 'true');
    expect(await answers()).toHaveLength(1);
    return;
  }
  if (outcome === 'unknown') {
    await expect(mode).toHaveAttribute('aria-disabled', 'true');
    await expect(mode).toHaveText('Subagent Run');
    await page.evaluate(async () => {
      const fixture = window.__nativeFixture, s = fixture.sessions.get('pty-1');
      s.control.observation.subagent_run = { role_id: 'role-0', session_state: 'awaiting_input',
        invocation_id: '', subagent_run_id: '', input_ready: true };
      await fixture.publish('pty-1');
    });
    await expect(mode).toHaveText('Subagent Run');
    await page.evaluate(() => {
      const { run } = window.__nativeFixture.sessions.get('pty-1');
      Object.assign(run.run, { role_id: 'role-0', session_state: 'awaiting_input',
        initiation_status: 'not_started', dispatch_status: 'returned', owner_status: 'SUCCESS' });
      run.mode = 'role';
    });
    await expect(mode).toHaveText('Choice 0');
    expect(await answers()).toHaveLength(1);
    return;
  }
  await expect(mode).toHaveText('Choice 0');
  await expect(mode).toHaveAttribute('title', /Subagent Run.*role-0/);
  await page.evaluate(async () => {
    const fixture = window.__nativeFixture;
    Object.assign(fixture.sessions.get('pty-1').control.observation.subagent_run,
      { subagent_run_id: 'recovered', invocation_id: 'existing', session_state: 'turn_completed' });
    await fixture.publish('pty-1');
  });
  await mode.click();
  await quickMenu(page).locator('[value="subagent-run"]').click();
  const selected = quickMenu(page).locator('[value="role-0"]');
  await expect(selected).toHaveAttribute('aria-current', 'true');
  await selected.click();
  expect(await answers()).toHaveLength(1);
  await mode.click();
  await quickMenu(page).locator('[value="subagent-run"]').click();
  await quickMenu(page).getByText('New session with Choice 0').click();
  await expect.poll(answers).toHaveLength(2);
  await expect(mode).toBeEnabled();
  await page.evaluate(async () => {
    const fixture = window.__nativeFixture;
    fixture.sessions.get('pty-1').control.observation.subagent_run.role_id = 'role-3';
    await fixture.publish('pty-1');
  });
  await expect(mode).toHaveText('Choice 3');
  await expect(page.locator('textarea[data-instruction]')).toBeDisabled();
  await quickField(page, 'Run Mode').click();
  await quickMenu(page).locator('[value="subagent-run"]').click();
  await expect(quickMenu(page).getByText('Select report', { exact: true })).toBeVisible();
  await page.evaluate(async () => {
    const fixture = window.__nativeFixture;
    fixture.sessions.get('pty-1').control.observation.subagent_run.role_id = '';
    await fixture.publish('pty-1');
  });
  await expect(mode).toHaveText('Subagent Run');
});

test('localized role pages and opaque choice matching reject ambiguity and crossed pages', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async rows => {
    const { destinationPage } = await import('/src/hub/runnerConfigContract.ts');
    const { roleChoice } = await import('/src/hub/RunnerRoleSelection.ts');
    const selector = { catalog: 'subagent_roles', locale: 'ko' };
    const page = { api_version: 1, agent_id: null, account: null, locale: 'ko', options_revision: 'a'.repeat(64),
      options: { subagent_roles: rows.map(({ enabled, disabled_reason, ...row }) => row) },
      options_page: { offset: 0, next_offset: null, totals: { subagent_roles: rows.length } } };
    const first = destinationPage(page, selector, 0, rows.length);
    const view = { actions: ['select'], choices: rows.map((row, i) => ({ ...row, choice_id: 'token-' + i })).reverse() };
    const match = () => roleChoice(rows, rows[0], view);
    const exact = match();
    view.choices.at(-1).enabled = false;
    const disabled = match();
    view.choices[0] = { ...view.choices.at(-1), enabled: true };
    return [first.roles.length, !!destinationPage(page, { ...selector, locale: 'en' }, 0, rows.length),
      !!destinationPage(page, selector, 0, rows.length, { ...first, revision: 'b'.repeat(64) }),
      exact, !!disabled, !!match()];
  }, roles);
  expect(result).toEqual([12, false, false, 'token-0', false, false]);
});
