import { test, expect, transport, useRunnerTestSettings } from './runner-test-setup.mjs';

useRunnerTestSettings();

test('already effective settings require no configuration operation', async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true, quick: true, latest: true });
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { RunnerSessions } = await import('/src/hub/RunnerSessions.ts');
    const owner = new RunnerSessions({ provider: 'codex', runMode: 'task-run', execution: {
      modelProvider: 'codex', account: { agent_id: 'codex', profile_name: 'first' },
      model: 'm0', reasoning: 'medium', tier: 'default', target: 'workspace', root: 'C:/irrelevant' } });
    owner.entry.setDraft('No change');
    await owner.entry.submit('/fixture/install');
    const { feature } = window.__nativeFixture.sessions.get('pty-1');
    const result = { mutations: feature.config.requests.filter(r => /\.(plan|apply|select_provider)$/.test(r.operation)),
      sends: feature.requests.filter(r => r.operation === 'work.submit').map(r => r.instruction) };
    await owner.dispose();
    return result;
  });
  expect(result).toEqual({ mutations: [], sends: ['No change'] });
});

for (const scenario of ['stale', 'mismatch', 'satisfied', 'conflict', 'twice', 'connection', 'uncertain']) {
  test('Single Entry reconciles ' + scenario, async ({ page }) => {
    await transport(page, undefined, { auto: true, work: true, quick: true,
      startupConfig: { 'pty-1': { holdOperation: 'session_config.apply' } } });
    await page.goto('/');
    await page.evaluate(async () => {
      const { RunnerSessions } = await import('/src/hub/RunnerSessions.ts');
      const owner = window.owner = new RunnerSessions({ runMode: 'issue-run' });
      owner.entry.setDraft('original');
      window.done = owner.entry.submit('/fixture/install');
    });
    const held = () => page.evaluate(() => window.__nativeFixture.sessions.get('pty-1')?.feature?.config.requests
      .filter(request => request.operation === 'session_config.apply').length);
    await expect.poll(held).toBe(1);
    await page.evaluate(scenario => {
      const { feature: { config }, control } = window.__nativeFixture.sessions.get('pty-1');
      window.owner.entry.selectQuickSetting({ desired: { run_mode: 'direct-run' } });
      if (scenario === 'satisfied') config.current.run_mode = 'issue-run';
      if (scenario === 'conflict') config.current.run_mode = 'direct-run';
      if (scenario === 'connection') control.presentationGeneration++;
      if (scenario !== 'twice') config.holdOperation = '';
      if (scenario === 'uncertain') config.applyOutcome = 'unknown';
      else config.revision = 'f'.repeat(64);
      if (scenario === 'mismatch') {
        const changed = config.changed;
        config.changed = () => {
          const rejection = config.features.results.find(r => r.reply?.code === 'CONFIG_REVISION_STALE');
          if (rejection) rejection.code = rejection.reply.code = 'CONFIG_PLAN_MISMATCH';
          changed();
        };
      }
      config.complete();
    }, scenario);
    if (scenario === 'twice') {
      await expect.poll(held).toBe(2);
      await page.evaluate(() => {
        const { config } = window.__nativeFixture.sessions.get('pty-1').feature;
        config.revision = 'e'.repeat(64);
        config.holdOperation = '';
        config.complete();
      });
    }
    const result = await page.evaluate(async () => {
      await window.done;
      const { feature } = window.__nativeFixture.sessions.get('pty-1');
      const applications = feature.config.requests.filter(r => r.operation === 'session_config.apply');
      const result = { applications, detail: window.owner.entry.detail,
        plans: feature.config.requests.filter(r => r.operation === 'session_config.plan').length,
        work: feature.requests.filter(r => r.operation === 'work.submit').map(r => r.instruction) };
      await window.owner.dispose();
      return result;
    });
    const repeat = ['stale', 'mismatch', 'twice'].includes(scenario);
    expect(result.applications, JSON.stringify(result)).toHaveLength(repeat ? 2 : 1);
    expect(result.plans).toBe(result.applications.length);
    if (repeat) expect(result.applications[1]).toMatchObject({ revision: 'f'.repeat(64), desired: { run_mode: 'issue-run' } });
    expect(result.work).toEqual(['stale', 'mismatch', 'satisfied'].includes(scenario) ? ['original'] : []);
  });
}
