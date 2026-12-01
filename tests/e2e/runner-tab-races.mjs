import { openAppMenu, chooseAppPreference } from './application-menu.mjs';
export function registerRunnerTabRaces({ test, expect, transport, configure, create }) {
    for (const dispose of [false, true]) test(`Unsupported presentation allows ${dispose ? 'dispose' : 'close'} without semantic requests`, async ({ page }) => {
      await transport(page, undefined, { auto: true, work: true }); await page.goto('/');
      const result = await page.evaluate(async dispose => {
        const { RunnerSession } = await import('/src/hub/RunnerSessions.ts');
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
    await own(page).locator('.remove-action').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Terminate and close tab', exact: true }).click();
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
    await failed.hover(); await failed.locator('.remove-action').click();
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
    test(`runner removal settings and hover focus ${language} ${theme}`, async ({ page }, info) => {
      await transport(page, undefined, { auto: true, work: true, recoveryContexts: [] });
      await configure(page); await create(page);
      await openAppMenu(page, 'runner');
      const preference = page.getByRole('menuitemcheckbox', { name: 'Confirm before removing Runner tab', exact: true });
      await expect(preference).toBeChecked();
      await preference.click();
      await expect(preference).not.toBeChecked();
      await chooseAppPreference(page, 'view', 'theme', theme);
      await chooseAppPreference(page, 'settings', 'language', language);
      await page.keyboard.press('Escape');
      await own(page).hover();
      const rename = own(page).locator('.rename-action'), trash = own(page).locator('.remove-action');
      await expect(rename).toHaveCSS('opacity', '1'); await expect(trash).toHaveCSS('opacity', '1');
      expect((await trash.boundingBox()).x).toBeGreaterThan((await rename.boundingBox()).x);
      await page.mouse.move(900, 20); await own(page).locator('.nav-row').focus();
      await expect(trash).toHaveCSS('opacity', '1');
      await page.keyboard.press('Tab'); await expect(rename).toBeFocused();
      await page.keyboard.press('Tab'); await expect(trash).toBeFocused();
      await info.attach('sidebar-actions', { body: await page.screenshot({ path: info.outputPath('sidebar-actions.png') }), contentType: 'image/png' });
      await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1'))
        .tabs[0].recovery?.runMode)).toBe('task-run');
      await page.reload();
      await expect(own(page)).toBeVisible();
      expect(await page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.preferences.v1')).confirmRunnerRemoval)).toBe(false);
      await expect.poll(() => page.evaluate(() => window.__nativeFixture.sessions.get('pty-1')?.feature?.features.results
        .some(result => result.operation === 'work.list' && result.state === 'accepted'))).toBe(true);
      await own(page).locator('.remove-action').click();
      await expect(own(page)).toHaveCount(0);
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await openAppMenu(page, 'runner');
      const label = language === 'en' ? 'Confirm before removing Runner tab' : '러너 탭 제거 전 확인';
      await page.getByRole('menuitemcheckbox', { name: label, exact: true }).click();
      await page.keyboard.press('Escape');
      await page.locator('.add-runner').click();
      await expect(page.locator('.runner-row')).toHaveCount(1);
      await page.locator('.runner-row .remove-action').click();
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
    test(`runner removal excludes unsafe ${reason} from reuse`, async ({ page }) => {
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
  test('runner removal hidden idle allocation takes exact released session once and shutdown owns it', async ({ page }) => {
    await transport(page, undefined, { auto: true, work: true }); await page.goto('/');
    await page.evaluate(async () => {
      const { RunnerSessions } = await import('/src/hub/RunnerSessions.ts');
      const owner = window.__owner = new RunnerSessions();
      const { session, launched } = owner.create('/fixture/install');
      await launched; await session.control.fresh(); await session.references.verifyAssignment();
      await new Promise(resolve => session.terminal.write('HIDDEN_HISTORY\r\n' + 'old line\r\n'.repeat(200), resolve));
      window.__original = session; window.__oldId = session.view.id;
      owner.close(session.view.id);
    });
    await expect.poll(() => page.evaluate(() => window.__original.reusableIdle)).toBe(true);
    const result = await page.evaluate(async () => {
      const owner = window.__owner, session = window.__original, old = window.__oldId;
      const first = owner.allocate('/fixture/install', Symbol('first'));
      const second = owner.allocate('/fixture/install', Symbol('second'));
      await second.launched;
      await new Promise(resolve => session.terminal.write('', resolve));
      const result = { exact: first.session === session, different: second.session !== session,
        noHistory: !Array.from({ length: session.terminal.buffer.active.length }, (_, i) =>
          session.terminal.buffer.active.getLine(i)?.translateToString()).join('\n').includes('HIDDEN_HISTORY'),
        newId: session.view.id !== old, orders: owner.getSnapshot().map(s => s.createdOrder),
        oldSelections: !!owner.getSelections(old), newSelections: !!owner.getSelections(session.view.id),
        count: window.__nativeFixture.count(), closed: [...window.__nativeFixture.closed],
        tabs: JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).tabs.length };
      await owner.dispose(); return result;
    });
    expect(result).toEqual({ exact: true, different: true, noHistory: true, newId: true, orders: [2, 3],
      oldSelections: false, newSelections: true, count: 2, closed: [], tabs: 2 });
    expect(await page.evaluate(() => [...new Set(window.__nativeFixture.closed)].sort())).toEqual(['pty-1', 'pty-2']);
  });
  test('runner removal Single Entry reuse-idle presents hidden session as a new tab', async ({ page }) => {
    await transport(page, undefined, { auto: true, work: true }); await page.goto('/');
    await page.evaluate(async () => {
      const { RunnerSessions } = await import('/src/hub/RunnerSessions.ts');
      const owner = window.__owner = new RunnerSessions({ allocationPolicy: 'reuse-idle' });
      const created = owner.create('/fixture/install'); await created.launched;
      await created.session.control.fresh(); window.__original = created.session;
      window.__oldId = created.session.view.id;
    });
    await expect.poll(() => page.evaluate(() => window.__original.reusableIdle)).toBe(true);
    await page.evaluate(() => window.__owner.close(window.__oldId));
    await expect.poll(() => page.evaluate(() => window.__original.reusableIdle)).toBe(true);
    await page.evaluate(async () => {
      const owner = window.__owner; owner.entry.setDraft('/status'); await owner.entry.submit('/fixture/install');
      const result = window.__nativeFixture.sessions.get('pty-1').control.results.find(r => r.command === '/status');
      Object.assign(result, { state: 'accepted', phase: 'completed' });
      await window.__nativeFixture.publish('pty-1');
    });
    await expect.poll(() => page.evaluate(() => window.__original.control.commandUnresolved)).toBe(false);
    const result = await page.evaluate(async () => {
      const owner = window.__owner;
      const evidence = { same: owner.get(owner.entry.runnerId) === window.__original,
        newId: owner.entry.runnerId !== window.__oldId, count: window.__nativeFixture.count() };
      await owner.dispose(); return evidence;
    });
    expect(result).toEqual({ same: true, newId: true, count: 1 });
  });
  test('settled exit with an output failure removes without requesting termination', async ({ page }) => {
    await transport(page, undefined, { auto: true, work: true }); await configure(page); await create(page);
    await own(page).locator('.nav-row').click();
    await page.evaluate(() => window.__nativeFixture.exit('pty-1', 0, undefined, { error: 'fixture PTY read failed' }));
    await expect(page.locator('.runner-output-diagnostic')).toContainText('fixture PTY read failed');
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
      const result = { settled: session.terminationSettled, retryable: session.canRetryTermination, detail: session.diagnostics };
      owner.dismissFailure(id);
      return result;
    });
    expect(diagnostic).toMatchObject({ settled: false, retryable: false });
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
    await page.getByRole('button', { name: 'Retry termination' }).click();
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
      await expect(page.locator('.runner-output-diagnostic')).toContainText(mode === 'failed' ? 'termination-failed fixture exact termination failed' : 'unconfirmed');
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
      await page.getByRole('button', { name: 'Dismiss retained log' }).click();
      await expect(page.locator('.termination-failures')).toHaveCount(0);
      await page.locator('.runner-row .nav-row').click();
      await expect(page.locator('.terminal-host .xterm-screen')).toBeVisible();
      await page.evaluate(() => window.__nativeFixture.exit('pty-1', 0));
      await expect(page.locator('.termination-failures')).toHaveCount(0);
      await expect(page.locator('.runner-row .nav-row')).toHaveAttribute('aria-current', 'page');
      expect(await page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).tabs.length)).toBe(1);
      await page.reload();
      await expect(page.locator('.runner-row')).toHaveCount(1);
      await expect(page.locator('.runner-row')).toContainText('Runner 2');
    });
  }
}
