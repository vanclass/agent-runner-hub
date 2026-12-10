import { chooseAppPreference } from './application-menu.mjs';
import { expect } from './runner-test-setup.mjs';

export const domain = (page, mode) => page.locator(`[data-domain="${mode}"]`);

export const ids = locator => locator.locator('.runner-row').evaluateAll(rows => rows.map(r => r.dataset.runnerId));

export const presentation = page => page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).presentation);

export async function selectedPty(page) {
  const output = page.locator('.xterm-rows');
  await expect(output).toContainText(/pty-\d+:/);
  return (await output.innerText()).match(/pty-\d+/)[0];
}

export async function display(page, value) {
  await chooseAppPreference(page, 'view', 'domain', value);
  await page.keyboard.press('Escape');
}

export async function publish(page, pty, mode, started = true, outcome = 'succeeded') {
  await page.evaluate(async ({ pty, mode, started, outcome }) => {
    const { terminalWork } = await import('/tests/fixtures/work.ts');
    const f = window.__nativeFixture.sessions.get(pty).feature;
    const event = Math.max(0, ...[...f.observations.values()].map(w => w.event_id)) + 1;
    const work = terminalWork(event, event, { run_mode: mode,
      started_event_id: started ? event : 0, state: started || outcome === 'unknown' ? outcome : 'rejected',
      admission: started ? 'admitted' : outcome === 'unknown' ? 'unknown' : 'rejected',
      terminal: true, outcome: started || outcome === 'unknown' ? outcome : 'rejected' });
    f.observations.set(work.observation_id, work);
    f.push(work, 'created');
  }, { pty, mode, started, outcome });
}
