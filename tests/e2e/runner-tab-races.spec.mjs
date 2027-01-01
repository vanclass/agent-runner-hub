import { openAppMenu, chooseAppPreference } from './application-menu.mjs';
import { tabAction } from './runner-tab-actions.mjs';
import { test, expect, useRunnerTestSettings, transport, configure, createPrepared as create } from './runner-test-setup.mjs';

useRunnerTestSettings();

for (const dispose of [false, true]) test(`Unsupported presentation allows ${dispose ? 'dispose' : 'close'} without semantic requests`, async ({ page }) => {
    await transport(page, undefined, { auto: true, work: true }); await page.goto('/');
    const result = await page.evaluate(async dispose => {
      const { RunnerSession } = await import('/src/hub/RunnerSession.ts');
      const native = window.__TAURI_INTERNALS__, original = native.invoke, calls = [];
      native.invoke = async (command, args) => {
        if (command === 'runner_presentation') {
          calls.push(command); throw new Error('Obsolete semantic consumer invoked');
        }
        if (command === 'pty_close') calls.push(command);
        return original(command, args);
      };
      const session = new RunnerSession({ installationRoot: '/fixture/install' }, () => {});
      await session.open('/fixture/install');
      await session.control.fresh();
      await new Promise(resolve => setTimeout(resolve, 20));
      const started = performance.now();
      const first = dispose ? session.dispose() : session.closeTab();
      const second = dispose ? session.dispose() : session.closeTab();
      const repeated = first === second;
      const completed = await Promise.race([first.then(() => true), new Promise(resolve => setTimeout(() => resolve(false), 2000))]);
      const elapsed = performance.now() - started;
      const closed = calls.includes('pty_close');
      const order = [...calls];
      await session.dispose(); await session.dispose();
      return { completed, repeated, elapsed, closed, order };
    }, dispose);
    expect(result).toMatchObject({ completed: true, repeated: true, closed: true });
    expect(result.elapsed).toBeLessThan(2000);
    expect(result.order).not.toContain('runner_presentation');
  });

const own = page => page.locator('.runner-row').filter({ has: page.getByText('Runner 1', { exact: true }) });

const confirm = async page => {
  await tabAction(own(page), 'close');
  await page.getByRole('dialog').locator('.tab-close-confirm').click();
};

const reasons = ['execution', 'retained-task', 'suspension', 'foreground', 'native-unknown', 'unverified',
  'reservation', 'draft', 'staged-attachment', 'restart-confirmation', 'termination-confirmation', 'account-setup', 'pending-prompt',
  'config-pending', 'config-draft', 'config-unknown', 'work-active', 'work-uncertain',
  'reference-unknown', 'reference-unverified', 'reference-inventory', 'input-unknown'];

for (const language of ['en', 'ko']) test(`restored obsolete installation shows actionable output and removes durably ${language}`, async ({ page }) => {
  const root = '/obsolete/codex_workspace', id = '87dc5d28-6454-43c1-91e1-de2c1eff7d59';
  await transport(page, undefined, { auto: true, work: true,
    failedLocations: { [root]: { code: 'missing-installation', detail: 'fixture OS error 3' } } });
  await page.addInitScript(({ root, id, language }) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', 'yes');
    localStorage.setItem('agent-runner-hub.installation', '/fixture/install');
    localStorage.setItem('agent-runner-hub.preferences.v1', JSON.stringify({ version: 1, language, theme: 'light',
      singleEntry: {}, runnerSelections: { [id]: { runMode: 'task-run' } }, confirmRunnerRemoval: false }));
    localStorage.setItem('agent-runner-hub.workspace.v1', JSON.stringify({ version: 1, presentation: { invalid: true }, tabs: [
      { id, name: 'Former install', createdOrder: 1, installationRoot: root, launchOnOpen: true,
        recovery: { state: 'eligible', reference: { version: 1, family: 'task-run', repository_namespace: 'fixture',
          task_number: '1', task_workload_id: 'a'.repeat(32) } } },
      { id: '44e47046-f5ac-4ed5-b535-a7180aeeb58e', name: 'Neighbor', createdOrder: 2, installationRoot: '/fixture/install', launchOnOpen: true },
    ] }));
  }, { root, id, language });
  await page.goto('/');
  const failed = page.locator('.runner-row').filter({ hasText: 'Former install' });
  await failed.locator('.nav-row').click();
  const diagnostic = page.locator('.runner-output-diagnostic');
  await expect(diagnostic).toContainText(root);
  await expect(diagnostic).toContainText('missing-installation');
  await expect(diagnostic).toContainText('fixture OS error 3');
  await expect(diagnostic).toContainText(language === 'ko' ? '저장된 설치 경로가 없습니다' : 'The saved installation path is missing');
  const saved = await page.evaluate(() => {
    window.dispatchEvent(new Event('beforeunload'));
    return JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).tabs[0];
  });
  expect(saved.installationRoot).toBe(root);
  expect(saved.recovery.reference.task_workload_id).toBe('a'.repeat(32));
  await tabAction(failed, 'close');
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('#tab-close-consequence')).toContainText(language === 'ko'
    ? '현재 작업 상태를 확인할 수 없습니다.' : 'The current work state cannot be confirmed.');
  await dialog.locator('.tab-close-confirm').click();
  await expect(failed).toHaveCount(0);
  await expect(page.locator('.termination-failures')).toHaveCount(0);
  expect(await page.evaluate(id => JSON.parse(localStorage.getItem('agent-runner-hub.preferences.v1')).runnerSelections[id], id)).toBeUndefined();
  await page.reload();
  await expect(page.locator('.runner-row')).toHaveCount(1);
  await expect(page.locator('.runner-row')).toContainText('Neighbor');
});

for (const language of ['en', 'ko']) for (const theme of ['light', 'black']) {
  test(`runner removal settings and context menu ${language} ${theme}`, async ({ page }, info) => {
    await transport(page, undefined, { auto: true, work: true, recoveryContexts: [] });
    await configure(page); await create(page);
    await openAppMenu(page, 'settings');
    const preference = page.getByRole('menuitemcheckbox', { name: 'Confirm before closing a Runner tab', exact: true });
    await expect(preference).toBeChecked();
    await preference.click();
    await expect(preference).not.toBeChecked();
    await chooseAppPreference(page, 'view', 'theme', theme);
    await chooseAppPreference(page, 'settings', 'language', language);
    await page.keyboard.press('Escape');
    await own(page).hover();
    const tab = own(page).locator('.nav-row');
    await expect(own(page).locator('button')).toHaveCount(2);
    await expect(own(page).locator('button.runner-avatar-button')).toBeVisible();
    await expect(tab).toBeVisible();
    await expect(tab).toHaveCSS('padding-right', '10px');
    await tab.press('Shift+F10');
    const menu = page.locator('.hub-context-menu');
    await expect(menu.getByRole('menuitem').last()).toHaveText(language === 'en' ? 'Close Tab' : '탭 닫기');
    await page.keyboard.press('End');
    await expect(menu.getByRole('menuitem').last()).toBeFocused();
    await info.attach('sidebar-actions', { body: await page.screenshot({ path: info.outputPath('sidebar-actions.png') }), contentType: 'image/png' });
    await page.keyboard.press('Escape');
    await expect(tab).toBeFocused();
    await page.evaluate(() => {
      const fixture = window.__nativeFixture;
      fixture.notify('pty-1', 'recovery.changed', fixture.connectedRecovery(fixture.sessions.get('pty-1')));
    });
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1'))
      .tabs[0].recovery?.runMode)).toBe('task-run');
    await page.reload();
    await expect(own(page)).toBeVisible();
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.preferences.v1')).confirmRunnerRemoval)).toBe(false);
    await expect.poll(() => page.evaluate(() => window.__nativeFixture.sessions.get('pty-1')?.feature?.features.results
      .some(result => result.operation === 'work.list' && result.state === 'accepted'))).toBe(true);
    await tabAction(own(page), 'close');
    await expect(own(page)).toHaveCount(0);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await openAppMenu(page, 'settings');
    const label = language === 'en' ? 'Confirm before closing a Runner tab' : '러너 탭 닫기 전 확인';
    await page.getByRole('menuitemcheckbox', { name: label, exact: true }).click();
    await page.keyboard.press('Escape');
    await page.locator('.add-runner').click();
    await expect(page.locator('.runner-row')).toHaveCount(1);
    await tabAction(page.locator('.runner-row'), 'close');
    await expect(page.getByRole('dialog')).toBeVisible();
    if (language === 'ko') await expect(page.getByRole('dialog', { name: '러너 탭 닫기' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.runner-row')).toHaveCount(1);
  });
}

test('background work read-only status survives configuration uncertainty without admitting another submission', async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true }); await page.goto('/');
  await page.clock.install();
  await page.evaluate(async () => {
    const { RunnerSessions } = await import('/src/hub/RunnerSessions.ts');
    const owner = window.__statusOwner = new RunnerSessions(), created = owner.create('/fixture/install');
    await created.launched; await created.session.control.fresh();
    await created.session.control.work.submit('original');
    created.session.control.config.applications.push({ verification: 'unknown' });
    window.__nativeFixture.sessions.get('pty-1').feature.mode = 'succeeded';
  });
  await page.clock.runFor(1600);
  const result = await page.evaluate(async () => {
    const owner = window.__statusOwner, session = owner.get(owner.getSnapshot()[0].id);
    const result = { activity: session.control.work.activity, uncertain: session.control.config.uncertain,
      submissions: window.__nativeFixture.sessions.get('pty-1').feature.requests.filter(r => r.operation === 'work.submit').length };
    await owner.dispose(); return result;
  });
  expect(result).toEqual({ activity: 'completed', uncertain: true, submissions: 1 });
});

test('runner removal retires tab before delayed close and isolates neighbor', async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true }); await configure(page); await create(page); await create(page);
  await own(page).locator('.nav-row').click();
  await page.getByRole('textbox', { name: 'Runner instructions', exact: true }).fill('unsent draft');
  await page.evaluate(() => {
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    window.__closeCalls = 0;
    native.invoke = async (command, args) => {
      if (command === 'pty_close' && args.id === 'pty-1') {
        window.__closeCalls++;
        await new Promise(resolve => { window.__releaseClose = resolve; });
      }
      return invoke(command, args);
    };
  });
  await confirm(page);
  await expect(own(page)).toHaveCount(0);
  await expect(page.locator('.runner-row .nav-row')).toHaveAttribute('aria-current', 'page');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).tabs.length)).toBe(1);
  await expect.poll(() => page.evaluate(() => window.__closeCalls)).toBe(1);
  expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual([]);
  await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
  await page.evaluate(() => window.__releaseClose());
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.closed)).toEqual(['pty-1']);
  await expect(page.locator('.single-entry')).toHaveAttribute('aria-current', 'page');
  await page.evaluate(() => window.__nativeFixture.exit('pty-1', 99));
  await expect(page.locator('.termination-failures')).toHaveCount(0);
});

for (const reason of reasons) {
  test(`runner removal terminates the owned process with ${reason}`, async ({ page }) => {
    await transport(page, undefined, { auto: true, work: true }); await page.goto('/');
    await page.evaluate(async reason => {
      const { RunnerSessions } = await import('/src/hub/RunnerSessions.ts');
      const owner = window.__owner = new RunnerSessions();
      const { session, launched } = owner.create('/fixture/install');
      await launched; await session.control.fresh();
      const native = window.__nativeFixture.sessions.get(session.control.sessionId), o = native.control.observation;
      if (reason === 'execution') o.execution.owned_execution_alive = true;
      if (reason === 'retained-task') o.execution.workflow_kind = 'task';
      if (reason === 'suspension') o.attention.suspension_status = 'suspended';
      if (reason === 'foreground') o.attention.foreground_interaction_active = true;
      if (reason === 'reservation') session.reserve(Symbol('reserved'));
      if (reason === 'draft') session.setDraft('unsent draft');
      if (reason === 'staged-attachment') session.references.select(['/fixture/pending.txt']);
      if (reason === 'restart-confirmation') o.attention.restart_confirmation_required = true;
      if (reason === 'termination-confirmation') o.attention.termination_confirmation_active = true;
      if (reason === 'account-setup') o.attention.account_setup_required = true;
      if (reason === 'pending-prompt') o.attention.awaiting_user_command_reason = 'pending';
      if (reason === 'native-unknown') o.execution.lifecycle_state = 'UNRECOGNIZED';
      if (reason === 'unverified') native.control.unverified = true;
      if (reason === 'config-pending') session.control.config.activity = 'planning';
      if (reason === 'config-draft') session.control.config.setDraft({ root: 'unapplied' });
      if (reason === 'config-unknown') session.control.config.applications.push({ verification: 'unknown' });
      if (reason === 'work-active' || reason === 'work-uncertain') {
        native.feature.mode = reason === 'work-active' ? 'started' : 'unknown';
        await session.control.work.submit('must retain this authority');
      }
      if (reason === 'reference-unknown') native.control.references.results.push({ id: 100, operation: 'references.register', state: 'outcome-unknown' });
      if (reason === 'reference-unverified') native.control.references.capability = null;
      if (reason === 'reference-inventory') native.items.push({ reference_id: 'a'.repeat(32), display_name: 'pending', kind: 'file' });
      if (reason === 'input-unknown') {
        window.__nativeFixture.failWrite(); session.setDraft('/status');
        try { await session.submit(); } catch {}
      }
      await window.__nativeFixture.publish(session.control.sessionId);
      const id = session.view.id;
      if (!owner.close(id) || owner.get(id) || owner.close(id)) throw new Error('visible retirement failed');
    }, reason);
    await expect.poll(() => page.evaluate(() => window.__nativeFixture.closed)).toEqual(['pty-1']);
    expect(await page.evaluate(() => window.__owner.getSnapshot().length)).toBe(0);
    await page.evaluate(() => window.__owner.dispose());
  });
}

test('settled exit with an output failure removes without requesting termination', async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true }); await configure(page); await create(page);
  await own(page).locator('.nav-row').click();
  await page.evaluate(() => window.__nativeFixture.exit('pty-1', 0, undefined, { error: 'fixture PTY read failed' }));
  await page.getByRole('button', { name: /Runner terminated/ }).click();
  await expect(page.locator('.runner-status-detail:visible')).toContainText('fixture PTY read failed');
  await confirm(page);
  await expect(own(page)).toHaveCount(0);
  expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual([]);
  await expect(page.locator('.termination-failures')).toHaveCount(0);
});

test('removal joins a delayed PTY open without starting its control or touching a neighbor', async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true }); await page.goto('/');
  const result = await page.evaluate(async () => {
    const { RunnerSessions } = await import('/src/hub/RunnerSessions.ts');
    const owner = new RunnerSessions();
    const native = window.__TAURI_INTERNALS__, fixture = window.__nativeFixture, invoke = native.invoke;
    let release;
    const held = new Promise(resolve => { release = resolve; });
    native.invoke = async (command, args) => {
      const result = await invoke(command, args);
      if (command === 'pty_open' && args.request.runnerLocation === '/fixture/other') await held;
      return result;
    };
    const pending = owner.create('/fixture/other');
    const neighbor = owner.create('/fixture/install');
    owner.close(pending.session.view.id);
    await neighbor.launched;
    release();
    await pending.launched;
    await new Promise(resolve => setTimeout(resolve, 150));
    const result = { closed: [...fixture.closed], removedControl: pending.session.control.sessionId,
      visible: owner.getSnapshot().map(view => view.id), neighbor: neighbor.session.view.id, failures: owner.failures.length };
    await owner.dispose();
    return result;
  });
  expect(result).toEqual({ closed: ['pty-1'], visible: [result.neighbor], neighbor: result.neighbor, failures: 0 });
});

test('lost launch reply stays unconfirmed without a PTY handle', async ({ page }) => {
  await transport(page, undefined, { failedLocations: { '/fixture/other': {
    code: 'ownership-unknown', detail: 'fixture launch response lost',
  } } });
  await page.goto('/');
  await page.evaluate(async () => {
    const { RunnerSessions } = await import('/src/hub/RunnerSessions.ts');
    const owner = window.__unknownLaunch = new RunnerSessions();
    const { session, launched } = owner.create('/fixture/other');
    await launched;
    owner.close(session.view.id);
  });
  await expect.poll(() => page.evaluate(() => window.__unknownLaunch.failures.length)).toBe(1);
  const diagnostic = await page.evaluate(() => {
    const owner = window.__unknownLaunch, id = owner.failures[0].id;
    const session = owner.getFailure(id);
    const result = { settled: session.terminationSettled, retryable: session.canRetryTermination,
      detail: session.presentation.notifications.entries.map(message => message.text) };
    const retained = owner.getFailure(id) === session;
    owner.dismissFailure(id, session);
    return { ...result, retained, hidden: !owner.getFailure(id), stillUnsettled: !session.terminationSettled };
  });
  expect(diagnostic).toMatchObject({ settled: false, retryable: false, retained: true, hidden: true, stillUnsettled: true });
  expect(JSON.stringify(diagnostic.detail)).toContain('fixture launch response lost');
  expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual([]);
});

test('unsettled native exit can reconcile through an authoritative retry result', async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true }); await configure(page); await create(page);
  await own(page).locator('.nav-row').click();
  await page.evaluate(() => {
    window.__nativeFixture.exit('pty-1', 1, undefined, { settled: false, terminationError: 'fixture job still owned' });
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    let calls = 0;
    native.invoke = async (command, args) => {
      if (command !== 'pty_close' || args.id !== 'pty-1') return invoke(command, args);
      if (++calls === 1) throw { code: 'termination-failed', detail: 'fixture termination denied' };
      return true;
    };
  });
  await confirm(page);
  await page.locator('.termination-failures button').click();
  await expect(page.locator('.runner-output-diagnostic').last()).toContainText('fixture termination denied');
  await tabAction(page.locator('.termination-failures'), 'retryTermination');
  await expect(page.locator('.termination-failures')).toHaveCount(0);
});

for (const mode of ['failed', 'unconfirmed']) {
  test(`runner removal ${mode} termination reopens original full log without launching`, async ({ page }) => {
    await transport(page, undefined, { auto: true, work: true }); await configure(page); await create(page); await create(page);
    await own(page).locator('.nav-row').click();
    await page.getByRole('textbox', { name: 'Runner instructions', exact: true }).fill('unsent');
    await page.evaluate(mode => {
      window.__nativeFixture.emit('pty-1', '\r\nORIGINAL_SCROLLBACK\r\n' + Array.from({ length: 300 }, (_, i) => 'row ' + i).join('\r\n'));
      const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
      native.invoke = (command, args) => command === 'pty_close' && args.id === 'pty-1'
        ? mode === 'failed' ? Promise.reject({ code: 'termination-failed', detail: 'fixture exact termination failed' }) : Promise.resolve()
        : invoke(command, args);
    }, mode);
    await confirm(page);
    await expect(own(page)).toHaveCount(0);
    await expect(page.locator('.termination-failures')).toBeVisible({ timeout: 15000 });
    const before = await page.evaluate(() => window.__nativeFixture.count());
    await page.locator('.termination-failures button').click();
    await expect(page.locator('.terminal-host .xterm-screen')).toBeVisible();
    await expect(page.locator('.runner-output-diagnostic').filter({
      hasText: mode === 'failed' ? 'fixture exact termination failed' : 'unconfirmed',
    })).toHaveCount(1);
    await page.locator('.terminal-host').evaluate(host => {
      let fiber = host[Object.keys(host).find(key => key.startsWith('__reactFiber$'))];
      for (; fiber; fiber = fiber.return) {
        const terminal = fiber.memoizedProps?.session?.terminal;
        if (terminal?.element?.parentElement === host) { terminal.scrollToTop(); return; }
      }
      throw new Error('Mounted retained terminal was not found');
    });
    await expect(page.locator('.xterm-rows')).toContainText('ORIGINAL_SCROLLBACK');
    expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(before);
    await expect(page.getByRole('button', { name: /Dismiss retained log|Retry (Runner )?termination/i })).toHaveCount(0);
    const incident = page.locator('.runner-output-diagnostic').last();
    await expect(incident).toHaveAttribute('data-tone', mode === 'failed' ? 'error' : 'warning');
    if (mode === 'failed') {
      await incident.locator('.runner-status-toggle').click();
      await expect(incident.locator('.runner-status-detail')).toContainText('fixture exact termination failed');
      await expect(incident.locator('.runner-status-detail')).not.toContainText('Runner termination failed.');
    } else {
      await expect(incident.locator('.runner-status-title')).toHaveText('Runner termination is unconfirmed.');
      await expect(incident.locator('.runner-status-detail, .runner-status-chevron')).toHaveCount(0);
    }
    await incident.locator('.runner-status-dismiss').click();
    await expect(page.locator('.runner-output-diagnostic')).toHaveCount(0);
    await expect(page.locator('.xterm-rows')).toContainText('ORIGINAL_SCROLLBACK');
    const retained = page.locator('.termination-failures button');
    await expect(retained).toBeVisible();
    await page.locator('.runner-row .nav-row').click();
    await expect(page.locator('.terminal-host .xterm-screen')).toBeVisible();
    await retained.press('Shift+F10');
    const menu = page.locator('.hub-context-menu');
    await expect(menu.locator('.hub-context-menu-heading')).toHaveText(['Runner Management', 'Tab Management']);
    await expect(menu.getByRole('menuitem')).toHaveText([
      'Copy Termination Problem Information', 'Retry Runner Termination', 'Duplicate Runner tab', 'Close Tab',
    ]);
    await expect(menu.getByRole('separator')).toHaveCount(2);
    await expect(menu.getByRole('menuitem').first()).toBeFocused();
    await page.evaluate(() => window.__nativeFixture.exit('pty-1', 0));
    await expect(menu).toHaveCount(0);
    await expect(page.locator('.termination-failures')).toHaveCount(0);
    await expect(page.locator('.runner-row .nav-row')).toHaveAttribute('aria-current', 'page');
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).tabs.length)).toBe(1);
    await page.reload();
    await expect(page.locator('.runner-row')).toHaveCount(1);
    await expect(page.locator('.runner-row')).toContainText('Runner 2');
  });
}

test('tab updates reconcile only the originating Runner and Single Entry drafts only publish', async ({ page }) => {
  await transport(page);
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { RunnerSessions } = await import('/src/hub/RunnerSessions.ts');
    const owner = new RunnerSessions();
    const first = owner.create('/fixture/install'), second = owner.create('/fixture/install');
    await Promise.all([first.launched, second.launched]);
    const recent = [], navigation = [];
    const reconcile = owner.recentWork.reconcile.bind(owner.recentWork);
    owner.recentWork.reconcile = (id, ...args) => { recent.push(id); return reconcile(id, ...args); };
    const observe = owner.navigation.observe.bind(owner.navigation);
    owner.navigation.observe = (id, ...args) => { navigation.push(id); return observe(id, ...args); };
    let saves = 0, updates = 0;
    const save = owner.workspace.save.bind(owner.workspace);
    owner.workspace.save = (...args) => { saves++; return save(...args); };
    const unsubscribe = owner.subscribe(() => updates++);
    owner.entry.setDraft('unsent Single Entry instruction');
    const entry = { recent: recent.length, navigation: navigation.length, saves, updates };
    first.session.rename('Renamed');
    const tabs = JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).tabs;
    const tab = { recent: [...recent], navigation: [...navigation], saves, updates, names: tabs.map(value => value.name) };
    unsubscribe();
    await owner.dispose();
    return { entry, tab, id: first.session.view.id };
  });
  expect(result.entry).toEqual({ recent: 0, navigation: 0, saves: 0, updates: 1 });
  expect(result.tab).toEqual({ recent: [result.id], navigation: [result.id], saves: 1, updates: 2, names: ['Renamed', 'Runner 2'] });
});

test('a Runner change leaves the projections of other tabs and unchanged rows in place', async ({ page }) => {
  await transport(page);
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { RunnerSessions } = await import('/src/hub/RunnerSessions.ts');
    const owner = new RunnerSessions();
    const runners = ['one', 'two', 'three'].map(() => owner.create('/fixture/install'));
    await Promise.all(runners.map(runner => runner.launched));
    const ids = runners.map(({ session }) => session.view.id);
    const reads = [], published = [];
    for (const { session } of runners) {
      const { get } = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(session), 'tabView');
      Object.defineProperty(session, 'tabView', { get() { reads.push(ids.indexOf(this.view.id)); return get.call(this); } });
    }
    owner.subscribe(changed => published.push(changed && [...changed].map(id => ids.indexOf(id))));
    const observe = action => {
      const rows = owner.getSnapshot(), revisions = ids.map(owner.revision);
      reads.length = published.length = 0;
      action();
      const current = owner.getSnapshot();
      return { reads: [...reads], published: [...published], list: current === rows,
        rows: current.map((row, index) => row === rows[index]),
        revisions: ids.map((id, index) => owner.revision(id) === revisions[index]) };
    };
    const url = 'https://chatgpt.com/c/00000000-0000-4000-8000-000000000001';
    const hidden = observe(() => runners[0].session.setWorkCompletionUrl({ url, trigger: 'none' }));
    const saved = JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).tabs.map(tab => tab.workCompletionUrl?.url);
    const visible = observe(() => runners[1].session.rename('Renamed'));
    const entry = observe(() => owner.entry.setDraft('unsent'));
    const navigation = observe(() => owner.navigation.transition('custom', owner.getSnapshot(), 'Domain'));
    await owner.dispose();
    return { hidden, saved, visible, entry, navigation, url };
  });
  // State outside the row still reaches storage and the subscribers of its own tab.
  expect(result.hidden).toEqual({ reads: [0], published: [[0]], list: true, rows: [true, true, true],
    revisions: [false, true, true] });
  expect(result.saved).toEqual([result.url, undefined, undefined]);
  expect(result.visible).toEqual({ reads: [1], published: [[1]], list: false, rows: [true, false, true],
    revisions: [true, false, true] });
  expect(result.entry).toEqual({ reads: [], published: [[]], list: true, rows: [true, true, true],
    revisions: [false, false, false] });
  expect(result.navigation).toEqual({ reads: [0, 1, 2], published: [undefined], list: true, rows: [true, true, true],
    revisions: [false, false, false] });
});

test('a rejected workspace save keeps the last commit and another tab retries every pending change', async ({ page }) => {
  await transport(page);
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { RunnerSessions } = await import('/src/hub/RunnerSessions.ts');
    const owner = new RunnerSessions();
    const runners = ['one', 'two', 'three'].map(() => owner.create('/fixture/install'));
    await Promise.all(runners.map(runner => runner.launched));
    const [first, second, third] = runners.map(({ session }) => session);
    first.showDiagnostic('Retained notice');
    const incident = first.presentation.notifications.retained.at(-1).id;
    const stored = () => localStorage.getItem('agent-runner-hub.workspace.v1');
    const committed = stored(), set = Storage.prototype.setItem;
    let writes = 0;
    Storage.prototype.setItem = function(key, value) {
      if (key === 'agent-runner-hub.workspace.v1') { writes++; throw new Error('Quota exceeded'); }
      return set.call(this, key, value);
    };
    second.rename('Pending');
    // The owner rolls this change back without another event.
    first.presentation.notifications.dismiss(incident);
    const rejected = { writes, kept: stored() === committed, failed: owner.workspace.hasFailedSave };
    Storage.prototype.setItem = set;
    third.rename('Retry');
    const { tabs } = JSON.parse(stored());
    const retried = { names: tabs.map(tab => tab.name), failed: owner.workspace.hasFailedSave,
      notice: tabs[0].incidents.some(item => item.id === incident) };
    await owner.dispose();
    return { rejected, retried };
  });
  expect(result.rejected).toEqual({ writes: 2, kept: true, failed: true });
  expect(result.retried).toEqual({ names: ['Runner 1', 'Pending', 'Retry'], failed: false, notice: true });
});
