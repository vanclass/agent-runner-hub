import { test, expect } from '../../.project-config/managed/web-app-testing/fixture.mjs';
import { installRunnerTransport } from '../fixtures/runner-transport.mjs';
import { quickField, chooseQuick } from './quick-settings-actions.mjs';

export { test, expect };

export function useRunnerTestSettings() {
  test.setTimeout(90_000);
  test.use({ navigationTimeout: 60_000 });
}

export async function transport(page, freshTarget, referenceOptions) {
  await page.addInitScript(installRunnerTransport, { freshTarget, referenceOptions });
}

export async function configure(page) {
  await page.goto('/');
  await page.getByRole('textbox', { name: 'AgentRunner location', exact: true }).fill('/fixture/install');
  await page.getByRole('button', { name: 'Verify and Start', exact: true }).click();
  await expect(page.getByRole('button', { name: 'New Runner', exact: true })).toBeEnabled();
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.acknowledgements.length)).toBeGreaterThan(0);
}

export async function launchProduct(page, mode, product = 'Exact', members = [product], registration = product) {
  const count = await page.locator('.runner-row').count();
  await page.evaluate(run => window.__nativeFixture.nativeEvent('project-product-run',
    { id: crypto.randomUUID(), run }), { mode, product, registration, members });
  await expect(page.locator('.runner-row')).toHaveCount(count + 1);
}

export async function activePty(page) {
  const rows = page.locator('.xterm-rows');
  await expect(rows).toContainText(/pty-\d+:/);
  return (await rows.textContent()).match(/pty-\d+(?=:)/)[0];
}

export async function enableGeometry(page) {
  await page.evaluate(async id => {
    const fixture = window.__nativeFixture;
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    let target, count = 0;
    native.invoke = async (command, args) => {
      if (command !== 'runner_terminal_geometry' || args.id !== id) return invoke(command, args);
      const op = args.request.operation.split('.')[1];
      const accepted = (transition_phase, fields) => ({ status: 'accepted', transition_phase, ...fields });
      if (op === 'prepare') {
        target = args.request;
        const transition = (++count).toString(16).padStart(32, '0');
        fixture.emit(id, '\x1b]6973;' + transition + '\x1b\\');
        return accepted('preparing', { transition });
      }
      if (op === 'apply') return accepted('applying', { native_resize: 'submitted', remaining_ms: 4000 });
      if (op === 'status') return accepted('applying', {
        native_columns: target.columns, native_rows: target.rows, native_resize_settled: true });
      if (op === 'finish') return accepted('finished');
      throw new Error(op);
    };
    Object.assign(fixture.sessions.get(id).control, { terminalGeometrySupported: true, presentationGeneration: 1 });
    await fixture.publish(id);
  }, await activePty(page));
}

export async function create(page) {
  await page.getByRole('button', { name: 'New Runner', exact: true }).click();
  await expect(page.locator('.runner-terminal')).toBeVisible();
  await expect(page.locator('.terminal-host .xterm-screen')).toBeAttached();
  await expect(page.locator('textarea[data-instruction]')).toBeEnabled();
}

export async function createWork(page) {
  await create(page);
  await quickField(page, 'Run Mode').focus();
  await chooseQuick(page, 'Run Mode', 'Task Run');
}

export async function createPrepared(page) {
  const prepared = () => page.evaluate(() => {
    const f = window.__nativeFixture, id = `pty-${f.count()}`;
    return f.observed.has(id) && f.acknowledgements.some(ack => ack.id === id);
  });
  await expect.poll(prepared).toBe(true);
  await create(page);
  await expect.poll(prepared).toBe(true);
}
