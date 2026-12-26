import { activeFixtureSession, tabAction } from './runner-tab-actions.mjs';
import { chooseQuick } from './quick-settings-actions.mjs';
import { appItem, chooseAppPreference, openAppMenu } from './application-menu.mjs';
import { test, expect, useRunnerTestSettings, transport, configure, create } from './runner-test-setup.mjs';
import { foreground, records } from './runner-terminal-fixture.mjs';
import { drop } from './composer-drop.mjs';

useRunnerTestSettings();

const row = (page, name) => page.locator('.runner-row').filter({ has: page.getByText(name, { exact: true }) });

const home = page => page.getByRole('button', { name: 'Single Entry', exact: true }).click();

async function disableConfirmation(page) {
  await openAppMenu(page, 'settings');
  await expect(appItem(page, 'removal')).toBeChecked();
  await appItem(page, 'removal').click();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.preferences.v1'))
    .confirmRunnerRemoval)).toBe(false);
  await page.keyboard.press('Escape');
}

const closeEvidence = page => page.evaluate(() => {
  const fixture = window.__nativeFixture, session = fixture.sessions.get('pty-1');
  return { closed: fixture.closed, work: session.feature.work, reads: fixture.observationReads.length,
    snapshots: fixture.snapshotReads.length,
    requests: session.feature.requests, tabs: JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).tabs };
});

const middle = async locator => {
  await locator.locator('.nav-row').click({ button: 'middle' });
  await locator.page().getByRole('dialog').locator('.tab-close-confirm').click();
};

async function ready(page, options = {}) {
  await transport(page, undefined, { auto: true, work: true, ...options });
  await configure(page);
}

async function assign(page) {
  await page.getByRole('textbox', { name: 'Single Entry instructions', exact: true }).fill('observe exactly this work');
  await page.getByRole('textbox', { name: 'Single Entry instructions', exact: true }).press('Enter');
  await expect.poll(() => page.evaluate(() => [...window.__nativeFixture.sessions.values()].map(s => s.feature.work).filter(Boolean)), { timeout: 35000 }).toEqual(expect.arrayContaining([expect.objectContaining({ started_event_id: expect.any(Number), work_id: expect.any(Object) })]));
  await page.evaluate(async () => {
    const fixture = window.__nativeFixture;
    fixture.sessions.get('pty-1').control.activity = 'running';
    await fixture.publish('pty-1');
  });
}

const requestExit = page => page.evaluate(() => {
  window.__nativeFixture.nativeEvent('hub-exit-requested');
  window.__nativeFixture.nativeEvent('hub-exit-requested');
});

const tray = page => page.evaluate(() => window.__nativeFixture.tray);

const closeButton = page => page.evaluate(() => window.__nativeFixture.closeButton());

const activeFixturePty = activeFixtureSession;

for (const hasTab of [false, true]) {
  test(`default X exits immediately with ${hasTab ? 'settled' : 'no'} Runner tabs`, async ({ page }) => {
    await ready(page, { tray: true });
    if (hasTab) {
      await create(page);
      await expect(row(page, 'Runner 1').locator('.status-dot.idle')).toBeVisible();
    }
    await expect.poll(async () => (await tray(page)).configuration).toEqual({ language: 'en', closeBehavior: 'exit' });
    await closeButton(page);
    await expect.poll(async () => (await tray(page)).commands)
      .toEqual(['external_work_settle', 'destroy']);
    await expect(page.locator('dialog[open]')).toHaveCount(0);
  });
}

test('exit waits for video exports only after approval and tray hiding remains independent', async ({ page }) => {
  await ready(page, { tray: true });
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__;
    const invoke = bridge.invoke;
    bridge.invoke = (command, args) => {
      if (command !== 'video_export_exit') return invoke(command, args);
      if (!args.wait) return Promise.resolve(false);
      return new Promise(resolve => { window.finishExports = () => resolve(true); });
    };
  });
  await closeButton(page);
  await page.getByText('Cancel exit', { exact: true }).click();
  expect((await tray(page)).commands).not.toContain('external_work_settle');
  await page.evaluate(() => window.__nativeFixture.openTrayWindow());
  await openAppMenu(page, 'settings');
  await appItem(page, 'close-behavior').click();
  await page.getByRole('menuitemradio', { name: 'Send to Tray' }).click();
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await tray(page)).configuration.closeBehavior).toBe('tray');
  await closeButton(page);
  expect((await tray(page)).visible).toBe(false);
  await requestExit(page);
  await page.getByText('Exit after exports finish').click();
  await page.waitForFunction(() => !!window.finishExports);
  expect((await tray(page)).commands).not.toContain('external_work_settle');
  await page.evaluate(() => window.finishExports());
  await expect.poll(async () => (await tray(page)).commands.slice(-2)).toEqual(['external_work_settle', 'destroy']);
});

test('visible X prompts for active work and tray mode retains the same draft and session', async ({ page }) => {
  await ready(page, { tray: true }); await assign(page); await create(page);
  await row(page, 'Runner 1').locator('.nav-row').click();
  const draft = page.locator('.runner-composer textarea');
  await draft.fill('keep the active Runner draft');
  await page.evaluate(() => window.__nativeFixture.openTrayWindow());
  const before = await closeEvidence(page);
  await closeButton(page);
  const dialog = page.getByRole('dialog', { name: 'Exit Agent Runner Hub?' });
  await expect(dialog.locator('dd')).toHaveText('Active or unresolved work');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect((await tray(page)).visible).toBe(true);
  await expect(draft).toHaveValue('keep the active Runner draft');

  await openAppMenu(page, 'settings');
  await expect(appItem(page, 'close-behavior')).toContainText('Close Button Behavior');
  await appItem(page, 'close-behavior').click();
  await expect(page.getByRole('menuitemradio', { name: 'Exit Hub' })).toBeChecked();
  await page.getByRole('menuitemradio', { name: 'Send to Tray' }).click();
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await tray(page)).configuration).toEqual({ language: 'en', closeBehavior: 'tray' });
  await closeButton(page);
  expect((await tray(page)).visible).toBe(false);
  await expect(dialog).toHaveCount(0);
  await page.evaluate(() => window.__nativeFixture.openTrayWindow());
  await expect(draft).toHaveValue('keep the active Runner draft');
  expect(await closeEvidence(page)).toEqual(before);
  await requestExit(page);
  await dialog.getByRole('button', { name: 'Exit Hub', exact: true }).click();
  await expect.poll(async () => (await tray(page)).commands.at(-1)).toBe('destroy');
});

test('tray exit lists active and unknown Runners, cancels to hidden, and confirms once', async ({ page }) => {
  await ready(page, { tray: true }); await assign(page); await create(page);
  await disableConfirmation(page);
  await page.evaluate(async id => {
    const fixture = window.__nativeFixture, session = fixture.sessions.get(id);
    session.control.activity = 'unknown';
    await fixture.publish(id);
  }, await activeFixturePty(page));
  const draft = page.locator('.runner-composer textarea');
  await draft.fill('keep this unsent');
  const before = await closeEvidence(page);
  await requestExit(page);
  const dialog = page.getByRole('dialog', { name: 'Exit Agent Runner Hub?' });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('dt')).toHaveText(['Runner 1', 'Runner 2']);
  await expect(dialog.locator('dd')).toHaveText(['Active or unresolved work', 'Work status unknown']);
  await expect(dialog).toHaveAccessibleDescription(/interrupt unfinished Runner work and discard unsaved input/);
  await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(draft).toHaveValue('keep this unsent');
  expect(await closeEvidence(page)).toEqual(before);
  expect(await tray(page)).toMatchObject({ visible: false,
    commands: ['is_visible', 'is_minimized', 'show', 'set_focus', 'is_visible', 'hide'] });
  await requestExit(page);
  await dialog.getByRole('button', { name: 'Exit Hub', exact: true }).click();
  await expect.poll(async () => (await tray(page)).commands).toEqual([
    'is_visible', 'is_minimized', 'show', 'set_focus', 'is_visible', 'hide',
    'is_visible', 'is_minimized', 'show', 'set_focus', 'is_visible',
    'external_work_settle', 'destroy',
  ]);
});

test('tray exit fails closed and reports a confirmation presentation error', async ({ page }) => {
  await ready(page, { tray: true }); await create(page);
  await page.evaluate(async id => {
    const fixture = window.__nativeFixture;
    fixture.sessions.get(id).control.unverified = true;
    await fixture.publish(id);
    fixture.tray.failure = 'set_focus';
  }, await activeFixturePty(page));
  await requestExit(page);
  await expect(page.getByRole('alert').filter({ hasText: 'Could not present or close the Hub exit confirmation' })).toBeVisible();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  expect(await tray(page)).toMatchObject({ visible: true,
    commands: ['is_visible', 'is_minimized', 'show', 'set_focus', 'show'] });
  await expect(row(page, 'Runner 1')).toBeVisible();
});

test('tray exit requires confirmation for unknown work alone in Korean', async ({ page }) => {
  await ready(page, { tray: true }); await create(page);
  await disableConfirmation(page);
  await chooseAppPreference(page, 'settings', 'language', 'ko');
  await expect(appItem(page, 'close-behavior')).toContainText('닫기 버튼 동작');
  await appItem(page, 'close-behavior').click();
  await expect(page.getByRole('menuitemradio', { name: '허브 종료' })).toBeChecked();
  await expect(page.getByRole('menuitemradio', { name: '트레이로 보내기' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.evaluate(async id => {
    const fixture = window.__nativeFixture;
    fixture.tray.visible = true;
    fixture.sessions.get(id).control.activity = 'unknown';
    await fixture.publish(id);
  }, await activeFixturePty(page));
  await expect.poll(async () => (await tray(page)).configuration).toEqual({ language: 'ko', closeBehavior: 'exit' });
  await closeButton(page);
  const dialog = page.getByRole('dialog', { name: 'Agent Runner Hub를 종료할까요?' });
  await expect(dialog.locator('dt')).toHaveText('Runner 1');
  await expect(dialog.locator('dd')).toHaveText('작업 상태를 확인할 수 없음');
  await expect(dialog.getByRole('button', { name: '허브 종료', exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: '취소', exact: true })).toBeFocused();
  await dialog.getByRole('button', { name: '취소', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(await tray(page)).toMatchObject({ visible: true,
    commands: ['is_visible', 'is_minimized', 'set_focus', 'is_visible'] });
});

for (const language of ['en', 'ko']) for (const [outcome, state, label] of [
  ['succeeded', 'idle', ['Verified idle', '검증된 유휴 상태']], ['failed', 'idle', ['Verified idle', '검증된 유휴 상태']],
  ['interrupted', 'idle', ['Verified idle', '검증된 유휴 상태']],
]) {
  test(`runner tabs background ${outcome} unread and continued discovery without replay ${language}`, async ({ page }, info) => {
    await ready(page); await assign(page); await create(page);
    await chooseAppPreference(page, 'settings', 'language', language);
    await page.keyboard.press('Escape');
    await page.evaluate(async outcome => {
      const fixture = window.__nativeFixture, s = fixture.sessions.get('pty-1');
      s.control.activity = 'idle';
      if (outcome === 'succeeded') s.feature.work.result = { published_revision: 'background-tab-revision' };
      s.feature.mode = outcome;
      await fixture.publish('pty-1');
    }, outcome);
    const own = row(page, 'Runner 1'), neighbor = row(page, 'Runner 2');
    const positions = () => page.locator('.runner-row').evaluateAll(rows => rows.map(row => {
      const marker = row.querySelector('.status-dot').getBoundingClientRect();
      return [marker.x + marker.width / 2, row.querySelector('.runner-name').getBoundingClientRect().x];
    }));
    const beforeUnread = await positions();
    await expect(own.locator(`.status-dot.${state}`)).toHaveAttribute('aria-label', label[language === 'en' ? 0 : 1]);
    await expect(own.locator('.unread-completion')).toBeVisible();
    expect(await positions()).toEqual(beforeUnread);
    await expect(neighbor.locator('.unread-completion')).toHaveCount(0);
    await expect(neighbor.locator('.nav-row')).toHaveAttribute('aria-current', 'page');
    const before = await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.requests.filter(r => r.operation === 'work.submit').length);
    await page.waitForTimeout(1700);
    expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.requests.filter(r => r.operation === 'work.submit').length)).toBe(before);
    await info.attach(`tab-${outcome}-${language}`, { body: await page.screenshot({ path: info.outputPath('tab-status.png') }), contentType: 'image/png' });
    await chooseAppPreference(page, 'settings', 'language', language === 'en' ? 'ko' : 'en');
    await page.keyboard.press('Escape');
    await expect(own.locator('.unread-completion')).toBeVisible();
    await neighbor.locator('.nav-row').dblclick();
    await page.locator('.rename-row input').fill('Neighbor');
    await page.locator('.rename-row input').press('Enter');
    await expect(own.locator('.unread-completion')).toBeVisible();
    await own.locator('.nav-row').click();
    await expect(own.locator('.unread-completion')).toHaveCount(0);
    await row(page, 'Neighbor').locator('.nav-row').click();
    await expect(own.locator('.status-dot')).toHaveClass(new RegExp(state));
    await expect(own.locator('.unread-completion')).toHaveCount(0);
    const evidence = await page.evaluate(() => {
      const f = window.__nativeFixture.sessions.get('pty-1').feature;
      return { original: f.work.submission_request_id, requests: f.requests,
        saved: localStorage.getItem('agent-runner-hub.workspace.v1') };
    });
    expect(evidence.requests.filter(r => r.operation === 'work.submit')).toHaveLength(1);
    expect(evidence.requests.filter(r => r.operation === 'work.status').every(r => r.submission_request_id === evidence.original)).toBe(true);
    expect(evidence.saved).not.toMatch(/submission_request|work_id|execution_id|unread|observe exactly/);
    await page.reload();
    await expect(page.locator('.unread-completion')).toHaveCount(0);
    await expect(page.locator('.status-dot.completed')).toHaveCount(0);
  });
}

for (const observation of ['fresh', 'unavailable', 'disconnected']) {
  test(`runner tabs completed TaskRun displays observed activity: ${observation}`, async ({ page }) => {
    await ready(page); await assign(page);
    const marker = row(page, 'Runner 1').locator('.status-dot');
    await expect(marker).toHaveClass('status-dot running');
    await expect(marker).toHaveCSS('color', 'rgb(59, 130, 246)');
    await page.evaluate(async observation => {
      const s = window.__nativeFixture.sessions.get('pty-1');
      s.feature.mode = 'succeeded';
      s.control.activity = observation === 'unavailable' ? 'unknown' : 'idle';
      if (observation === 'unavailable') s.control.observation = null;
      if (observation === 'disconnected') {
        s.control.state = 'disconnected';
        s.incomplete = true;
      }
      await window.__nativeFixture.publish('pty-1');
    }, observation);
    const [state, label, color] = {
      fresh: ['idle', 'Verified idle', 'rgb(34, 197, 94)'],
      unavailable: ['unknown', 'Status unknown', 'rgb(156, 163, 175)'],
      disconnected: ['unknown', 'Status unknown', 'rgb(156, 163, 175)'],
    }[observation];
    await expect(marker).toHaveClass(`status-dot ${state}`);
    await expect(marker).toHaveAttribute('aria-label', label);
    await expect(marker).toHaveCSS('color', color);
    if (observation !== 'fresh') {
      const draft = page.locator('.runner-composer textarea');
      await draft.fill('must remain unsent'); await draft.press('Enter');
      await expect(draft).toHaveValue('must remain unsent');
    }
    expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.requests
      .filter(r => r.operation === 'work.submit').length)).toBe(1);
  });
}

test('inactive tab rejects obsolete control snapshots after successor hello', async ({ page }) => {
  await ready(page); await assign(page); await home(page);
  const marker = row(page, 'Runner 1').locator('.status-dot');
  await page.evaluate(async () => {
    const fixture = window.__nativeFixture, id = 'pty-1';
    const { control, channel } = fixture.sessions.get(id);
    const old = structuredClone(control);
    control.presentationGeneration++;
    control.runnerSessionId = 'successor';
    control.activity = 'running';
    await fixture.publish(id);
    for (const snapshot of [{ ...old, state: 'disconnected' },
      { ...control, observationSerial: 0 }, { ...control, runnerSessionId: old.runnerSessionId, observationSerial: 999 }]) {
      snapshot.activity = 'suspended';
      channel.onmessage({ type: 'control', id, update: { kind: 'snapshot', snapshot } });
    }
  });
  await expect(marker).toHaveClass('status-dot running');
  await row(page, 'Runner 1').click();
  await expect(marker).toHaveClass('status-dot running');
});

test('runner tabs require current evidence for Running and recover after observe failure', async ({ page }) => {
  await ready(page); await assign(page);
  const marker = row(page, 'Runner 1').locator('.status-dot');
  const update = (current, alive, failure) => page.evaluate(async ([current, alive, failure]) => {
    const fixture = window.__nativeFixture, session = fixture.sessions.get('pty-1');
    session.control.observation.execution.owned_execution_alive = alive;
    session.control.activity = alive ? 'running' : 'idle';
    session.control.unverified = !current;
    session.control.observationFailure = failure
      ? { requestId: 901, status: 'failure', phase: 'completed', code: 'DISPATCH_FAILED' } : null;
    await fixture.publish('pty-1');
  }, [current, alive, failure]);
  await update(true, true, false);
  for (const current of [false, true, false, true]) {
    await update(current, true, false);
    await expect(marker).toHaveClass(current ? 'status-dot running' : 'status-dot unknown');
  }
  await update(false, true, true);
  await expect(marker).toHaveClass('status-dot unknown');
  await expect(page.locator('.runner-output-diagnostic')).toContainText('DISPATCH_FAILED');
  const draft = page.locator('.runner-composer textarea');
  await draft.fill('/status'); await draft.press('Enter');
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.commands.at(-1)?.command)).toBe('/status');
  await page.evaluate(() => { window.__nativeFixture.sessions.get('pty-1').feature.mode = 'succeeded'; });
  await update(true, false, false);
  await expect(marker).toHaveClass('status-dot idle');
  await page.evaluate(() => window.__nativeFixture.exit('pty-1', 1));
  await expect(marker).toHaveClass('status-dot failed');
});

for (const [outcome, state] of [['suspended', 'suspended'], ['suspended', 'mixed'],
  ['incomplete', 'attention'], ['unknown', 'unknown']]) {
  test(`runner tabs retains nonterminal ${outcome} with ${state} activity without completion`, async ({ page }) => {
    await ready(page, { tray: true }); await assign(page); await home(page);
    await disableConfirmation(page);
    await page.evaluate(async ({ outcome, state }) => {
      const fixture = window.__nativeFixture, s = fixture.sessions.get('pty-1');
      s.control.activity = state;
      if (state === 'mixed') {
        s.control.observation.issue_run_activity_groups = { active: 1, suspended: 1 };
      }
      s.feature.mode = outcome;
      await fixture.publish('pty-1');
    }, { outcome, state });
    const own = row(page, 'Runner 1');
    await expect(own.locator('.status-dot')).toHaveClass(new RegExp(state));
    await expect(own.locator('.unread-completion')).toHaveCount(0);
    const evidence = await closeEvidence(page);
    await requestExit(page);
    const exitDialog = page.getByRole('dialog', { name: 'Exit Agent Runner Hub?' });
    await expect(exitDialog.locator('dd')).toHaveText(outcome === 'unknown' ? 'Work status unknown' : 'Active or unresolved work');
    await page.keyboard.press('Escape');
    await expect(exitDialog).toHaveCount(0);
    for (const method of ['menu', 'middle']) {
      const invoker = own.locator('.nav-row');
      if (method === 'menu') await tabAction(own, 'close');
      else await invoker.click({ button: 'middle' });
      await expect(page.locator('#tab-close-consequence')).toContainText(outcome === 'unknown'
        ? 'The current work state cannot be confirmed.' : 'stops its Runner, interrupts unresolved work');
      await page.keyboard.press('Escape');
      await expect(invoker).toBeFocused();
      await expect(own).toBeVisible();
    }
    expect(await closeEvidence(page)).toEqual(evidence);
  });
}

for (const language of ['en', 'ko']) {
  for (const risk of ['settled', 'unknown']) {
    test(`runner tabs ${risk} sidebar removal confirms ${language}`, async ({ page }) => {
      await ready(page); await create(page);
      const own = row(page, 'Runner 1');
      await expect(own.locator('.status-dot.idle')).toBeVisible();
      if (risk === 'unknown') {
        await disableConfirmation(page);
        await page.evaluate(async id => {
          const fixture = window.__nativeFixture;
          fixture.sessions.get(id).control.unverified = true;
          await fixture.publish(id);
        }, await activeFixtureSession(page));
      }
      await chooseAppPreference(page, 'settings', 'language', language);
      await page.keyboard.press('Escape');
      await tabAction(own, 'close');
      const dialog = page.getByRole('dialog');
      const [label, consequence] = risk === 'settled'
        ? language === 'en' ? ['Close tab', 'unsaved input'] : ['탭 닫기', '저장하지 않은 입력이 삭제됩니다.']
        : language === 'en' ? ['Close anyway', 'The current work state cannot be confirmed.']
          : ['그래도 탭 닫기', '현재 작업 상태를 확인할 수 없습니다.'];
      await expect(dialog.locator('#tab-close-consequence')).toContainText(consequence);
      await expect(dialog.locator('.tab-close-confirm')).toHaveAccessibleName(label);
      await expect(dialog.getByRole('button', { name: language === 'en' ? 'Keep tab open' : '탭 유지' })).toBeFocused();
    });
  }
  test(`runner tabs active sidebar removal confirms ${language}`, async ({ page }, info) => {
    await ready(page); await assign(page); await create(page);
    const own = row(page, 'Runner 1');
    const neighbor = row(page, 'Runner 2');
    await expect(own.locator('.status-dot.running')).toBeVisible();
    await disableConfirmation(page);
    await tabAction(own, 'close');
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(own.locator('.nav-row')).toBeFocused();
    await expect(neighbor.locator('.nav-row')).toHaveAttribute('aria-current', 'page');
    expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual([]);
    await chooseAppPreference(page, 'settings', 'language', language);
    await page.keyboard.press('Escape');
    const invoker = own.locator('.nav-row');
    await invoker.click({ button: 'middle' });
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('heading')).toHaveText(language === 'en' ? 'Close Runner tab' : '러너 탭 닫기');
    await expect(dialog.locator('dt')).toHaveText(language === 'en' ? 'Target tab' : '대상 탭');
    await expect(dialog.locator('dd')).toHaveText('Runner 1');
    await expect(dialog.locator('#tab-close-consequence')).toContainText(language === 'en'
      ? 'stops its Runner, interrupts unresolved work' : '해당 러너가 종료되고 완료되지 않은 작업이 중단');
    await expect(dialog.locator('p + .tab-close-actions').locator('xpath=preceding-sibling::*[1]'))
      .toHaveText(language === 'en' ? 'Other Runner tabs stay open.' : '다른 러너 탭은 유지됩니다.');
    await expect(dialog.getByRole('button', { name: language === 'en' ? 'Keep tab open' : '탭 유지' })).toBeFocused();
    await expect(dialog).toHaveCSS('width', '460px');
    await expect(dialog).toHaveCSS('padding', '24px');
    await expect(dialog).toHaveCSS('border-radius', '12px');
    const bounds = await dialog.boundingBox();
    expect(bounds.height).toBeGreaterThanOrEqual(260);
    expect(bounds.height).toBeLessThanOrEqual(280);
    await expect(dialog.locator('.tab-close-actions')).toHaveCSS('justify-content', 'flex-end');
    await expect(dialog.locator('.tab-close-confirm')).toHaveCSS('height', '38px');
    const evidence = await closeEvidence(page);
    await info.attach(`close-confirm-${language}`, { body: await page.screenshot({ path: info.outputPath('close-confirm.png') }), contentType: 'image/png' });
    const viewport = page.viewportSize();
    await page.setViewportSize({ ...viewport, width: 360 });
    await expect(dialog).toHaveCSS('width', '336px');
    await page.setViewportSize(viewport);
    await dialog.getByRole('button', { name: language === 'en' ? 'Keep tab open' : '탭 유지' }).click();
    await expect(invoker).toBeFocused();
    await expect(own).toBeVisible();
    expect(await closeEvidence(page)).toEqual(evidence);
    await tabAction(own, 'close');
    await dialog.getByRole('button', { name: language === 'en' ? 'Stop work and close tab' : '작업 중단하고 탭 닫기', exact: true }).click();
    await expect(own).toHaveCount(0);
    await expect(neighbor.locator('.nav-row')).toHaveAttribute('aria-current', 'page');
    await expect.poll(() => page.evaluate(() => window.__nativeFixture.closed)).toEqual(['pty-1']);
    expect((await closeEvidence(page)).tabs).toEqual(evidence.tabs.filter(tab => tab.name === 'Runner 2'));
    const before = await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.requests.length);
    await page.waitForTimeout(1700);
    expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.requests.length)).toBe(before);
  });
}

for (const state of ['stale', 'unavailable', 'disconnected', 'contradictory', 'unresolved Work',
  'uncertain delivery', 'lost work-command admission']) {
  test(`runner tabs forces confirmation for ${state} despite an idle marker or no current Work`, async ({ page }) => {
    await ready(page);
    if (state === 'unresolved Work') await assign(page);
    else await create(page);
    await disableConfirmation(page);
    if (state === 'lost work-command admission') {
      await page.evaluate(() => window.__nativeFixture.failWrite());
      const composer = page.getByRole('textbox', { name: 'Runner instructions', exact: true });
      await composer.fill('/run');
      await composer.press('Enter');
      await expect(page.getByText(/Fixture command admission receipt lost/).first()).toBeVisible();
    }
    await page.evaluate(async ({ state, id }) => {
      const fixture = window.__nativeFixture, s = fixture.sessions.get(id);
      if (state === 'stale') s.control.unverified = true;
      if (state === 'unavailable') s.control.observation = null;
      if (state === 'disconnected') s.control.state = 'disconnected';
      if (state === 'contradictory') s.control.observation.execution.owned_execution_alive = true;
      if (state === 'unresolved Work') s.control.activity = 'idle';
      if (state === 'uncertain delivery') s.control.results.push({ id: 950, command: '/run', state: 'outcome-unknown' });
      if (state === 'lost work-command admission') s.control.results = [];
      await fixture.publish(id);
    }, { state, id: await activeFixtureSession(page) });
    const before = await closeEvidence(page);
    const own = row(page, 'Runner 1');
    const invoker = own.locator('.nav-row');
    await tabAction(own, 'close');
    await expect(page.locator('#tab-close-consequence')).toContainText('may interrupt work');
    await page.keyboard.press('Escape');
    await expect(invoker).toBeFocused();
    expect(await closeEvidence(page)).toEqual(before);
  });
}

for (const delivery of ['pending', 'uncertain']) {
  test(`idle Runner requires Hub exit and tab close confirmation for ${delivery} /reissue delivery`, async ({ page }) => {
    await ready(page, { tray: true });
    await create(page);
    await disableConfirmation(page);
    const own = row(page, 'Runner 1');
    await expect(own.locator('.status-dot.idle')).toBeVisible();
    await page.evaluate(delivery => {
      const fixture = window.__nativeFixture;
      if (delivery === 'pending') fixture.pauseWrites();
      else fixture.failWrite();
    }, delivery);
    try {
      const composer = page.getByRole('textbox', { name: 'Runner instructions', exact: true });
      await composer.fill('/reissue');
      await composer.press('Enter');
      if (delivery === 'uncertain') await expect(page.getByText(/Fixture command admission receipt lost/).first()).toBeVisible();
      await expect.poll(() => page.evaluate(() =>
        window.__nativeFixture.sessions.get('pty-1').control.results.at(-1)?.state))
        .toBe(delivery === 'pending' ? 'queued' : 'outcome-unknown');
      await requestExit(page);
      await expect(page.getByRole('dialog', { name: 'Exit Agent Runner Hub?' }).locator('dd')).toHaveText('Work status unknown');
      await page.keyboard.press('Escape');
      await tabAction(own, 'close');
      await expect(page.locator('#tab-close-consequence')).toContainText('may interrupt work');
      await page.keyboard.press('Escape');
      await expect(own).toBeVisible();
    } finally { if (delivery === 'pending') await page.evaluate(() => window.__nativeFixture.resumeWrites()); }
  });
}

for (const close of ['Hub exit', 'tab close']) {
  test(`verified idle Subagent Run allows ${close} with unavailable inventory and an ordinary command pending`, async ({ page }) => {
    await ready(page, { tray: true, workOperations: ['work.submit', 'work.status'],
      startupConfig: { 'pty-1': { current: { run_mode: 'subagent-run' } } } });
    await create(page);
    await disableConfirmation(page);
    const own = row(page, 'Runner 1');
    await expect(own.locator('.status-dot.idle')).toBeVisible();
    await page.evaluate(() => window.__nativeFixture.pauseWrites());
    try {
      const composer = page.getByRole('textbox', { name: 'Runner instructions', exact: true });
      await composer.fill('/status');
      await composer.press('Enter');
      await expect.poll(() => page.evaluate(() =>
        window.__nativeFixture.sessions.get('pty-1').control.results.at(-1)?.state)).toBe('queued');
      const before = await closeEvidence(page);
      expect(before.requests).toEqual([]);
      if (close === 'Hub exit') {
        await closeButton(page);
        await expect.poll(async () => (await tray(page)).commands.at(-1)).toBe('destroy');
      } else {
        await tabAction(own, 'close');
        await expect(own).toHaveCount(0);
        expect((await closeEvidence(page)).closed).toEqual(['pty-1']);
      }
      await expect(page.locator('dialog[open]')).toHaveCount(0);
      expect(await closeEvidence(page)).toMatchObject({ reads: before.reads, requests: before.requests });
    } finally { await page.evaluate(() => window.__nativeFixture.resumeWrites()); }
  });
}

test('runner tabs actual idle middle-click removes exact rows and selects next or Single Entry', async ({ page }) => {
  await ready(page); await create(page); await create(page); await create(page);
  await row(page, 'Runner 2').locator('.nav-row').click();
  await middle(row(page, 'Runner 1'));
  await expect(row(page, 'Runner 1')).toHaveCount(0);
  await expect(row(page, 'Runner 2').locator('.nav-row')).toHaveAttribute('aria-current', 'page');
  await middle(row(page, 'Runner 2'));
  await expect(row(page, 'Runner 2')).toHaveCount(0);
  await expect(row(page, 'Runner 3').locator('.nav-row')).toHaveAttribute('aria-current', 'page');
  await middle(row(page, 'Runner 3'));
  await expect(page.locator('.runner-row')).toHaveCount(0);
  await expect(page.locator('.workspace-header')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => [...window.__nativeFixture.closed].sort()))
    .toEqual(['pty-1', 'pty-2', 'pty-3']);
  expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-4').control.state)).toBe('ready');
});

for (const outcome of ['succeeded', 'failed']) {
  test('idle Hub exit ignores terminal Work that ' + outcome, async ({ page }) => {
    await ready(page, { tray: true });
    await assign(page);
    await page.evaluate(async outcome => {
      const f = window.__nativeFixture, session = f.sessions.get('pty-1');
      session.feature.mode = outcome;
      session.control.activity = 'idle';
      await f.publish('pty-1');
    }, outcome);
    await expect(row(page, 'Runner 1').locator('.status-dot.idle')).toBeVisible();
    expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.work))
      .toMatchObject({ terminal: true, outcome });
    await closeButton(page);
    await expect.poll(async () => (await tray(page)).commands).toEqual(['external_work_settle', 'destroy']);
  });
}

for (const settled of ['idle with draft and attachment', 'terminal work']) {
  test(`runner tabs closes verified ${settled} immediately when confirmation is disabled`, async ({ page }) => {
    const terminal = settled === 'terminal work';
    await ready(page, { clipboard: true });
    if (terminal) {
      await assign(page);
      await page.evaluate(async () => {
        const fixture = window.__nativeFixture, s = fixture.sessions.get('pty-1');
        s.feature.mode = 'succeeded';
        s.control.activity = 'idle';
        await fixture.publish('pty-1');
      });
    } else await create(page);
    await expect.poll(() => page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.requests
      .some(request => request.operation === 'work.list'))).toBe(true);
    await disableConfirmation(page);
    if (!terminal) {
      await page.getByRole('textbox', { name: 'Runner instructions', exact: true }).fill('Unsent draft');
      await drop(page, ['/fixture/one.txt']);
      await expect(page.locator('.attachment-chip')).toHaveCount(1);
    }
    const own = row(page, 'Runner 1');
    await own.locator('.nav-row').click({ button: 'middle' });
    await expect(own).toHaveCount(0);
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });
}

test('runner tabs persistence failure retains live row and retry removes it', async ({ page }) => {
  await ready(page); await create(page);
  await page.evaluate(() => {
    const saved = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (key === 'agent-runner-hub.workspace.v1' && JSON.parse(value).tabs.length === 0) throw new Error('fixture quota failure');
      return saved.call(this, key, value);
    };
    window.__restoreStorage = () => { Storage.prototype.setItem = saved; };
  });
  const own = row(page, 'Runner 1');
  await middle(own);
  await expect(page.getByRole('alert').filter({ hasText: 'fixture quota failure' }).first()).toBeVisible();
  await expect(own).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).tabs)).toHaveLength(1);
  expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual([]);
  await home(page);
  await own.locator('.nav-row').click();
  await expect(page.getByRole('alert').filter({ hasText: 'fixture quota failure' }).first()).toBeVisible();
  await expect(page.locator('.xterm-rows')).toContainText('pty-1: 안녕');
  await page.evaluate(() => window.__restoreStorage());
  await page.getByRole('textbox', { name: 'Runner instructions', exact: true }).fill('unsent draft');
  await middle(own);
  await expect(own).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.closed)).toEqual(['pty-1']);
});

test('runner tabs report preference cleanup failure and retry stale settings at startup', async ({ page }) => {
  await ready(page); await create(page);
  await chooseQuick(page, 'Run Mode', 'Issue Run');
  const id = await page.evaluate(() => {
    const id = JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).tabs[0].id;
    const saved = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (key === 'agent-runner-hub.preferences.v1' && !JSON.parse(value).runnerSelections[id])
        throw new Error('fixture preference storage denied');
      return saved.call(this, key, value);
    };
    return id;
  });
  await middle(row(page, 'Runner 1'));
  await expect(page.getByRole('alert').filter({ hasText: 'fixture preference storage denied' })).toBeVisible();
  await expect(row(page, 'Runner 1')).toHaveCount(0);
  await page.reload();
  await expect(row(page, 'Runner 1')).toHaveCount(0);
  await expect.poll(() => page.evaluate(id =>
    Object.hasOwn(JSON.parse(localStorage.getItem('agent-runner-hub.preferences.v1')).runnerSelections, id), id)).toBe(false);
});

test('two terminal sessions survive keyed views and keep independent output, input, drafts and geometry', async ({ page }, testInfo) => {
  await transport(page); await configure(page); await create(page);
  expect((await page.locator('.terminal-host').boundingBox()).height).toBeGreaterThan(180);
  const first = page.locator('.runner-row').first();
  const firstId = await first.getAttribute('data-runner-id');
  await page.evaluate(() => { window.__firstTerminal = document.querySelector('.xterm'); });
  const composer = page.getByRole('textbox', { name: 'Runner instructions', exact: true });
  await composer.fill('first line\n안녕 🌍');
  await create(page);
  const secondId = await page.locator('.runner-row').last().getAttribute('data-runner-id');
  await expect(page.locator('.xterm-rows')).toContainText('pty-2: 안녕 🌍');
  await page.evaluate(() => window.__nativeFixture.emit('pty-2', '\x1b[6n'));
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.writes.some(write =>
    write.id === 'pty-2' && /^\x1b\[\d+;\d+R$/.test(String.fromCharCode(...write.bytes))))).toBe(true);
  await page.evaluate(() => window.__nativeFixture.emit('pty-1', '\r\ninactive output, Task complete is just terminal text\r\n'));
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.acknowledgements.filter(value => value.id === 'pty-1').length)).toBeGreaterThan(1);
  for (let index = 0; index < 4; index++) {
    await page.locator(`[data-runner-id="${firstId}"] .nav-row`).click();
    await expect(page.locator('.xterm-rows')).toContainText('inactive output');
    await expect(composer).toHaveValue('first line\n안녕 🌍');
    expect(await page.evaluate(() => document.querySelector('.xterm') === window.__firstTerminal)).toBe(true);
    await page.locator(`[data-runner-id="${secondId}"] .nav-row`).click();
  }
  await page.locator(`[data-runner-id="${firstId}"] .nav-row`).click();
  await foreground(page, 'pty-1', true);
  await expect(composer).toBeEnabled();
  await page.locator(`[data-runner-id="${secondId}"] .nav-row`).click();
  await expect(composer).toBeEnabled();
  await page.locator(`[data-runner-id="${firstId}"] .nav-row`).click();
  await expect(composer).toHaveValue('first line\n안녕 🌍');
  await expect(composer).toBeEnabled();
  await expect(composer).toHaveValue('first line\n안녕 🌍');
  const sent = records(await page.evaluate(() => window.__nativeFixture.writes), 'pty-1').filter(record => record.down);
  expect(sent).toEqual([]);
  await page.locator('.xterm-helper-textarea').press('Shift+Enter');
  const physical = records(await page.evaluate(() => window.__nativeFixture.writes), 'pty-1');
  expect(physical).toEqual([]);
  await chooseAppPreference(page, 'view', 'theme', 'black');
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1100, height: 800 });
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.resizes.length)).toBeGreaterThan(1);
  await expect(page.locator('.terminal-host .xterm-screen')).toBeVisible();
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(3);
  expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual([]);
  await testInfo.attach('persistent-black-terminal', { body: await page.screenshot(), contentType: 'image/png' });
  await tabAction(page.locator(`[data-runner-id="${firstId}"]`), 'close');
  await page.getByRole('dialog').locator('.tab-close-confirm').click();
  await expect(page.locator(`[data-runner-id="${firstId}"]`)).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.closed)).toEqual(['pty-1']);
  await page.locator(`[data-runner-id="${secondId}"] .nav-row`).click();
  await expect(composer).toBeEnabled();
  await composer.fill('/status'); await page.getByRole('textbox', { name: 'Runner instructions', exact: true }).press('Enter');
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.commands.length)).toBe(1);
  await expect(composer).toHaveValue('/status');
  await page.evaluate(() => {
    const result = window.__nativeFixture.sessions.get('pty-2').control.results[0];
    Object.assign(result, { state: 'accepted', phase: 'completed', ownerStatus: 'SUCCESS' });
  });
  await expect(composer).toHaveValue('');
  expect(records(await page.evaluate(() => window.__nativeFixture.writes), 'pty-2')).toEqual([]);
  expect(await page.evaluate(() => window.__nativeFixture.commands)).toEqual([{ id: 'pty-2', command: '/status' }]);
  await expect(page.getByRole('navigation').locator('.nav-row').first()).toHaveAccessibleName('Single Entry');
});
