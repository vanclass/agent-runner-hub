import { appItem, openAppMenu, chooseAppPreference } from './application-menu.mjs';
import { chooseQuick, expectQuickChoice, quickField } from './quick-settings-actions.mjs';
export function registerHubSelectionUI({ test, expect, transport, configure, create }) {
  const key = 'agent-runner-hub.preferences.v1';
  test('new unbound native session retains complete candidates without repeated inspection', async ({ page }) => {
    await transport(page, undefined, { auto: true, work: true });
    await page.addInitScript(() => {
      const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
      native.invoke = async (command, args) => {
        const result = await invoke(command, args);
        if (command === 'pty_open') window.__nativeFixture.sessions.get(result).feature.config.current.target = '';
        if (command === 'runner_observe') result.observation.target = { binding_state: 'unset', owner: '', project: '' };
        return result;
      };
    });
    await configure(page);
    await expectQuickChoice(page, 'Account', 'first');
    const count = () => page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.config.requests.length);
    const settled = await count();
    await page.waitForTimeout(1000);
    expect(await count()).toBe(settled);
    await chooseQuick(page, 'Project / Target', 'Exact');
    await chooseQuick(page, 'Account', 'first');
    await chooseQuick(page, 'Run Mode', 'Issue Run');
    expect(await page.evaluate(() => [...window.__nativeFixture.sessions.values()].every(s =>
      s.feature.requests.every(r => r.operation !== 'work.submit')
      && s.feature.config.requests.every(r => r.operation === 'session_config.inspect')))).toBe(true);
  });
  test('Single Entry keeps its Provider when its authenticated source changes', async ({ page }) => {
    await transport(page, undefined, { auto: true, work: true, quick: true });
    await configure(page);
    await expectQuickChoice(page, 'Model', 'm0');
    await page.evaluate(async () => {
      const spare = window.__nativeFixture.sessions.get('pty-1');
      spare.feature.config.current.account = { agent_id: 'claude', profile_name: 'first' };
      await window.__nativeFixture.publish('pty-1', true);
    });
    await expect(quickField(page, 'Provider')).toHaveText('Codex');
    await expectQuickChoice(page, 'Model', 'm0');
  });
  test('pending Hub initialization preserves the allocation policy edit', async ({ page }) => {
    await transport(page, undefined, { auto: true, work: true }); await page.goto('/');
    await page.evaluate(() => {
      const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
      native.invoke = (command, args) => {
        if (command === 'runner_feature' && args.request.feature === 'session_config')
          window.__nativeFixture.sessions.get(args.id).feature.config.hold = true;
        return invoke(command, args);
      };
      window.__releaseInspection = () => { native.invoke = invoke; };
    });
    await page.getByRole('textbox', { name: 'AgentRunner location', exact: true }).fill('/fixture/install');
    await page.getByRole('button', { name: 'Verify and Start', exact: true }).click();
    await expect.poll(() => page.evaluate(() => [...window.__nativeFixture.sessions.values()]
      .some(s => s.feature?.config.requests.length > 0))).toBe(true);

    await chooseAppPreference(page, 'runner', 'allocation', 'reuse-idle');
    await page.keyboard.press('Escape');
    await page.evaluate(() => {
      window.__releaseInspection();
      for (const s of window.__nativeFixture.sessions.values()) { s.feature.config.hold = false; s.feature.config.complete(); }
    });
    await expect(quickField(page, 'Model')).toHaveText('m0');
    await openAppMenu(page, 'runner');
    await expect(appItem(page, 'allocation').locator('.menu-value')).toHaveText('Reuse any idle Runner');
    await page.keyboard.press('Escape');
    expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)).singleEntry.allocationPolicy, key)).toBe('reuse-idle');
    expect(await page.evaluate(() => [...window.__nativeFixture.sessions.values()].every(s =>
      s.feature.requests.every(r => r.operation === 'work.list')
      && s.feature.config.requests.every(r => r.operation === 'session_config.inspect')))).toBe(true);
  });
}
