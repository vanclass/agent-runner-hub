import { chooseQuick, expectQuickChoice, quickField, setQuickRoot } from './quick-settings-actions.mjs';
import { drop } from './composer-attachments.mjs';
export function registerSessionConfigUI({ test, expect, transport, configure }) {
  const composer = page => page.locator('textarea[data-instruction]');
  const send = page => composer(page).press('Enter');
  async function open(page, options = {}) {
    await transport(page, undefined, { auto: true, work: true, ...options }); await configure(page);
    await expectQuickChoice(page, 'Model', 'm0');
    await page.getByRole('button', { name: 'New Runner', exact: true }).click();
    await quickField(page, 'Run Mode').focus();
    await expect(quickField(page, 'Run Mode')).toBeEnabled();
  }
  test('session submission uses confirmed Quick Settings on its own tab', async ({ page }) => {
    await open(page, { quick: true });
    await page.getByRole('button', { name: 'New Runner', exact: true }).click();
    await page.locator('.runner-row').filter({ hasText: 'Runner 1' }).locator('.nav-row').click();
    const terminal = page.locator('.xterm-rows');
    await expect(terminal).toContainText(/pty-\d+:/);
    const owner = (await terminal.innerText()).match(/pty-\d+/)[0];
    await chooseQuick(page, 'Model', 'm2');
    await chooseQuick(page, 'Reasoning effort', 'high');
    await page.getByRole('button', { name: 'Fast off', exact: true }).click();
    await chooseQuick(page, 'Project / Target', 'Exact');
    await chooseQuick(page, 'Run Mode', 'Direct Run');
    await setQuickRoot(page, 'C:/explicit-root');
    const read = () => page.evaluate(owner => {
      const { sessions, writes, observationReads } = window.__nativeFixture;
      const records = [...sessions.entries()].map(([id, session]) => {
        const { config, requests } = session.feature;
        return { settings: config.current, applies: config.requests.filter(r => r.operation.endsWith('.apply')), requests };
      });
      const index = [...sessions.keys()].indexOf(owner);
      return { tabs: [records[index], ...records.filter((_, position) => position !== index)], writes, observationReads };
    }, owner);
    await expect(quickField(page, 'Direct / Pure Direct Root')).toHaveText('C:/explicit-root');
    const before = await read();
    await composer(page).fill('exact once\n안녕 🌍');
    await send(page);
    await expect(composer(page)).toHaveValue('');
    const { tabs: [submitted, peer], writes, observationReads } = await read();
    expect(observationReads).toEqual(before.observationReads);
    expect(submitted.settings).toEqual({ target: 'project:Exact', account: { agent_id: 'codex', profile_name: 'first' },
      model: { id: 'm2', reasoning_effort: 'high' }, service_tier: 'fast', run_mode: 'direct-run', root: 'C:/explicit-root' });
    expect(submitted.applies).toEqual(before.tabs[0].applies);
    expect(submitted.requests.filter(r => r.operation === 'work.submit')).toEqual([
      { operation: 'work.submit', api_version: 1, instruction: 'exact once\n안녕 🌍' },
    ]);
    expect(peer.applies).toEqual([]);
    expect(peer.requests.filter(r => r.operation === 'work.submit')).toEqual([]);
    expect(writes).toEqual([]);
  });
  test('session submission verifies a no-op without Apply and rejects duplicate Enter', async ({ page }) => {
    await open(page); await composer(page).fill('once');
    await composer(page).evaluate(input => { for (let i = 0; i < 2; i++) input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    await expect(composer(page)).toHaveValue('', { timeout: 30000 });
    const result = await page.evaluate(() => {
      const f = window.__nativeFixture.sessions.get('pty-1').feature;
      return { applies: f.config.requests.filter(r => r.operation.endsWith('.apply')), submits: f.requests.filter(r => r.operation === 'work.submit') };
    });
    expect(result.applies).toEqual([]); expect(result.submits).toHaveLength(1);
  });
  for (const fault of ['invalid', 'confirmation_required', 'partial', 'final-inspection', 'unknown-config', 'root', 'unsupported']) {
    test('Runner Quick Settings keep the draft and surface ' + fault, async ({ page }) => {
      await open(page);
      await page.evaluate(async fault => {
        const config = window.__nativeFixture.sessions.get('pty-1').feature.config;
        if (['invalid', 'confirmation_required'].includes(fault)) config.planStatus = fault;
        if (fault === 'root') config.planStatus = 'invalid';
        if (['partial', 'final-inspection'].includes(fault)) config.applyOutcome = 'partial';
        if (fault === 'final-inspection') config.postApplyFailure = true;
        if (fault === 'unknown-config') config.applyOutcome = 'unknown';
        if (fault === 'unsupported') {
          config.features.sessionConfig.operations = config.features.sessionConfig.operations.filter(op => op !== 'session_config.inspect');
          await window.__nativeFixture.publish('pty-1', true);
        }
      }, fault);
      await composer(page).fill('keep me');
      if (fault === 'root') {
        await chooseQuick(page, 'Run Mode', 'Direct Run');
        await setQuickRoot(page, 'relative');
        await expect(quickField(page, 'Run Mode')).toHaveText('Task Run');
      } else if (fault === 'unsupported') {
        await expect(quickField(page, 'Model')).toHaveAttribute('aria-disabled', 'true');
      } else if (['partial', 'final-inspection'].includes(fault)) {
        await chooseQuick(page, 'Account', 'second');
        await chooseQuick(page, 'Account', 's2');
      } else {
        await chooseQuick(page, 'Run Mode', 'Issue Run');
      }
      await expect(composer(page)).toHaveValue('keep me');
      if (fault === 'confirmation_required')
        await expect(page.locator('.runner-quick-settings')).toContainText('explicit confirmation');
      if (['partial', 'final-inspection'].includes(fault))
        await expect(page.locator('.hub-activity')).toContainText('Only some settings were applied.');
      if (['invalid', 'confirmation_required', 'root', 'unsupported'].includes(fault))
        expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.config.requests
          .filter(r => r.operation.endsWith('.apply')))).toEqual([]);
      expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.requests
        .filter(r => r.operation !== 'work.list'))).toEqual([]);
    });
  }
  for (const mode of ['rejected', 'unknown']) {
    test('session submission retains ' + mode + ' without replay and reconciles late start', async ({ page }) => {
      await open(page, { workMode: mode });
      const original = 'Task: Fix the login error\nOwner: body\nReasoning: HIGH\n';
      await composer(page).fill(original); await send(page);
      await expect.poll(() => page.evaluate(() => [...window.__nativeFixture.sessions.values()].map(s => s.feature.work).filter(Boolean)), { timeout: 35000 }).toEqual(expect.arrayContaining([expect.objectContaining({ state: mode === 'rejected' ? 'rejected' : 'unknown' })]));
      await expect(composer(page)).toHaveValue(mode === 'rejected' ? original : '');
      if (mode === 'unknown') {
        await expect(composer(page)).toBeEditable();
        await composer(page).fill('Independent draft');
        await page.evaluate(() => { const f = window.__nativeFixture.sessions.get('pty-1').feature; f.mode = 'started'; });
        // Canonical Work observation reconciles late starts without a manual refresh action.
        await expect(composer(page)).toHaveValue('Independent draft');
      }
      expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.requests.filter(r => r.operation === 'work.submit'))).toHaveLength(1);
    });
  }
  test('session submission fences late configuration after owning process exit', async ({ page }) => {
    await open(page);
    await page.evaluate(() => { window.__nativeFixture.sessions.get('pty-1').feature.config.holdOperation = 'session_config.apply'; });
    await chooseQuick(page, 'Run Mode', 'Issue Run');
    await expect.poll(() => page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.features.results
      .some(r => r.operation === 'session_config.apply' && r.state === 'queued'))).toBe(true);
    await composer(page).fill('never replay'); await send(page);
    await expect(composer(page)).toHaveValue('');
    await page.evaluate(() => { const n = window.__nativeFixture; n.exit('pty-1', 0, n.sessions.get('pty-1').control); });
    await expect(composer(page)).toBeDisabled();
    await expect(page.getByText('Process exited (0)', { exact: true })).toHaveCount(0);
    await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.config.complete());
    await expect(composer(page)).toHaveValue('never replay');
    expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.requests.filter(r => r.operation !== 'work.list'))).toEqual([]);
  });
  test('session foreground ownership defers queued composer dispatch', async ({ page }) => {
    await open(page);
    await composer(page).fill('foreground answer');
    await page.evaluate(async () => {
      const fixture = window.__nativeFixture;
      fixture.sessions.get('pty-1').control.observation.attention.foreground_interaction_active = true;
      await fixture.publish('pty-1');
    });
    const before = await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.config.requests.length);
    await expect(composer(page)).toBeEditable();
    await send(page);
    await expect(composer(page)).toHaveValue('');
    await composer(page).fill('New draft while dispatch waits');
    expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.config.requests.length)).toBe(before);
    expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.requests.filter(r => r.operation !== 'work.list'))).toEqual([]);
    expect(await page.evaluate(() => window.__nativeFixture.referenceRequests)).toEqual([]);
    expect(await page.evaluate(() => window.__nativeFixture.writes)).toEqual([]);
    await page.locator('.xterm-helper-textarea').press('ArrowDown');
    expect(await page.evaluate(() => window.__nativeFixture.writes)).toEqual([]);
    await page.evaluate(async () => {
      const fixture = window.__nativeFixture;
      fixture.sessions.get('pty-1').control.observation.attention.foreground_interaction_active = false;
      await fixture.publish('pty-1');
    });
    await expect.poll(() => page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.requests
      .filter(r => r.operation === 'work.submit').length)).toBe(1);
    await expect(composer(page)).toHaveValue('New draft while dispatch waits');
    const writes = await page.evaluate(() => window.__nativeFixture.writes.length);
    await page.locator('.xterm-helper-textarea').press('a');
    expect(await page.evaluate(() => window.__nativeFixture.writes.length)).toBe(writes);
    await page.locator('.xterm-helper-textarea').press('Tab');
    await expect(page.locator('.xterm-helper-textarea')).not.toBeFocused();
  });
  for (const fault of ['inventory-change', 'other-pending', 'unknown-registration']) {
    test('session reference safeguards retain draft on ' + fault, async ({ page }) => {
      await open(page);
      await page.evaluate(fault => {
        const s = window.__nativeFixture.sessions.get('pty-1');
        if (fault === 'inventory-change') s.changeInventoryAt = 2;
        if (fault === 'other-pending') s.items.push({ reference_id: 'a'.repeat(32), display_name: 'other', kind: 'file' });
        if (fault === 'unknown-registration') s.control.references.results.push({ id: 999,
          operation: 'references.register', state: 'outcome-unknown' });
      }, fault);
      await composer(page).fill('references unsent'); await send(page);
      await expect(composer(page)).toBeEnabled();
      await expect(composer(page)).toHaveValue('references unsent');
      expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.requests.filter(r => r.operation !== 'work.list'))).toEqual([]);
    });
  }
  test('session reference preflight still verifies selected inventory before API work', async ({ page }) => {
    await open(page, { clipboard: true });
    await drop(page, ['/fixture/image.png']);
    await expect(page.locator('.attachment-chip')).toContainText('image.png');
    expect(await page.evaluate(() => window.__nativeFixture.referenceRequests.filter(r => r.request.operation === 'references.register'))).toEqual([]);
    await composer(page).fill('with reference'); await send(page);
    await expect(composer(page)).toHaveValue('', { timeout: 30000 });
    const registration = await page.evaluate(() => {
      const s = window.__nativeFixture.sessions.get('pty-1');
      return { receipts: s.control.references.results.filter(r => r.state === 'registered'), inventory: s.items };
    });
    expect(registration.receipts).toHaveLength(1); expect(registration.inventory).toHaveLength(1);
    expect(registration.receipts[0].registrationStatus).toBe('registered');
    expect(registration.inventory[0].reference_id).toBe(registration.receipts[0].reference.reference_id);
    expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.requests.filter(r => r.operation === 'work.submit'))).toHaveLength(1);
    expect(await page.evaluate(() => window.__nativeFixture.referenceRequests.filter(r => r.request.operation === 'references.list').length)).toBeGreaterThan(1);
    expect(await page.evaluate(() => window.__nativeFixture.writes)).toEqual([]);
  });
}
