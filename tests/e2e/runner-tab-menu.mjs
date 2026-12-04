import { activeFixtureSession, openTabMenu, tabAction } from './runner-tab-actions.mjs';

export function registerRunnerTabMenu({ test, expect, transport, configure, create }) {
  const row = (page, index = 0) => page.locator('.runner-row').nth(index);
  const commandLog = page => page.evaluate(() => window.__nativeFixture.commands);
  const draft = page => page.locator('textarea[data-instruction]');

  async function setup(page, count = 1) {
    await transport(page, undefined, { auto: true, work: true });
    await configure(page);
    for (let i = 0; i < count; i++) await create(page);
    await row(page).locator('.nav-row').click();
    const targetId = await activeFixtureSession(page);
    await page.evaluate(async targetId => {
      window.__tabMenuTarget = targetId;
      const f = window.__nativeFixture;
      const c = f.sessions.get(targetId).control;
      for (const [id, text] of [['interrupt', '/interrupt'], ['auto_resume', '/auto-resume']]) {
        c.observation.commands.push({ id, text, visible: true, enabled: true, children: [], aliases: [] });
      }
      c.features.interaction = { version: 1, operations: ['interaction.observe', 'interaction.respond'] };
      await f.publish(targetId);
    }, targetId);
    return targetId;
  }

  async function state(page, values) {
    await page.evaluate(async values => {
      const id = window.__tabMenuTarget, f = window.__nativeFixture, c = f.sessions.get(id).control;
      const o = c.observation;
      if ('interrupt' in values) o.commands.find(x => x.text === '/interrupt').enabled = values.interrupt;
      if ('resume' in values) o.commands.find(x => x.text === '/resume').enabled = values.resume;
      if ('autoCommand' in values) o.commands.find(x => x.id === 'auto_resume').enabled = values.autoCommand;
      if ('exhausted' in values) o.account_exhaustion = values.exhausted;
      if ('auto' in values) o.auto_resume = values.auto;
      if ('active' in values) {
        o.execution.owned_execution_alive = values.active;
        c.activity = values.active ? 'running' : 'idle';
      }
      if ('foreground' in values) o.attention.foreground_interaction_active = values.foreground;
      if ('connection' in values) c.state = values.connection;
      if ('receipt' in values) Object.assign(c.results.find(r => !values.command || r.command === values.command),
        { state: 'accepted', phase: 'completed', ownerStatus: values.receipt }, values.result);
      await f.publish(id);
    }, values);
  }

  test('Runner tab menu binds Interrupt and Resume to the background tab and its work context', async ({ page }) => {
    const id = await setup(page, 2);
    const target = row(page), selected = row(page, 1);
    await target.locator('.nav-row').click();
    await draft(page).fill('Unsent target draft');
    await selected.locator('.nav-row').click();
    await draft(page).fill('Unsent neighbor draft');
    const menu = await openTabMenu(target);
    await expect(menu.getByRole('menuitem')).toHaveText(['Interrupt', 'Restart', 'Rename', 'Close Tab']);
    await expect(menu.getByRole('separator')).toHaveCount(2);
    await expect(selected.locator('.nav-row')).toHaveAttribute('aria-current', 'page');
    await page.locator('header.toolbar').click({ position: { x: 2, y: 2 } });
    await expect(menu).toHaveCount(0);
    const prevented = await target.locator('.nav-row').evaluate(button => !button.dispatchEvent(
      new MouseEvent('contextmenu', { button: 2, bubbles: true, cancelable: true, clientX: innerWidth - 1, clientY: innerHeight - 1 })));
    expect(prevented).toBe(true);
    expect(await menu.evaluate(panel => {
      const rect = panel.getBoundingClientRect();
      return rect.right <= innerWidth && rect.bottom <= innerHeight;
    })).toBe(true);
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);

    await tabAction(target, 'interrupt');
    const dialog = page.getByRole('dialog', { name: 'Interrupt active work?' });
    await expect(dialog).toContainText('Runner 1');
    await expect(dialog).toContainText('depends on the Runner state');
    await expect(dialog.getByRole('button', { name: 'No', exact: true })).toBeFocused();
    await dialog.getByRole('button', { name: 'No', exact: true }).click();
    expect(await commandLog(page)).toEqual([]);

    await tabAction(target, 'interrupt');
    await state(page, { interrupt: false });
    await state(page, { interrupt: true });
    await dialog.getByRole('button', { name: 'Yes', exact: true }).click();
    expect(await commandLog(page)).toEqual([]);

    await tabAction(target, 'interrupt');
    await dialog.getByRole('button', { name: 'Yes', exact: true }).click();
    await expect.poll(() => commandLog(page)).toEqual([{ id, command: '/interrupt' }]);
    await state(page, { receipt: 'SUCCESS', interrupt: false, resume: true });
    await tabAction(target, 'resume');
    await expect.poll(() => commandLog(page)).toEqual([
      { id, command: '/interrupt' }, { id, command: '/resume' },
    ]);
    await expect(draft(page)).toHaveValue('Unsent neighbor draft');
    await target.locator('.nav-row').click();
    await expect(draft(page)).toHaveValue('Unsent target draft');
  });

  for (const expired of [false, true]) test(
    `Runner tab menu interrupts active work ${expired ? 'after the Resume completion timeout' : 'while Resume is queued'}`, async ({ page }) => {
    const id = await setup(page, 2), target = row(page);
    await draft(page).fill('Unsent target draft');
    await row(page, 1).locator('.nav-row').click();
    await page.evaluate(() => {
      const f = window.__nativeFixture, c = f.sessions.get(window.__tabMenuTarget).control;
      const invoke = window.__TAURI_INTERNALS__.invoke;
      window.__TAURI_INTERNALS__.invoke = async (operation, args) => {
        if (operation !== 'runner_command' || args.id !== window.__tabMenuTarget) return invoke(operation, args);
        const previous = c.results;
        const admission = await invoke(operation, args);
        c.results.push(...previous);
        await f.publish(args.id);
        return admission;
      };
      f.pauseWrites();
    });
    await state(page, { interrupt: false, resume: true });
    await tabAction(target, 'resume');
    await expect.poll(() => commandLog(page)).toEqual([{ id, command: '/resume' }]);
    await state(page, { active: true, interrupt: true });
    const menu = await openTabMenu(target);
    const interrupt = menu.locator('[data-context-item="interrupt"]');
    await expect(interrupt).toHaveCount(0);
    await state(page, { foreground: true });
    await page.evaluate(() => window.__nativeFixture.resumeWrites());
    await expect(interrupt).toHaveCount(0);
    await state(page, { foreground: false, interrupt: false });
    await expect(interrupt).toHaveCount(0);
    await state(page, { interrupt: true });
    await expect(interrupt).toBeVisible();
    if (expired) {
      await state(page, { command: '/resume', receipt: null,
        result: { state: 'outcome-unknown', phase: 'queued', code: 'CONTROL_COMPLETION_TIMEOUT' } });
      await expect(interrupt).toBeVisible();
      await state(page, { foreground: true });
      await expect(interrupt).toHaveCount(0);
      await state(page, { foreground: false, interrupt: false });
      await expect(interrupt).toHaveCount(0);
      await state(page, { interrupt: true });
    }
    await expect(menu.locator('[data-context-item="resume"]')).toHaveCount(0);
    await interrupt.click();
    const dialog = page.getByRole('dialog', { name: 'Interrupt active work?' });
    await expect(dialog).toContainText('Runner 1');
    await dialog.getByRole('button', { name: 'Yes', exact: true }).click();
    await expect.poll(() => commandLog(page)).toEqual([{ id, command: '/resume' }, { id, command: '/interrupt' }]);
    await expect(row(page, 1).locator('.nav-row')).toHaveAttribute('aria-current', 'page');
    await target.locator('.nav-row').click();
    if (expired) await expect(page.locator('.quick-feedback')).toContainText('CONTROL_COMPLETION_TIMEOUT');
    await state(page, { command: '/interrupt', receipt: 'SUCCESS' });
    await expect(page.locator('.quick-feedback')).toContainText('Command submitted through authenticated control.');
    await state(page, { interrupt: false, auto: { enabled: true, phase: 'waiting', mode: 'custom_interval' } });
    await tabAction(target, 'cancel');
    await expect.poll(() => commandLog(page)).toEqual([
      { id, command: '/resume' }, { id, command: '/interrupt' }, { id, command: '/auto-resume off' },
    ]);
    await state(page, { command: '/auto-resume off', receipt: 'SUCCESS', auto: { enabled: false, phase: 'off', mode: null } });
    await expect(page.locator('.quick-feedback')).toContainText('Auto Resume cancelled.');
    const reopened = await openTabMenu(target);
    const resume = reopened.locator('[data-context-item="resume"]');
    await expect(resume).toHaveCount(0);
    await state(page, { command: '/resume', receipt: 'REJECTED', result: { state: 'rejected', code: 'RESUME_FIXTURE' } });
    if (!expired) await expect(page.locator('.quick-feedback')).toContainText('RESUME_FIXTURE');
    await expect(resume).toBeVisible();
    await state(page, { interrupt: true });
    await expect(reopened.locator('[data-context-item="interrupt"]')).toBeVisible();
    await state(page, { connection: 'disconnected' });
    await expect(reopened.locator('[data-context-item="interrupt"]')).toHaveCount(0);
    await expect(resume).toHaveCount(0);
    await expect(draft(page)).toHaveValue('Unsent target draft');
  });

  for (const lostAdmission of [false, true]) test(
    `Runner tab menu blocks work when ${lostAdmission ? 'command admission is uncertain' : 'an unacknowledged command times out'}`, async ({ page }) => {
    const id = await setup(page), target = row(page);
    await state(page, { interrupt: false, resume: true });
    await page.evaluate(lost => {
      window.__nativeFixture.pauseWrites();
      if (lost) window.__nativeFixture.failWrite();
    }, lostAdmission);
    await tabAction(target, 'resume');
    await expect.poll(() => commandLog(page)).toEqual([{ id, command: '/resume' }]);
    await state(page, { receipt: null, result: { state: 'sending', phase: null } });
    await page.evaluate(() => window.__nativeFixture.resumeWrites());
    if (!lostAdmission) await state(page, { receipt: null,
      result: { state: 'outcome-unknown', phase: null, code: 'CONTROL_COMPLETION_TIMEOUT' } });
    await expect(page.locator('.quick-feedback')).toContainText(
      lostAdmission ? 'Fixture command admission receipt lost' : 'CONTROL_COMPLETION_TIMEOUT');
    await state(page, { active: true, interrupt: true });
    const menu = await openTabMenu(target);
    await expect(menu.locator('[data-context-item="interrupt"], [data-context-item="resume"]')).toHaveCount(0);
  });

  test('Runner tab menu requires observed Auto Resume state and the completed Off receipt', async ({ page }) => {
    const id = await setup(page);
    await state(page, { interrupt: false, exhausted: true, auto: { enabled: null, phase: null, mode: null } });
    const tab = row(page);
    const menu = await openTabMenu(tab);
    await expect(menu.getByRole('menuitem')).toHaveText(['Restart', 'Rename', 'Close Tab']);
    await expect(menu.getByRole('separator')).toHaveCount(1);

    await state(page, { exhausted: null, auto: { enabled: false, phase: 'off', mode: null } });
    await expect(menu.getByRole('menuitem', { name: 'Auto Resume', exact: true })).toHaveCount(0);
    await state(page, { exhausted: true });
    await expect(menu.getByRole('menuitem', { name: 'Auto Resume', exact: true })).toBeVisible();
    await state(page, { auto: { enabled: true, phase: 'waiting', mode: 'custom_interval' }, autoCommand: false });
    await expect(menu.getByRole('menuitem', { name: 'Cancel Auto Resume' })).toHaveCount(0);
    await state(page, { autoCommand: true });
    await menu.getByRole('menuitem', { name: 'Cancel Auto Resume' }).click();
    await expect.poll(() => commandLog(page)).toEqual([{ id, command: '/auto-resume off' }]);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await state(page, { auto: { enabled: false, phase: 'off', mode: null }, receipt: 'CANCELLED' });
    await expect(page.getByText('Auto Resume cancelled.', { exact: true })).toHaveCount(0);
    await state(page, { auto: { enabled: true, phase: 'waiting', mode: 'custom_interval' } });
    await tabAction(tab, 'cancel');
    await expect.poll(() => commandLog(page)).toEqual([
      { id, command: '/auto-resume off' }, { id, command: '/auto-resume off' },
    ]);
    await state(page, { receipt: 'SUCCESS' });
    await expect(page.getByText('Auto Resume cancelled.', { exact: true })).toHaveCount(0);
    await state(page, { auto: { enabled: false, phase: 'off', mode: null } });
    await expect(page.getByText('Auto Resume cancelled.', { exact: true })).toBeVisible();
  });

  test('Runner tab menu schedules and cancels a deferred restart without confirmation', async ({ page }) => {
    const id = await setup(page);
    await page.evaluate(async id => {
      const f = window.__nativeFixture;
      f.sessions.get(id).control.observation.execution.owned_execution_alive = true;
      await f.publish(id);
    }, id);
    const tab = row(page);
    const menu = await openTabMenu(tab);
    await expect(menu.getByRole('menuitem', { name: 'Schedule Restart', exact: true })).toBeVisible();
    await menu.getByRole('menuitem', { name: 'Schedule Restart', exact: true }).click();
    const progress = page.locator('[data-sidebar-group="restart"]');
    await expect(progress).toBeVisible();
    await tabAction(tab, 'pending');
    await expect(progress).toHaveCount(0);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual([]);
  });

  test('Runner tab menu opens the structured Reset time, Custom interval and Off choices', async ({ page }) => {
    await setup(page);
    await state(page, { interrupt: false, exhausted: true, auto: { enabled: false, phase: 'off', mode: null } });
    await page.evaluate(() => {
      const f = window.__nativeFixture, c = f.sessions.get(window.__tabMenuTarget).control;
      const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
      let stage = 'choice';
      window.__autoResumeResponses = [];
      bridge.invoke = async (operation, args) => {
        if (operation === 'runner_command' && args.command === '/auto-resume') {
          const result = await invoke(operation, args);
          c.results[0].state = 'pending-interaction';
          c.observation.attention.foreground_interaction_active = true;
          stage = 'choice';
          await f.publish(args.id);
          return result;
        }
        if (operation !== 'runner_feature' || args.request.feature !== 'interaction') return invoke(operation, args);
        const request = args.request.request;
        const id = Math.max(90000, ...c.features.results.map(result => result.id)) + 1;
        const choices = [['reset_time', 'Reset time'], ['custom_interval', 'Custom interval'], ['off', 'Off']]
          .map(([choice_id, label]) => ({ choice_id, label, enabled: true }));
        let reply = { interaction: { state: 'active', interaction_id: stage,
          prompt: stage === 'choice' ? 'Auto Resume' : 'Enter the interval (minutes)',
          actions: [stage === 'choice' ? 'select' : 'text', 'cancel'], choices: stage === 'choice' ? choices : [] } };
        if (request.operation === 'interaction.respond') {
          window.__autoResumeResponses.push(request);
          if (request.choice_id === 'custom_interval') stage = 'interval';
          else {
            const mode = request.choice_id ?? 'custom_interval';
            c.observation.auto_resume = mode === 'off' ? { enabled: false, phase: 'off', mode: null }
              : { enabled: true, phase: 'waiting', mode };
            c.observation.attention.foreground_interaction_active = false;
            Object.assign(c.results[0], { state: 'accepted', phase: 'completed', ownerStatus: 'SUCCESS' });
          }
          reply = { input_status: 'accepted' };
        }
        c.features.results.push({ id, feature: 'interaction', operation: request.operation, state: 'accepted', phase: 'completed', reply });
        await f.publish(args.id);
        return { state: 'submitted', id, generation: c.features.generation };
      };
    });
    const tab = row(page);
    await draft(page).fill('Unsent configuration draft');
    for (const choice of ['Reset time', 'Custom interval', 'Off']) {
      await state(page, { auto: { enabled: false, phase: 'off', mode: null } });
      await tabAction(tab, 'configure');
      const panel = page.locator('.quick-interaction');
      await expect(panel.getByRole('button')).toHaveText(['Reset time', 'Custom interval', 'Off', 'Cancel']);
      await panel.getByRole('button', { name: choice, exact: true }).click();
      if (choice === 'Custom interval') {
        await panel.getByRole('textbox', { name: 'Enter the interval (minutes)' }).fill('17');
        await panel.getByRole('button', { name: 'Send response' }).click();
      }
      await expect(panel).toHaveCount(0);
    }
    const responses = await page.evaluate(() => window.__autoResumeResponses);
    expect(responses.map(({ interaction_id, choice_id, text }) => [interaction_id, choice_id ?? text])).toEqual([
      ['choice', 'reset_time'], ['choice', 'custom_interval'], ['interval', '17'], ['choice', 'off'],
    ]);
    await expect(draft(page)).toHaveValue('Unsent configuration draft');
  });
}
