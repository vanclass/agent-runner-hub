import { test, expect } from '../../.project-config/managed/web-app-testing/fixture.mjs';

test('an applied body cannot override a failed or rejected envelope', async ({ page }) => {
  await page.goto('/');
  const evidence = await page.evaluate(async () => {
    const { createConfigHarness } = await import('/tests/fixtures/sessionConfig.ts');
    const rows = [];
    for (const state of ['rejected', 'failure']) {
      const { fixture, service } = createConfigHarness();
      await service.inspect();
      service.setDraft({ target: 'project:Exact' });
      await service.createPlan();
      const notify = fixture.changed;
      fixture.changed = () => {
        const r = fixture.features.results.at(-1);
        if (r?.operation === 'session_config.apply' && r.phase === 'completed') r.state = state;
        notify();
      };
      let confirmed = false;
      const application = await service.apply(() => { confirmed = true; });
      rows.push([application.receipt.state, application.verification, confirmed, fixture.requests.at(-1).operation]);
    }
    return rows;
  });
  expect(evidence).toEqual(['rejected', 'failure'].map(state => [state, 'unavailable', false, 'session_config.apply']));
});

test('a full resolved snapshot does not make an unrelated setting a Target change', async ({ page }) => {
  await page.goto('/');
  const evidence = await page.evaluate(async () => {
    const { fixture, service } = (await import('/tests/fixtures/sessionConfig.ts')).createConfigHarness();
    await service.inspect();
    fixture.fault = 'copy-match';
    const plan = fixture.plan.bind(fixture);
    fixture.plan = desired => {
      const result = plan(desired);
      return { ...result, resolved: { ...fixture.current, ...result.resolved, automatic_art_director: true } };
    };
    service.setDraft({ target: 'project:Exact' });
    await service.createPlan();
    const application = await service.apply();
    return [application.verification, application.receipt.state, application.receipt.decodeError, !!application.result];
  });
  expect(evidence).toEqual(['observed', 'outcome-unknown', expect.stringContaining('committed.target'), false]);
});

for (const boundary of ['connection', 'destination', 'provider']) {
  test('a matching inspection cannot cross a changed ' + boundary, async ({ page }) => {
    await page.goto('/');
    const actual = await page.evaluate(async boundary => {
      const { fixture, service } = (await import('/tests/fixtures/sessionConfig.ts')).createConfigHarness();
      let connection = 'original';
      service.transport.connection = () => connection;
      await service.inspect();
      fixture.fault = 'copy-match';
      service.setDraft({ target: 'project:Exact' });
      await service.createPlan();
      const notify = fixture.changed;
      fixture.changed = () => {
        const result = fixture.features.results.at(-1);
        if (result?.operation === 'session_config.inspect' && result.phase === 'completed') {
          if (boundary === 'connection') connection = 'replacement';
          if (boundary === 'destination') service.observe('other', 'ready', fixture.features, 'codex');
          if (boundary === 'provider') service.observe(fixture.session, 'ready', fixture.features, 'claude');
        }
        notify();
      };
      const application = await service.apply();
      return [application.verification, application.receipt.code, fixture.requests.slice(-2).map(r => r.operation)];
    }, boundary);
    expect(actual).toEqual(['unknown', 'CONFIG_RECEIPT_UNVERIFIED', ['session_config.apply', 'session_config.inspect']]);
  });
}

test('a delayed Apply receipt cannot publish a selection after a Provider round trip', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { fixture, service } = (await import('/tests/fixtures/sessionConfig.ts')).createConfigHarness();
    await service.inspect();
    service.setDraft({ run_mode: 'issue-run' });
    await service.createPlan();
    fixture.holdOperation = 'session_config.apply';
    let published = false;
    const pending = service.apply(() => { published = true; });
    await new Promise(resolve => setTimeout(resolve, 0));
    service.observe(fixture.session, 'ready', fixture.features, 'claude');
    service.observe(fixture.session, 'ready', fixture.features, 'codex');
    fixture.complete();
    return { returned: !!await pending, published, receipt: service.latestApplication.receipt.state,
      current: !!service.actual, replay: service.canApply };
  });
  expect(result).toEqual({ returned: false, published: false, receipt: 'accepted', current: false, replay: false });
});

for (const malformed of [false, true]) test(malformed ? 'late unreadable completion triggers one scoped inspection'
  : 'late authoritative receipt resolves a delivery timeout only in the same live instance', async ({ page }) => {
  await page.goto('/');
  await page.clock.install();
  await page.evaluate(async () => {
    const harness = (await import('/tests/fixtures/sessionConfig.ts')).createConfigHarness();
    window.__lateConfig = harness;
    // Let ordinary fixture completions settle before holding apply.
    window.__prepareLate = (async () => {
      await harness.service.inspect();
      harness.service.setDraft({ run_mode: 'issue-run' });
      await harness.service.createPlan();
      harness.fixture.holdOperation = 'session_config.apply';
      window.__applyLate = harness.service.apply();
    })();
  });
  await page.clock.runFor(100);
  await expect.poll(() => page.evaluate(() => window.__lateConfig.fixture.requests.some(r => r.operation.endsWith('.apply')))).toBe(true);
  await page.evaluate(() => { window.__lateConfig.fixture.hold = true; });
  await page.clock.fastForward(1831000);
  await page.clock.runFor(100);
  expect(await page.evaluate(() => window.__lateConfig.service.uncertain)).toBe(true);
  if (malformed) {
    await page.evaluate(() => {
      const { fixture } = window.__lateConfig;
      const notify = fixture.changed;
      fixture.changed = () => {
        const result = fixture.features.results.at(-1);
        if (result.operation === 'session_config.apply') Object.assign(result, {
          reply: null, state: 'outcome-unknown', code: 'CONFIG_RECEIPT_UNVERIFIED' });
        notify();
      };
      fixture.hold = false;
      fixture.complete();
    });
    await page.clock.runFor(100);
    expect(await page.evaluate(() => {
      const { service, fixture } = window.__lateConfig;
      return [service.latestApplication.verification, service.uncertain, service.busy,
        fixture.requests.slice(-2).map(r => r.operation)];
    })).toEqual(['observed', false, false, ['session_config.apply', 'session_config.inspect']]);
    return;
  }
  await page.evaluate(() => window.__lateConfig.fixture.complete());
  const result = await page.evaluate(() => ({ uncertain: window.__lateConfig.service.uncertain,
    application: window.__lateConfig.service.latestApplication,
    count: window.__lateConfig.fixture.requests.filter(r => r.operation.endsWith('.apply')).length }));
  expect(result.uncertain).toBe(false);
  expect(result.application.result.results[0].outcome).toBe('success');
  expect(result.application.verification).toBe('verified');
  expect(result.count).toBe(1);
  await page.evaluate(async () => { window.__lateConfig.fixture.complete(); await window.__applyLate; });
});
