import { quickField } from './quick-settings-actions.mjs';
import { drop } from './composer-attachments.mjs';
import { chooseAppPreference } from './application-menu.mjs';
export function registerRunnerRestarts({ test, expect, transport, configure, create }) {
  // Production Hub orchestration with a simulated native transport, never native acceptance.
  async function owner(page, count = 1, options = {}, verified = false) {
    await transport(page, undefined, { auto: true, work: true, ...options });
    await page.goto('/');
    await page.evaluate(async ({ count, verified }) => {
      const { RunnerSessions } = await import('/src/hub/RunnerSessions.ts');
      const owner = window.__restartOwner = new RunnerSessions();
      if (verified) owner.setInstallation({ root: '/fixture/install', python: '/fixture/python' });
      window.__originals = [];
      for (let i = 0; i < count; i++) {
        const { session, launched } = owner.create('/fixture/install');
        await launched; await session.control.fresh(); await session.references.verifyAssignment();
        window.__originals.push(session);
      }
    }, { count, verified });
  }
  const snapshot = page => page.evaluate(() => window.__restartOwner.restarts.snapshot);
  const cleanup = page => page.evaluate(() => window.__restartOwner.dispose());
  const context = { runMode: 'direct-run', disposition: 'completed', reference: { version: 1, family: 'direct-run',
    session_id: 'origin', generation_id: 'generation', thread_id: 'thread', resume_id: '', source_exec_run_id: 'exec' } };
  for (const [scenario, counter, code] of [
    ['adopted', 'contextRestored'], ['incomplete history', 'contextRestored'], ['unavailable history', 'contextRestored'],
    ['mode only', 'modeRestored'], ['blocked', 'restorationFailed', 'RECOVERY_ELIGIBILITY_UNVERIFIED'],
    ['uncertain', 'restorationUncertain', 'RECOVERY_RECEIPT_UNVERIFIED'],
  ]) {
    test(`global restart reports ${scenario} recovery separately from replacement launch`, async ({ page }) => {
      const exact = { ...context, history: scenario === 'incomplete history' ? 'incomplete' : scenario === 'unavailable history' ? null : 'displayed',
        observation: scenario === 'blocked' ? { ownership: 'in_use', disposition: 'in_use' } : undefined };
      await owner(page, 1, { recoveryContexts: [exact], recoveryResults: scenario === 'uncertain' ? { 'pty-2': 'partial' } : {} });
      await page.evaluate(({ exact, scenario }) => {
        const original = window.__nativeFixture.sessions.get('pty-1');
        original.feature.config.current.run_mode = exact.runMode;
        if (scenario !== 'mode only') original.connectedRecovery = exact;
        const fixture = window.__nativeFixture;
        fixture.notify('pty-1', 'recovery.changed', fixture.connectedRecovery(original));
      }, { exact, scenario });
      await expect.poll(() => page.evaluate(() => window.__originals[0].tab.recovery?.runMode)).toBe(exact.runMode);
      await page.evaluate(() => window.__restartOwner.restartAll());
      await expect.poll(async () => (await snapshot(page))[counter]).toBe(1);
      const batch = await snapshot(page);
      expect(batch).toMatchObject({ restarted: 0, pending: 0, running: 0, failed: 0 });
      expect(await page.evaluate(() => {
        const { items } = window.__restartOwner.restarts.snapshot;
        const [item] = items;
        return Object.isFrozen(items) && Object.isFrozen(item)
          && (!item.detail || Object.isFrozen(item.detail) && Object.isFrozen(item.detail.values));
      })).toBe(true);
      expect(batch.failures).toHaveLength(code ? 1 : 0);
      if (code) expect(batch.items).toEqual([{ ...batch.failures[0],
        status: scenario === 'blocked' ? 'restoration-failed' : 'restoration-uncertain' }]);
      if (code) expect(batch.failures[0].detail).toMatchObject({
        key: scenario === 'blocked' ? 'restart.restorationFailed' : 'restart.restorationUncertain',
        values: { detail: { key: 'lifecycle.recovery', values: { code } } },
      });
      const replacement = await page.evaluate(() => {
        const original = window.__originals[0], next = window.__restartOwner.get(original.view.id);
        return { replaced: original !== next, status: next.view.status, canSubmit: next.view.canSubmit,
          history: next.control.recovery.history, code: next.control.recovery.code, retained: window.__restartOwner.failures.length };
      });
      expect(replacement).toMatchObject({ replaced: true, status: 'running', canSubmit: true, code, retained: 0 });
      if (scenario === 'incomplete history' || scenario === 'unavailable history')
        expect(replacement.history).toBe(scenario === 'incomplete history' ? 'incomplete' : 'unverified');
      await cleanup(page);
    });
  }
  test('runner removal verifies connected release when prior capture has not finished', async ({ page }) => {
    await owner(page, 2, { recoveryContexts: [context] });
    const ids = await page.evaluate(exact => {
      const [original, neighbor] = window.__originals;
      const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
      native.invoke = async (command, args) => {
        if (command === 'runner_feature' && args.id === 'pty-1' && args.request.request.operation === 'recovery.current'
          && !window.__releaseCapture) await new Promise(resolve => { window.__releaseCapture = resolve; });
        return invoke(command, args);
      };
      const fixture = window.__nativeFixture.sessions.get('pty-1');
      fixture.feature.config.current.run_mode = exact.runMode;
      fixture.connectedRecovery = exact;
      void original.control.recovery.refreshConnected();
      return [original.view.id, neighbor.view.id];
    }, context);
    await expect.poll(() => page.evaluate(() => !!window.__releaseCapture)).toBe(true);
    expect(await page.evaluate(id => [window.__originals[0].tab.recovery?.reference, window.__restartOwner.close(id)], ids[0])).toEqual([undefined, true]);
    await expect.poll(() => page.evaluate(() => window.__nativeFixture.closed)).toEqual(['pty-1']);
    expect(await page.evaluate(id => {
      window.__releaseCapture();
      return window.__restartOwner.get(id) === window.__originals[1];
    }, ids[1])).toBe(true);
    await page.evaluate(id => window.__restartOwner.close(id), ids[1]);
    await expect.poll(() => page.evaluate(() => window.__originals[1].reusableIdle)).toBe(true);
    expect(await page.evaluate(() => window.__restartOwner.allocate('/fixture/install').session === window.__originals[1])).toBe(true);
    await cleanup(page);
  });
  test('global restart toolbar projects mixed snapshot outcomes into counts and rows', async ({ page }) => {
    await transport(page, undefined, { auto: true, work: true }); await configure(page);
    await page.evaluate(async () => {
      const { RunnerRestarts } = await import('/src/hub/RunnerRestarts.ts');
      const request = RunnerRestarts.prototype.request;
      RunnerRestarts.prototype.request = function () {
        const settled = ['restarted', 'context-restored', 'mode-restored', 'removed',
          { state: 'restoration-failed', detail: 'Fixture restoration failed' },
          { state: 'restoration-uncertain', detail: 'Fixture restoration unconfirmed' }];
        return request.call(this, [
          ...settled.map((outcome, index) => ({ name: 'Runner ' + (index + 1), ready: () => true, restart: async () => outcome })),
          { name: 'Runner 7', ready: () => true, restart: () => new Promise(resolve => { window.__settleRestart = resolve; }) },
          { name: 'Runner 8', ready: () => false, restart: async () => 'restarted' },
        ]);
      };
    });
    const action = page.locator('.toolbar-restart'), trigger = page.locator('.restart-progress-trigger');
    const panel = page.locator('.restart-progress-panel');
    await action.click();
    await expect(trigger).toContainText('Restart 6/8');
    await expect(trigger.locator('progress')).toHaveAttribute('value', '6');
    await trigger.focus();
    await expect(panel.locator('p').first()).toHaveText('Restarted 3 · restarting 1 · pending 1 · failed 2 · removed 1');
    await expect(panel.locator('li')).toHaveText([
      'Runner 1 · Restarted', 'Runner 2 · Context restored', 'Runner 3 · Mode restored', 'Runner 4 · Removed',
      'Runner 5 · Restoration failedFixture restoration failed',
      'Runner 6 · Restoration unconfirmedFixture restoration unconfirmed', 'Runner 7 · Restarting', 'Runner 8 · Pending',
    ]);
    await action.click();
    await expect(trigger).toContainText('Restart 6/8');
  });
  async function replacement(page, path, mode = 'connecting') {
    await owner(page, path === 'speculative' ? 0 : 1);
    if (path === 'speculative') {
      await page.evaluate(() => window.__restartOwner.setInstallation({ root: '/fixture/install', python: '/fixture/python' }));
      await expect.poll(() => page.evaluate(() => window.__restartOwner.poolSnapshot.state)).toBe('ready');
    } else if (path === 'hidden') {
      await page.evaluate(() => window.__restartOwner.close(window.__originals[0].view.id));
      await expect.poll(() => page.evaluate(() => window.__originals[0].reusableIdle)).toBe(true);
    }
    await page.evaluate(mode => {
      const native = window.__TAURI_INTERNALS__, invoke = native.invoke, fixture = window.__nativeFixture;
      native.invoke = async (command, args) => {
        const result = await invoke(command, args);
        if (command === 'pty_open' && result === 'pty-2') {
          const { control } = fixture.sessions.get(result);
          control.state = mode === 'post-open' ? 'connecting' : mode;
          if (mode === 'post-open') setTimeout(() => {
            control.state = 'disconnected';
            control.detail = 'replacement initialization failed';
            void fixture.publish(result);
          }, 50);
        }
        return result;
      };
      window.__restartOwner.restartAll();
    }, mode);
    await expect.poll(() => page.evaluate(() => window.__nativeFixture.count())).toBe(2);
  }
  const replacementObserved = page => page.evaluate(() => window.__nativeFixture.observed.has('pty-2'));
  const releaseReplacement = () => {
    const fixture = window.__nativeFixture;
    fixture.sessions.get('pty-2').control.state = 'ready';
    return fixture.publish('pty-2');
  };

  test('global restart unchanged eligible pending target cannot feed its own microtask loop', async ({ page }) => {
    await owner(page, 0);
    const result = await page.evaluate(async () => {
      const { RunnerRestarts } = await import('/src/hub/RunnerRestarts.ts');
      let calls = 0, ready = true;
      const r = new RunnerRestarts(() => r.observe());
      r.request([{ name: 'eligible', ready: () => ready, restart: async () => {
        if (++calls === 8) r.dispose(); // Bound the regression probe even on the broken scheduler.
        return 'pending';
      } }]);
      const flush = () => new Promise(resolve => setTimeout(resolve, 0));
      await flush();
      for (let i = 0; i < 20; i++) r.observe();
      await flush(); const unchanged = calls;
      ready = false; r.observe(); await flush();
      ready = true; r.observe(); await flush();
      r.dispose(); return { unchanged, transitioned: calls };
    });
    expect(result).toEqual({ unchanged: 1, transitioned: 2 });
    await cleanup(page);
  });

  for (const path of ['visible', 'hidden', 'speculative']) {
    test(`global restart ${path} replacement awaits authenticated readiness after PTY open`, async ({ page }) => {
      await replacement(page, path);
      await expect.poll(() => replacementObserved(page)).toBe(true);
      expect((await snapshot(page)).restarted).toBe(0);
      expect((await snapshot(page)).running).toBe(1);
      expect(await page.evaluate(() => window.__restartOwner.restartAll())).toBe(true);
      expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual(['pty-1']);
      await page.evaluate(releaseReplacement);
      await expect.poll(async () => (await snapshot(page)).restarted).toBe(1);
      expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(2);
      await cleanup(page);
    });
  }

  test('global restart waits for authenticated observation coverage to recover', async ({ page }) => {
    await owner(page);
    await page.evaluate(async () => {
      const f = window.__nativeFixture;
      f.sessions.get('pty-1').control.unverified = true;
      await f.publish('pty-1');
      window.__restartOwner.restartAll();
    });
    expect((await snapshot(page)).pending).toBe(1);
    expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual([]);
    await page.evaluate(async () => {
      const f = window.__nativeFixture;
      f.sessions.get('pty-1').control.unverified = false;
      await f.publish('pty-1');
    });
    await expect.poll(async () => (await snapshot(page)).restarted).toBe(1);
    expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(2);
    await cleanup(page);
  });

  for (const fault of ['work.list', 'references.list', 'transient']) {
    test(`global restart bounds ${fault} revalidation and recovers the original batch`, async ({ page }) => {
      await owner(page);
      await page.evaluate(fault => {
        const s = window.__originals[0], verify = s.verifyRestart.bind(s);
        s.control.work.suspendDiscovery();
        s.control.work.coverageChanged(true);
        window.__verificationCount = 0; window.__inspectionFailed = true;
        s.verifyRestart = async () => {
          window.__verificationCount++;
          if (fault === 'transient' && window.__inspectionFailed) throw new Error('transient verification');
          return verify();
        };
        const fixture = window.__nativeFixture.sessions.get('pty-1').feature, submit = fixture.submit.bind(fixture);
        fixture.submit = async request => {
          const admission = await submit(request);
          if (window.__inspectionFailed && fault === 'work.list' && request.operation === fault)
            Object.assign(fixture.features.results.find(r => r.id === admission.id),
              { state: 'failure', phase: 'completed', reply: null, code: 'INSPECTION_UNAVAILABLE' });
          return admission;
        };
        const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
        native.invoke = async (command, args) => {
          if (window.__inspectionFailed && fault === 'references.list' && args.id === 'pty-1'
            && args.request?.operation === fault) throw new Error('inspection unavailable');
          return invoke(command, args);
        };
        window.__restartOwner.restartAll();
      }, fault);
      await expect.poll(async () => (await snapshot(page)).pending === 1
        && await page.evaluate(() => window.__verificationCount === 1)).toBe(true);
      await page.waitForTimeout(1800);
      expect(await page.evaluate(() => window.__verificationCount)).toBe(1);
      expect((await snapshot(page)).pending).toBe(1);
      expect(await page.evaluate(() => window.__originals[0].restartReady)).toBe(true);
      expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual([]);
      await page.evaluate(() => {
        window.__inspectionFailed = false;
        window.__restartOwner.restartAll();
        window.__restartOwner.restartAll();
      });
      await expect.poll(async () => (await snapshot(page)).restarted).toBe(1);
      expect(await page.evaluate(() => window.__verificationCount)).toBe(2);
      expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(2);
      await cleanup(page);
    });
  }

  for (const path of ['visible', 'hidden', 'speculative']) {
    for (const failure of ['disconnected', 'post-open']) {
      test(`global restart ${path} replacement retains ${failure} failure without success`, async ({ page }) => {
        await replacement(page, path, failure);
        await expect.poll(async () => (await snapshot(page)).failed).toBe(1);
        expect((await snapshot(page)).restarted).toBe(0);
        // Background replacements settle owned cleanup while retaining diagnostics for inspection.
        expect(await page.evaluate(() => window.__nativeFixture.closed))
          .toEqual(path === 'visible' ? ['pty-1'] : ['pty-1', 'pty-2']);
        expect(await page.evaluate(() => window.__restartOwner.failures.length)).toBeGreaterThan(0);
        if (path !== 'speculative') expect(await page.evaluate(() => {
          const o = window.__restartOwner;
          return o.failures.some(f => o.getFailure(f.id) === window.__originals[0]);
        })).toBe(true);
        await cleanup(page);
      });
    }
  }

  test('global restart unresolved native inventory stays single flight and the UI stays responsive', async ({ page }) => {
    await owner(page);
    await page.evaluate(() => {
      window.__inventoryRequests = 0;
      window.__originals[0].control.work.suspendDiscovery();
      window.__originals[0].control.work.coverageChanged(true);
      const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
      native.invoke = async (command, args) => {
        if (command === 'runner_feature' && args.id === 'pty-1' && args.request.request.operation === 'work.list') {
          window.__inventoryRequests++;
          await new Promise(resolve => { window.__releaseInventory = resolve; });
        }
        return invoke(command, args);
      };
      window.__restartOwner.restartAll();
    });
    await expect.poll(() => page.evaluate(() => window.__inventoryRequests)).toBe(1);
    await page.waitForTimeout(1800);
    expect(await page.evaluate(() => [window.__inventoryRequests, window.__restartOwner.restartAll()])).toEqual([1, true]);
    expect((await snapshot(page)).running).toBe(1);
    await page.evaluate(() => window.__releaseInventory());
    await expect.poll(async () => (await snapshot(page)).restarted).toBe(1);
    await cleanup(page);
  });

  test('global restart retry preserves two slots and skips running and settled items', async ({ page }) => {
    await owner(page, 3);
    await page.evaluate(() => {
      window.__releases = [];
      for (const [index, session] of window.__originals.entries()) {
        const verify = session.verifyRestart.bind(session);
        session.verifyRestart = async () => {
          await new Promise(resolve => { window.__releases.push({ index, resolve }); });
          return verify();
        };
      }
      window.__restartOwner.restartAll();
    });
    await expect.poll(async () => (await snapshot(page)).items.map(item => item.status)).toEqual(['running', 'running', 'pending']);
    await page.evaluate(async () => {
      const owner = window.__restartOwner;
      const { launched } = owner.create('/fixture/install');
      await launched;
      owner.restartAll();
      owner.restartAll();
    });
    expect(await page.evaluate(() => window.__releases.map(item => item.index))).toEqual([0, 1]);
    await page.evaluate(() => window.__releases[0].resolve());
    await expect.poll(async () => (await snapshot(page)).items.map(item => item.status)).toEqual(['restarted', 'running', 'running']);
    await page.evaluate(() => {
      window.__restartOwner.restartAll();
      window.__releases.forEach(item => item.resolve());
    });
    await expect.poll(async () => (await snapshot(page)).restarted).toBe(3);
    expect(await page.evaluate(() => [window.__releases.map(item => item.index), [...window.__nativeFixture.closed].sort(),
      window.__nativeFixture.count()])).toEqual([[0, 1, 2], ['pty-1', 'pty-2', 'pty-3'], 7]);
    await cleanup(page);
  });

  test('global restart unknown inventory admission waits for authenticated inspection recovery', async ({ page }) => {
    await owner(page);
    await page.evaluate(() => {
      window.__inventoryRequests = 0; window.__inspectionFailed = true;
      window.__originals[0].control.work.suspendDiscovery();
      window.__originals[0].control.work.coverageChanged(true);
      const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
      native.invoke = async (command, args) => {
        if (command === 'runner_feature' && args.id === 'pty-1' && args.request.request.operation === 'work.list') {
          window.__inventoryRequests++;
          if (window.__inspectionFailed) throw new Error('unknown native admission');
        }
        return invoke(command, args);
      };
      window.__restartOwner.restartAll();
    });
    await expect.poll(async () => (await snapshot(page)).pending === 1
      && await page.evaluate(() => window.__inventoryRequests === 1)).toBe(true);
    await page.evaluate(() => window.__restartOwner.restartAll());
    await page.waitForTimeout(6000);
    expect(await page.evaluate(() => window.__inventoryRequests)).toBe(1);
    expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual([]);
    await page.evaluate(async () => {
      window.__inspectionFailed = false;
      const work = window.__originals[0].control.work;
      work.coverageChanged(true);
      await work.refreshInventory();
    });
    await expect.poll(async () => (await snapshot(page)).restarted).toBe(1);
    expect(await page.evaluate(() => window.__inventoryRequests)).toBe(2);
    await cleanup(page);
  });

  for (const path of ['visible', 'hidden', 'speculative']) {
    test(`global restart ${path} pending replacement is revoked by shutdown`, async ({ page }) => {
      await replacement(page, path);
      await expect.poll(() => replacementObserved(page)).toBe(true);
      await cleanup(page);
      expect((await snapshot(page)).restarted).toBe(0);
      expect((await snapshot(page)).removed).toBe(1);
      expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(2);
    });
  }

  for (const path of ['visible', 'speculative']) {
    test(`global restart ${path} replacement revocation cannot report delayed success`, async ({ page }) => {
      await replacement(page, path);
      await expect.poll(() => replacementObserved(page)).toBe(true);
      await page.evaluate(path => {
        const o = window.__restartOwner;
        if (path === 'visible') o.close(window.__originals[0].view.id);
        else o.setInstallation(null);
      }, path);
      await page.evaluate(releaseReplacement);
      await expect.poll(async () => (await snapshot(page)).removed).toBe(1);
      expect((await snapshot(page)).restarted).toBe(0);
      expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(2);
      await cleanup(page);
    });
  }

  test('revoked spare restart leaves failed cleanup with the installation change and can reconcile', async ({ page }) => {
    await owner(page, 0);
    await page.evaluate(() => window.__restartOwner.setInstallation({ root: '/fixture/install', python: '/fixture/python' }));
    await expect.poll(() => page.evaluate(() => window.__restartOwner.poolSnapshot.state)).toBe('ready');
    await page.evaluate(() => {
      const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
      native.invoke = (command, args) => {
        if (command !== 'pty_close' || args.id !== 'pty-1') return invoke(command, args);
        window.__closeAttempts = (window.__closeAttempts ?? 0) + 1;
        if (window.__closeAttempts > 1) return Promise.reject(new Error('stale extra close'));
        return new Promise((_, reject) => { window.__failClose = () => reject(new Error('native cleanup unavailable')); });
      };
      window.__restoreInvoke = () => { native.invoke = invoke; };
      window.__restartOwner.restartAll();
    });
    await expect.poll(() => page.evaluate(() => window.__closeAttempts)).toBe(1);
    await page.evaluate(() => {
      window.__restartOwner.setInstallation({ root: '/fixture/other', python: '/fixture/python' });
      window.__failClose();
    });
    await expect.poll(async () => (await snapshot(page)).removed).toBe(1);
    expect(await page.evaluate(() => window.__closeAttempts)).toBe(1);
    await expect.poll(() => page.evaluate(() => window.__restartOwner.failures.length)).toBe(1);
    await page.evaluate(() => {
      const o = window.__restartOwner;
      window.__restoreInvoke();
      o.retryFailure(o.failures[0].id);
    });
    await expect.poll(() => page.evaluate(() => window.__restartOwner.failures.length)).toBe(0);
    await expect.poll(() => page.evaluate(() => window.__restartOwner.poolSnapshot.state)).toBe('ready');
    await cleanup(page);
  });
  test('global restart captures visible, returned and prepared Runners once and preserves identity and settings', async ({ page }) => {
    await owner(page, 3, {}, true);
    await expect.poll(() => page.evaluate(() => window.__originals[2].reusableIdle)).toBe(true);
    await page.evaluate(async () => {
      const o = window.__restartOwner, [a, b, hidden] = window.__originals;
      a.rename('Kept name');
      a.setDraft('safe unsent Hub draft');
      o.getSelections(a.view.id).setDefault('allocationPolicy', 'always-new');
      window.__beforeTabs = o.getSnapshot().map(s => ({ id: s.id, name: s.name, createdOrder: s.createdOrder }));
      o.close(hidden.view.id);
    });
    await expect.poll(() => page.evaluate(() => window.__restartOwner.poolSnapshot.state)).toBe('ready');
    await expect.poll(() => page.evaluate(() => window.__originals[2].reusableIdle)).toBe(true);
    await expect.poll(() => page.evaluate(() => window.__restartOwner.getSelections(window.__beforeTabs[0].id).initialized)).toBe(true);
    await page.evaluate(() => {
      const selection = window.__restartOwner.getSelections(window.__beforeTabs[0].id);
      selection.confirmRestoredProvider(selection.defaults, 'codex');
      window.__beforeDefaults = structuredClone(selection.defaults);
    });
    expect(await page.evaluate(() => [window.__restartOwner.restartAll(), window.__restartOwner.restartAll()])).toEqual([true, true]);
    await expect.poll(async () => (await snapshot(page)).restarted).toBe(4);
    const result = await page.evaluate(() => {
      const o = window.__restartOwner, f = window.__nativeFixture;
      return { tabs: o.getSnapshot().map(s => ({ id: s.id, name: s.name, createdOrder: s.createdOrder })),
        before: window.__beforeTabs.slice(0, 2), defaults: o.getSelections(window.__beforeTabs[0].id).defaults,
        beforeDefaults: window.__beforeDefaults, draft: o.get(window.__beforeTabs[0].id).view.draft,
        count: f.count(), closed: f.closed, spare: o.poolSnapshot.state,
        persisted: JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).tabs.map(t => t.id) };
    });
    expect(result.tabs).toEqual(result.before);
    expect(result.defaults).toEqual(result.beforeDefaults);
    expect(result.draft).toBe('safe unsent Hub draft');
    expect(result.persisted).toEqual(result.tabs.map(t => t.id));
    expect(result.count).toBe(8); expect(new Set(result.closed).size).toBe(4);
    expect([...result.closed].sort()).toEqual(['pty-1', 'pty-2', 'pty-3', 'pty-4']);
    await expect.poll(() => page.evaluate(() => window.__restartOwner.poolSnapshot.state)).toBe('ready');
    const reused = await page.evaluate(async () => {
      const o = window.__restartOwner, allocated = o.allocate('/fixture/install');
      await allocated.launched;
      return { native: allocated.session.control.sessionId, count: window.__nativeFixture.count(), tabs: o.getSnapshot().length };
    });
    expect(reused.count).toBe(8); expect(reused.tabs).toBe(3);
    expect(['pty-1', 'pty-2', 'pty-3', 'pty-4']).not.toContain(reused.native);
    await cleanup(page);
    expect(await page.evaluate(() => [...new Set(window.__nativeFixture.closed)].length)).toBe(8);
  });

  for (const failure of ['cleanup', 'launch', 'post-open']) {
    test(`global restart speculative owner retains ${failure} failure resources without success`, async ({ page }) => {
      await owner(page, 0);
      await page.evaluate(() => {
        window.__restartEvents = [];
        window.__restartOwner.subscribeLifecycle(event => window.__restartEvents.push(event.operation));
      });
      await page.evaluate(() => window.__restartOwner.setInstallation({ root: '/fixture/install', python: '/fixture/python' }));
      await expect.poll(() => page.evaluate(() => window.__restartOwner.poolSnapshot.state)).toBe('ready');
      await page.evaluate(failure => {
        const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
        window.__restoreInvoke = () => { native.invoke = invoke; };
        native.invoke = async (command, args) => {
          if (failure === 'cleanup' && command === 'pty_close' && args.id === 'pty-1') throw new Error('owned spare cleanup failure');
          const result = await invoke(command, args);
          if (failure === 'post-open' && command === 'pty_open' && result === 'pty-2') {
            const { control } = window.__nativeFixture.sessions.get(result);
            control.state = 'disconnected';
            control.detail = 'replacement initialization failed';
          }
          return result;
        };
        if (failure === 'launch') window.__nativeFixture.failNext();
        window.__restartOwner.restartAll();
      }, failure);
      await expect.poll(async () => (await snapshot(page)).failed).toBe(1);
      expect((await snapshot(page)).restarted).toBe(0);
      expect(await page.evaluate(() => window.__restartEvents)).toEqual(['spare-prepared', 'spare-failed']);
      expect(await page.evaluate(() => window.__restartOwner.failures.length)).toBe(failure === 'cleanup' ? 1 : 2);
      const settled = failure === 'cleanup' ? [] : failure === 'launch' ? ['pty-1'] : ['pty-1', 'pty-2'];
      expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual(settled);
      const closed = await page.evaluate(async () => {
        window.__restoreInvoke();
        await window.__restartOwner.dispose();
        return window.__nativeFixture.closed;
      });
      expect(closed).toEqual(failure === 'post-open' ? ['pty-1', 'pty-2'] : ['pty-1']);
    });
  }

  for (const mode of ['direct-run', 'task-run', 'issue-run']) {
    test(`global restart waits for authoritative whole ${mode} settlement and safe release`, async ({ page }) => {
      await owner(page, 2);
      await page.evaluate(async mode => {
        const s = window.__originals[0], f = window.__nativeFixture.sessions.get(s.control.sessionId);
        f.feature.config.current.run_mode = mode;
        await s.control.fresh(); await s.control.work.submit('one original work');
        Object.assign(f.control.observation.execution, { owned_execution_alive: true, workflow_kind: mode });
        await s.control.fresh(); window.__restartOwner.restartAll();
      }, mode);
      await expect.poll(async () => (await snapshot(page)).restarted).toBe(1);
      expect((await snapshot(page)).pending).toBe(1);
      expect(await page.evaluate(() => window.__restartOwner.restartAll())).toBe(true);
      await page.evaluate(async () => {
        const s = window.__originals[0], f = window.__nativeFixture.sessions.get(s.control.sessionId);
        // An intermediate Turn / TaskRun / IssueRun completion cannot settle the outer Work observation.
        f.control.observation.execution = { lifecycle_state: 'INTERACTIVE_READY', owned_execution_alive: false, workflow_kind: '' };
        await s.control.fresh(); await s.control.work.refreshInventory();
      });
      expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual(['pty-2']);
      expect((await snapshot(page)).pending).toBe(1);
      await page.evaluate(async () => {
        const s = window.__originals[0], f = window.__nativeFixture.sessions.get(s.control.sessionId);
        f.feature.mode = 'succeeded';
        // Work completion alone is also insufficient while Runner still retains the workflow.
        f.control.observation.execution.workflow_kind = 'retained-work';
        await s.control.work.refreshStatus(); await s.control.fresh();
      });
      expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual(['pty-2']);
      await page.evaluate(async () => {
        const s = window.__originals[0], f = window.__nativeFixture.sessions.get(s.control.sessionId);
        f.control.observation.execution.workflow_kind = '';
        await s.control.fresh();
      });
      await expect.poll(async () => (await snapshot(page)).restarted).toBe(2);
      expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual(['pty-2', 'pty-1']);
      expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.requests.filter(r => r.operation === 'work.submit').length)).toBe(1);
      expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-4').feature.requests.filter(r => r.operation === 'work.submit').length)).toBe(0);
      await cleanup(page);
    });
  }

  for (const reason of ['suspended', 'confirmation', 'unknown', 'attachment', 'config-unknown', 'work-unknown', 'incomplete', 'input-unknown', 'reference-unknown']) {
    test(`global restart keeps ${reason} pending while independent idle neighbor restarts`, async ({ page }) => {
      await owner(page, 2);
      await page.evaluate(async reason => {
        const s = window.__originals[0], f = window.__nativeFixture.sessions.get(s.control.sessionId);
        if (reason === 'suspended') f.control.observation.attention.suspension_status = 'suspended';
        if (reason === 'confirmation') f.control.observation.attention.restart_confirmation_required = true;
        if (reason === 'unknown') f.control.observation.execution.lifecycle_state = 'UNKNOWN';
        if (reason === 'attachment') s.references.select(['/fixture/unsent.png']);
        if (reason === 'config-unknown') s.control.config.applications.push({ verification: 'unknown' });
        if (reason === 'work-unknown') { f.feature.mode = 'unknown'; await s.control.work.submit('uncertain original'); }
        if (reason === 'incomplete') {
          const { terminalWork } = await import('/tests/fixtures/work.ts');
          f.feature.observations.set('terminal:1', terminalWork(1, 1, { terminal: true, state: 'incomplete', outcome: 'incomplete' }));
          s.control.work.coverageChanged(true);
          await s.control.work.refreshInventory();
        }
        if (reason === 'input-unknown') {
          f.control.observation.attention.foreground_interaction_active = true;
          await s.control.fresh(); s.setDraft('unsent answer'); window.__nativeFixture.failWrite();
          try { await s.submit(); } catch {}
        }
        if (reason === 'reference-unknown') f.control.references.results.push({ id: 100, operation: 'references.register', state: 'outcome-unknown' });
        await s.control.fresh(); window.__restartOwner.restartAll();
      }, reason);
      await expect.poll(async () => (await snapshot(page)).restarted).toBe(1);
      expect((await snapshot(page)).pending).toBe(1);
      expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual(['pty-2']);
      expect(await page.evaluate(() => window.__restartOwner.restartAll())).toBe(true);
      if (reason === 'attachment') expect(await page.evaluate(() => window.__originals[0].references.paths)).toEqual(['/fixture/unsent.png']);
      await cleanup(page);
    });
  }

  test('global restart joins exact exit settlement before launch and handles concurrent removal once', async ({ page }) => {
    await owner(page);
    await page.evaluate(() => {
      const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
      window.__closeCount = 0;
      native.invoke = async (command, args) => {
        if (command === 'pty_close' && args.id === 'pty-1') {
          window.__closeCount++;
          // A close acknowledgement is not an exit event.
          return;
        }
        return invoke(command, args);
      };
      window.__restartOwner.restartAll();
    });
    await expect.poll(() => page.evaluate(() => window.__closeCount)).toBe(1);
    expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(1);
    await page.evaluate(() => {
      const o = window.__restartOwner, s = window.__originals[0];
      o.close(s.view.id); window.__nativeFixture.exit('pty-1', 0);
    });
    await expect.poll(async () => (await snapshot(page)).removed).toBe(1);
    expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(1);
    expect(await page.evaluate(() => window.__closeCount)).toBe(1);
    await cleanup(page);
  });

  test('global restart retains failed cleanup resources and original logs without replacement', async ({ page }) => {
    await owner(page);
    await page.evaluate(async () => {
      const s = window.__originals[0];
      await new Promise(resolve => s.terminal.write('ORIGINAL_FAILURE_LOG\r\n', resolve));
      const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
      native.invoke = async (command, args) => {
        if (command === 'pty_close' && args.id === 'pty-1') throw new Error('fixture owned cleanup failed');
        return invoke(command, args);
      };
      window.__restartOwner.restartAll();
    });
    await expect.poll(async () => (await snapshot(page)).failed).toBe(1);
    expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(1);
    const retained = await page.evaluate(() => {
      const o = window.__restartOwner, s = o.get(window.__originals[0].view.id);
      return { same: s === window.__originals[0], failures: o.failures.length, detail: JSON.stringify(s.diagnostics),
        log: Array.from({ length: s.terminal.buffer.active.length }, (_, i) => s.terminal.buffer.active.getLine(i).translateToString()).join('\n') };
    });
    expect(retained.same).toBe(true); expect(retained.detail).toContain('cleanup failed');
    expect(retained.failures).toBe(0);
    expect(retained.log).toContain('ORIGINAL_FAILURE_LOG');
    await page.evaluate(() => window.__nativeFixture.exit('pty-1', 0));
    await cleanup(page);
  });

  test('global restart reports replacement launch failure and preserves original logs', async ({ page }) => {
    await owner(page);
    await page.evaluate(async () => {
      const s = window.__originals[0];
      await new Promise(resolve => s.terminal.write('RETAIN_LAUNCH_FAILURE_LOG\r\n', resolve));
      window.__nativeFixture.failNext(); window.__restartOwner.restartAll();
    });
    await expect.poll(async () => (await snapshot(page)).failed).toBe(1);
    expect((await snapshot(page)).restarted).toBe(0);
    expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual(['pty-1']);
    const retained = await page.evaluate(() => {
      const o = window.__restartOwner, s = o.getFailure(o.failures[0].id);
      return { same: s === window.__originals[0], status: o.getSnapshot()[0].status,
        log: Array.from({ length: s.terminal.buffer.active.length }, (_, i) => s.terminal.buffer.active.getLine(i).translateToString()).join('\n') };
    });
    expect(retained.same).toBe(true); expect(retained.status).toBe('failed');
    expect(retained.log).toContain('RETAIN_LAUNCH_FAILURE_LOG');
    await cleanup(page);
  });

  test('global restart unconfirmed exit keeps original log resources and never launches a replacement', async ({ page }) => {
    await owner(page); await page.clock.install();
    await page.evaluate(() => {
      const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
      native.invoke = async (command, args) => command === 'pty_close' && args.id === 'pty-1' ? undefined : invoke(command, args);
      window.__restartOwner.restartAll();
    });
    await expect.poll(() => page.evaluate(() => window.__originals[0].view.closing)).toBe(true);
    await page.clock.runFor(11000);
    await expect.poll(async () => (await snapshot(page)).failed).toBe(1);
    expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(1);
    expect(await page.evaluate(() => window.__restartOwner.get(window.__originals[0].view.id) === window.__originals[0])).toBe(true);
    await page.evaluate(() => window.__nativeFixture.exit('pty-1', 0)); await cleanup(page);
  });

  test('global restart restores actual bound and unbound Targets ahead of stale tab preferences', async ({ page }) => {
    await owner(page, 2, { quick: true, startupConfig: {
      'pty-3': { current: { target: '' } }, 'pty-4': { current: { target: '' } },
    } });
    const tabs = await page.evaluate(async () => {
      const owner = window.__restartOwner, fixture = window.__nativeFixture;
      return Promise.all(window.__originals.map(async (session, index) => {
        const id = session.view.id, selections = owner.getSelections(id);
        fixture.sessions.get(session.control.sessionId).feature.config.current.target = index === 0 ? 'project:Exact' : '';
        await session.control.fresh();
        selections.reconcileObserved(undefined, { binding_state: 'bound', owner: 'Workspace', project: '' });
        session.setDraft('keep ' + id);
        return { id, target: session.tab.lastVerified.target, staleOwner: selections.defaults.target?.owner };
      }));
    });
    await page.evaluate(() => window.__restartOwner.restartAll());
    await expect.poll(async () => (await snapshot(page)).restarted).toBe(2);
    await expect.poll(() => page.evaluate(tabs => tabs.map(({ id }) => {
      const session = window.__restartOwner.get(id);
      return { id: session.view.id, draft: session.view.draft, target: session.control.snapshot.observation?.target };
    }), tabs)).toEqual(tabs.map(({ id, target }) => ({ id, target, draft: 'keep ' + id })));
    expect(tabs.map(tab => tab.target.binding_state)).toEqual(['bound', 'unset']);
    expect(tabs.map(tab => tab.staleOwner)).toEqual(['Workspace', 'Workspace']);
    await cleanup(page);
  });

  test('global restart success preserves the selected tab and requested settings without replay', async ({ page }) => {
    await transport(page, undefined, { auto: true, work: true }); await configure(page); await create(page);
    const id = await page.locator('.runner-row').getAttribute('data-runner-id');
    const before = await quickField(page, 'Run Mode').textContent();
    await page.getByRole('textbox', { name: 'Runner instructions', exact: true }).fill('keep unsent');
    await page.locator('.single-entry').click();
    await page.getByRole('button', { name: 'Restart all Runners', exact: true }).click();
    await page.locator(`[data-runner-id="${id}"] .nav-row`).click();
    await expect.poll(() => page.evaluate(() => window.__nativeFixture.closed.includes('pty-1'))).toBe(true);
    await expect(page.locator('.runner-row')).toHaveCount(1);
    await expect(page.locator(`[data-runner-id="${id}"] .nav-row`)).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('textbox', { name: 'Runner instructions', exact: true })).toHaveValue('keep unsent');
    await expect(quickField(page, 'Run Mode')).toHaveText(before);
    await page.locator('.single-entry').click();
    await expect(page.getByRole('button', { name: 'Restart all Runners', exact: true })).toBeEnabled();
    await expect(page.locator('.toolbar-restart')).toHaveAttribute('aria-busy', 'false');
    await expect(page.locator('.restart-progress')).toHaveCount(0);
    expect(await page.evaluate(() => [...window.__nativeFixture.sessions.values()].flatMap(s => s.feature?.requests ?? []).filter(r => r.operation === 'work.submit').length)).toBe(0);
  });

  test('global restart retains presentation provenance without treating it as recovery identity', async ({ page }) => {
    await owner(page);
    await page.evaluate(async () => {
      const { RunnerSessions } = await import('/src/hub/RunnerSessions.ts');
      await window.__restartOwner.dispose();
      const o = window.__restartOwner = new RunnerSessions();
      o.setInstallation({ root: '/fixture/install', python: '/fixture/python' });
      const id = o.getSnapshot()[0].id, s = o.get(id);
      await s.control.fresh();
      window.__restoredTab = { id, context: structuredClone(s.tab.recoveryHint) };
    });
    expect(await page.evaluate(() => window.__restoredTab.context)).toMatchObject({ runMode: expect.any(String) });
    await expect.poll(() => page.evaluate(() => window.__restartOwner.get(window.__restoredTab.id).restartReady)).toBe(true);
    await page.evaluate(() => window.__restartOwner.restartAll());
    await expect.poll(async () => (await snapshot(page)).restarted).toBe(2);
    expect(await page.evaluate(() => {
      const s = window.__restartOwner.get(window.__restoredTab.id);
      return { recovery: s.tab.recovery, context: s.tab.recoveryHint };
    })).toEqual(await page.evaluate(() => ({ recovery: undefined, context: window.__restoredTab.context })));
    await cleanup(page);
  });

  test('global restart toolbar retains failed results until dismissed without rewriting the batch', async ({ page }) => {
    await transport(page, undefined, { auto: true, work: true });
    await configure(page); await create(page);
    await page.evaluate(async () => {
      const { RunnerSessions } = await import('/src/hub/RunnerSessions.ts');
      const restartAll = RunnerSessions.prototype.restartAll;
      let visibleId;
      RunnerSessions.prototype.restartAll = function () {
        window.__restartOwner = this;
        visibleId = this.get(this.getSnapshot()[0].id).control.sessionId;
        return restartAll.call(this);
      };
      const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
      native.invoke = async (command, args) => {
        if (command === 'pty_close' && args.id === visibleId) throw new Error('fixture cleanup failed');
        return invoke(command, args);
      };
    });
    const action = page.locator('.toolbar-restart'), trigger = page.locator('.restart-progress-trigger');
    const panel = page.locator('.restart-progress-panel');
    await action.click();
    await expect(action).toHaveAttribute('aria-busy', 'false');
    const before = await snapshot(page);
    expect(before).toMatchObject({ failed: 1, pending: 0, running: 0 });
    await expect(trigger).toHaveText(`Restart ${before.total}/${before.total} · 1 failed`);
    await trigger.focus();
    await expect(panel.locator('[data-status=failed]')).toContainText('Restart stopped because the previous Runner did not confirm cleanup');
    await expect(panel).toContainText(`Restarted ${before.restarted} · restarting 0 · pending 0 · failed 1 · removed ${before.removed}`);
    await panel.getByRole('button', { name: 'Dismiss restart results' }).click();
    await expect(trigger).toHaveCount(0);
    await expect(action).toBeFocused();
    expect(await snapshot(page)).toEqual(before);
    await action.click();
    await expect(trigger).toBeVisible();
  });

  for (const language of ['en', 'ko']) for (const theme of ['Light', 'Black']) {
    test(`global restart toolbar preserves drafts ${language} ${theme}`, async ({ page }, info) => {
      await transport(page, undefined, { auto: true, work: true }); await configure(page); await create(page);
      const id = await page.locator('.runner-row').getAttribute('data-runner-id');
      await page.getByRole('textbox', { name: 'Runner instructions', exact: true }).fill('retained per-tab draft');
      await drop(page, ['/fixture/image.png']);
      await expect(page.locator('.attachment-open > span')).toHaveText('image.png');
      await chooseAppPreference(page, 'view', 'theme', theme.toLowerCase());
      await chooseAppPreference(page, 'settings', 'language', language);
      await page.keyboard.press('Escape');
      const label = language === 'ko' ? '전체 러너 재시작' : 'Restart all Runners';
      await expect(page.locator('.task-panel').getByRole('button', { name: label, exact: true })).toHaveCount(0);
      await page.locator('.single-entry').click();
      // Use the production composer selector so localization of its accessible name remains independently checked.
      await page.locator('.workspace textarea').fill('retained Single Entry draft');
      const action = page.locator('.toolbar').getByRole('button', { name: label, exact: true });
      await expect(page.getByRole('button', { name: label, exact: true })).toHaveCount(1);
      await expect(action).toHaveAttribute('title', label);
      const trigger = page.locator('.toolbar .restart-progress-trigger');
      const panel = page.locator('.toolbar .restart-progress-panel');
      const layout = () => page.locator('.toolbar, .sidebar, .workspace').evaluateAll(
        nodes => nodes.map(node => node.getBoundingClientRect().toJSON()));
      const beforeRestart = await layout();
      await action.click(); await expect(action).toBeEnabled();
      await expect(action).toHaveAttribute('aria-busy', 'true');
      await expect(trigger).toContainText(language === 'ko' ? '재시작 ' : 'Restart ');
      await expect(page.locator('.sidebar .restart-status, .sidebar .restart-progress')).toHaveCount(0);
      await trigger.hover();
      await expect(panel).toBeVisible();
      await expect(panel).toContainText(language === 'ko' ? '대기 1' : 'pending 1');
      await expect(panel.locator('[data-status=pending]')).toContainText(language === 'ko' ? '대기' : 'Pending');
      await panel.hover();
      await expect(panel).toBeInViewport({ ratio: 1 });
      expect((await panel.boundingBox()).y).toBeGreaterThanOrEqual((await action.boundingBox()).y + (await action.boundingBox()).height);
      expect(await layout()).toEqual(beforeRestart);
      await page.locator('.workspace textarea').hover();
      await expect(panel).toBeHidden();
      await action.click();
      await page.keyboard.press('Tab');
      await expect(trigger).toBeFocused();
      await expect(panel).toContainText(language === 'ko' ? '대기 1' : 'pending 1');
      await expect(panel).toBeVisible();
      await page.keyboard.press('Shift+Tab');
      await expect(panel).toBeHidden();
      await expect(page.locator('.workspace textarea')).toHaveValue('retained Single Entry draft');
      await info.attach('restart-pending', { body: await page.screenshot(), contentType: 'image/png' });
      await page.locator(`[data-runner-id="${id}"] .nav-row`).click();
      await expect(page.locator('.composer-area textarea')).toHaveValue('retained per-tab draft');
      await expect(page.locator('.attachment-open > span')).toHaveText('image.png');
      await expect(page.getByRole('button', { name: label, exact: true })).toBeEnabled();
      await page.reload();
      await page.locator('.single-entry').click();
      await expect(page.getByRole('button', { name: label, exact: true })).toBeEnabled();
      // Explicit restart intent is never persisted or restored.
      expect(await page.evaluate(() => JSON.stringify(JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1'))).includes('restart'))).toBe(false);
    });
  }
}
