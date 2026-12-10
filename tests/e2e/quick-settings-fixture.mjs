import { expect, transport, configure, createWork as create } from './runner-test-setup.mjs';
import { quickBar } from './quick-settings-actions.mjs';

export const tabId = index => '10000000-0000-4000-8000-' + String(index + 1).padStart(12, '0');

export const project = { binding_state: 'bound', owner: 'Project', project: 'Exact' };

export const saved = (provider, profile_name, model, fields = {}) => ({
  provider, accountIdentity: { agent_id: provider, profile_name },
  model: { agent_id: provider, model, reasoning_effort: 'high', service_tier: 'fast' }, ...fields,
});

export const preferences = page => page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.preferences.v1')));

export const runner = (page, index) => page.locator('.runner-row').nth(index).locator('.nav-row');

export async function restore(page, choices, options = {}, recovery = [], previous = []) {
  await transport(page, undefined, { auto: true, work: true, quick: true, ...options });
  await page.addInitScript(({ tabs, selections, singleEntry }) => {
    if (sessionStorage.getItem('startup-seeded')) return;
    sessionStorage.setItem('startup-seeded', 'yes');
    localStorage.setItem('agent-runner-hub.installation', '/fixture/install');
    localStorage.setItem('agent-runner-hub.workspace.v1', JSON.stringify({ version: 1, tabs }));
    localStorage.setItem('agent-runner-hub.preferences.v1', JSON.stringify({ version: 1, language: 'en',
      theme: 'light', confirmRunnerRemoval: true, singleEntry, runnerSelections: selections }));
  }, { tabs: choices.map((_, index) => ({ id: tabId(index), name: 'Saved ' + index, createdOrder: index + 1,
    installationRoot: '/fixture/install', launchOnOpen: true, recovery: recovery[index], lastVerified: previous[index] })),
    selections: Object.fromEntries(choices.flatMap((value, index) => value ? [[tabId(index), value]] : [])),
    singleEntry: options.singleEntry ?? { runMode: 'issue-run' } });
  await page.goto('/');
  await expect(page.locator('.runner-row')).toHaveCount(choices.length);
}

export const evidence = page => page.evaluate(() => [...window.__nativeFixture.sessions].filter(([, s]) => s.feature).map(([id, s]) => ({
  id, settings: s.feature.config.current, config: s.feature.config.requests, work: s.feature.requests,
  recovery: s.recoveries ?? [],
})));

export const effects = entry => entry.config.filter(r =>
  ['session_config.select_provider', 'session_config.reserve_provider', 'session_config.plan', 'session_config.apply'].includes(r.operation));

export async function setup(page, quickConfirm = false, options = {}) {
  await transport(page, undefined, { work: true, auto: true, quick: true, quickConfirm, ...options });
  await configure(page);
  await expect(quickBar(page)).toHaveCount(1);
  await create(page);
  const terminal = page.locator('.xterm-rows');
  await expect(terminal).toContainText(/pty-\d+:/);
  await terminal.evaluate(node => { window.__quickSession = node.textContent.match(/pty-\d+/)[0]; });
  return page.getByRole('region', { name: 'Runner quick settings' });
}
