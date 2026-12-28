import { test, expect, transport, useRunnerTestSettings } from './runner-test-setup.mjs';
import { roleInteraction } from './single-entry-fixture.mjs';

useRunnerTestSettings();

const modes = ['pure-direct-run', 'direct-run', 'task-run', 'issue-run', 'subagent-run'];
const role = { id: 'role-0', label: 'Dialogue', description: 'Answer', dialogue: true,
  specialist: false, handoff: false, enabled: true, disabled_reason: '' };

for (const mode of modes) for (const fresh of [false, true]) for (const early of [true, false]) {
  const title = [mode, fresh ? 'fresh' : 'promotion', early ? 'early' : 'ready'].join(' ');
  test(title, async ({ page }) => {
    const id = fresh ? 'pty-2' : 'pty-1';
    const subagent = mode === 'subagent-run';
    const direct = mode.endsWith('direct-run');
    const account = { agent_id: 'codex', profile_name: mode === 'direct-run' ? 'second' : 'first' };
    const execution = direct ? { account, root: 'C:/chosen', modelProvider: 'codex',
      model: mode === 'direct-run' ? 's2' : 'Latest', reasoning: 'medium', tier: 'fast' }
      : { target: 'project:Exact' };
    await transport(page, undefined, { auto: true, work: true, quick: true, latest: true, roles: [role],
      destinationCatalogs: ['subagent_roles'], pendingStartups: fresh && early ? [id] : [],
      startupConfig: { [id]: { holdOperation: early && !fresh ? 'session_config.plan' : '' } } });
    await page.goto('/');
    if (subagent) await roleInteraction(page, 'success');
    await page.evaluate(async defaults => {
      const { RunnerSessions } = await import('/src/hub/RunnerSessions.ts');
      const { resolveRunnerInstallation } = await import('/src/hub/runnerInstallation.ts');
      const owner = window.owner = new RunnerSessions(defaults);
      owner.setInstallation(await resolveRunnerInstallation('/fixture/install'));
    }, { runMode: mode, provider: 'codex', execution, ...(subagent && { roleId: role.id }) });
    await expect.poll(() => page.evaluate(() => window.owner.poolSnapshot.state)).toBe('ready');
    if (subagent) await expect.poll(() => page.evaluate(() => {
      window.owner.entry.prepareRoles();
      return window.owner.entry.role?.id;
    })).toBe(role.id);
    await page.evaluate(async ({ fresh, title }) => {
      const fixture = window.__nativeFixture;
      if (fresh) {
        fixture.sessions.get('pty-1').control.observation.execution.fresh_work_eligible = false;
        await fixture.publish('pty-1');
      }
      const { entry } = window.owner;
      entry.setDraft(title);
      window.sent = entry.submit('/fixture/install');
    }, { fresh, title });
    if (early) {
      await expect.poll(() => page.evaluate(({ id, fresh }) => {
        const session = window.__nativeFixture.sessions.get(id);
        return fresh ? session?.control.state === 'connecting' && !!window.owner.entry.runnerId
          : session.feature.config.requests.some(r => r.operation === 'session_config.plan');
      }, { id, fresh })).toBe(true);
      await page.evaluate(({ id, fresh }) => {
        const fixture = window.__nativeFixture, session = fixture.sessions.get(id);
        if (fixture.deliveredSets.length) throw Error('Premature delivery');
        window.owner.entry.setDraft('later draft');
        window.owner.entry.selectQuickSetting({ desired: { run_mode: 'issue-run' } });
        if (fresh) { session.control.state = 'ready'; return fixture.publish(id); }
        session.feature.config.holdOperation = '';
        session.feature.config.complete();
      }, { id, fresh });
    }
    if (!fresh) await expect.poll(() => page.evaluate(() => window.owner.poolSnapshot.state)).toBe('ready');
    const result = await page.evaluate(async () => {
      await window.sent;
      const owner = window.owner, session = owner.get(owner.entry.runnerId);
      const fixture = window.__nativeFixture;
      const result = { id: session?.control.sessionId, detail: owner.entry.detail,
        settings: session?.control.config.settings, role: session?.roles.live?.role_id,
        work: session?.control.work.current?.work, draft: owner.entry.draft,
        sends: [...fixture.sessions].flatMap(([id, s]) => s.feature.requests
          .filter(r => r.operation === 'work.submit').map(r => [id, r.instruction])),
        applies: [...fixture.sessions].flatMap(([id, s]) => s.feature.config.requests
          .filter(r => r.operation === 'session_config.apply').map(() => id)) };
      await owner.dispose();
      return result;
    });
    expect(result, JSON.stringify(result)).toMatchObject({ id, applies: [id], sends: [[id, title]],
      draft: early ? 'later draft' : '', ...(subagent && { role: role.id }),
      settings: { run_mode: mode, ...(direct ? { root: execution.root, account, service_tier: 'fast',
        model: { id: execution.model, reasoning_effort: 'medium' } } : { target: execution.target }) },
      work: { run_mode: mode, admission: 'admitted', started_event_id: 3 } });
  });
}
