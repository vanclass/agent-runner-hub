import { test, expect, useRunnerTestSettings, transport, configure, launchProduct, activePty } from './runner-test-setup.mjs';
import { chooseQuick, quickField, quickMenu } from './quick-settings-actions.mjs';
import { chooseAppPreference } from './application-menu.mjs';
import { hoverDrop } from './runner-drag-fixture.mjs';
import { display, domain, ids } from './runner-navigation-fixture.mjs';

useRunnerTestSettings();
const input = page => page.locator('textarea[data-instruction]');
const send = async (page, text) => {
  await input(page).fill(text);
  await input(page).press('Enter');
};
async function open(page, design = {}, projects = []) {
  await transport(page, undefined, { auto: true, work: true, quick: true, brief: true,
    runResult: 'pending', workMode: 'succeeded', extraTargetProjects: projects, design });
  await configure(page);
  await launchProduct(page, 'design-run', design.product);
  await expect(quickField(page, 'Run Mode')).toHaveText('Design Run');
  await expect(quickField(page, 'Design')).toHaveText('—');
  return activePty(page);
}
test('Product metadata stays in the tooltip through all sidebar rename paths', async ({ page }) => {
  const id = await open(page);
  await installCatalog(page, id);
  await quickField(page, 'Design').click();
  await quickMenu(page).locator('[value="web-app-ui minigame"]').click();
  const row = page.locator('.runner-row.active'), button = row.locator('.nav-row');
  await expect(button).toHaveAttribute('title', /web-app-ui · minigame/);
  const name = row.locator('.runner-name'), editor = row.locator('input');
  await button.dblclick();
  const automatic = await editor.inputValue();
  await page.setViewportSize({ width: 700, height: 540 });
  await editor.press('Escape');
  await expect(name).toHaveText(automatic);
  for (const next of ['Double click', 'Menu name', 'Long custom name '.repeat(4).trim()]) {
    if (next === 'Double click') await button.dblclick();
    else if (next === 'Menu name') {
      await button.click({ button: 'right' });
      await page.locator('[data-context-item="rename"]').click();
    } else await button.press('F2');
    await editor.fill(next);
    await editor.press('Enter');
    await expect(name).toHaveText(next);
    const tooltip = await button.getAttribute('title');
    expect(tooltip.split(next)).toHaveLength(2);
    expect(tooltip).toContain('web-app-ui · minigame');
  }
  const saved = await name.innerText();
  await expect(name).toHaveCSS('text-overflow', 'ellipsis');
  expect(await name.evaluate(node => node.clientWidth > 0 && node.scrollWidth > node.clientWidth)).toBe(true);
  await button.press('F2');
  await editor.fill('discard this');
  await editor.press('Escape');
  await expect(name).toHaveText(saved);
  await quickField(page, 'Design').click();
  await quickMenu(page).locator('[value="web-app-ui main"]').click();
  await expect(button).toHaveAttribute('title', /web-app-ui · main/);
  for (const mode of ['run-mode', 'custom', 'unified']) {
    await display(page, mode);
    await expect(name).toHaveText(saved);
  }
  await page.reload();
  await expect(page.locator('.runner-row .runner-name')).toHaveText(saved);
});

test('Design keeps confirmed state while choosing a new operation in a narrow popup', async ({ page }) => {
  const id = await open(page);
  await page.setViewportSize({ width: 700, height: 540 });
  await installCatalog(page, id);
  const field = quickField(page, 'Design'), menu = quickMenu(page);
  await field.click();
  await menu.locator('[value="web-app-ui main"]').click();
  await expect(field).toContainText('Modify existing concept');
  await installDecision(page, id);
  await field.click();
  await expect(menu.locator('[value="web-app-ui main"]')).toContainText('✓');
  await menu.getByRole('button', { name: 'Change design operation' }).click();
  await expect(menu.getByRole('alert')).toContainText('starts a new discussion');
  await expect(menu).toContainText('✓ Modify existing concept');
  await expect(menu).toContainText('Only change the necessary parts');
  await expect(field).toContainText('Modify existing concept');
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('button', { name: /Start again/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(field).toContainText('Design from scratch');
  await expect(field).toBeFocused();
  expect(await page.evaluate(() => window.answers)).toEqual(['opaque-b']);
});

test('Unrelated interaction remains with Runner and cannot confirm the requested concept', async ({ page }) => {
  const id = await open(page);
  await installCatalog(page, id);
  await installDecision(page, id, 'User confirmation');
  const field = quickField(page, 'Design'), menu = quickMenu(page);
  await field.click();
  await menu.locator('[value="web-app-ui main"]').click();
  await expect(menu).toContainText('Continue in the Runner terminal');
  await expect(menu.getByRole('button')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(field).toHaveText('—');
  expect(await page.evaluate(() => window.answers)).toEqual([]);
});

async function installDecision(page, id, prompt = 'Design · web-app-ui · main · Changing this starts a new discussion') {
  await page.evaluate(async ({ id, prompt }) => {
    const f = window.__nativeFixture;
    const { feature, control, design } = f.sessions.get(id);
    const command = design.command.bind(design), submit = feature.submit.bind(feature);
    window.answers = [];
    feature.features.interaction = { version: 1, operations: ['interaction.observe', 'interaction.respond'] };
    design.command = row => row.command === '/subject web-app-ui main'
      ? Object.assign(row, { state: 'pending-interaction', phase: 'awaiting_interaction' }) : command(row);
    const menu = { state: 'active', kind: 'selection', actions: ['select', 'back', 'cancel'],
      context: '', interaction_id: 'decision', prompt,
      choices: [
        { choice_id: 'opaque-b', enabled: true, label: 'Start again', description: 'Begin independently' },
        { choice_id: 'opaque-a', enabled: true, label: 'Modify', description: 'Only change the necessary parts' },
      ] };
    let next = 4000;
    feature.submit = async request => {
      if (!request.operation.startsWith('interaction.')) return submit(request);
      const observing = request.operation === 'interaction.observe';
      if (!observing) {
        window.answers.push(request.choice_id);
        if (request.interaction_id !== 'decision' || request.action !== 'select' || request.choice_id !== 'opaque-b')
          throw Error('Unexpected decision');
        design.operation = 'fresh';
        command(control.results[0]);
      }
      feature.features.results.push({ id: ++next, feature: 'interaction', operation: request.operation,
        state: 'accepted', phase: 'completed', reply: observing ? { interaction: menu } : { interaction_status: 'completed' } });
      await f.publish(id);
      return { id: next, state: 'submitted', generation: feature.features.generation };
    };
    await f.publish(id);
  }, { id, prompt });
}

test('Expanded Korean catalog scrolls inside the dark popup', async ({ page }, info) => {
  const id = await open(page);
  await installCatalog(page, id);
  await page.evaluate(id => {
    const { design } = window.__nativeFixture.sessions.get(id);
    const command = design.command;
    design.command = result => {
      command(result);
      if (result.command === '/subject --list') {
        const concepts = result.concepts['web-app-ui'];
        for (let i = 0; i < 20; i++) concepts['section-' + i] = { ...concepts.main, purposes: ['화면 구성과 탐색 흐름'] };
      }
    };
  }, id);
  await chooseAppPreference(page, 'view', 'theme', 'black');
  await page.keyboard.press('Escape');
  await chooseAppPreference(page, 'settings', 'language', 'ko');
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 700, height: 540 });
  const field = quickField(page, '디자인 분야'), menu = quickMenu(page);
  await field.click();
  await menu.locator('[value="web-app-ui main"]').click();
  await expect(field).toContainText('기존 콘셉트 수정');
  await expect(field).toHaveCSS('text-overflow', 'ellipsis');
  await field.click();
  await expect(menu.locator('[value="web-app-ui main"]')).toContainText('✓');
  await page.screenshot({ path: info.outputPath('korean-catalog.png') });
  await page.keyboard.press('End');
  await expect(menu.locator('[value="editor-layout main"]')).toBeFocused();
  expect(await menu.evaluate(el => {
    const box = el.getBoundingClientRect();
    return el.scrollTop > 0 && box.top >= document.querySelector('.toolbar').getBoundingClientRect().bottom && box.right <= innerWidth && box.bottom <= innerHeight;
  })).toBe(true);
  await page.keyboard.press('Escape');
  await expect(field).toBeFocused();
});

for (const [concept, operation] of [['main', 'fresh'], ['minigame', 'modify']]) {
  test('Restart keeps registered Design ' + operation + ' as a decision', async ({ page }) => {
    const { tabAction } = await import('./runner-tab-actions.mjs');
    const id = await open(page);
    await installCatalog(page, id);
    await page.evaluate(([id, operation]) => {
      window.__nativeFixture.sessions.get(id).design.operation = operation;
    }, [id, operation]);
    const field = quickField(page, 'Design');
    await field.click();
    await quickMenu(page).locator('[value="web-app-ui ' + concept + '"]').click();
    await expect(field).toContainText(concept);
    await tabAction(page.locator('.runner-row.active'), 'ready');
    await expect.poll(() => activePty(page)).not.toBe(id);
    const next = await activePty(page);
    await expect(field).toHaveText('—');
    await installCatalog(page, next);
    await field.click();
    await expect(quickMenu(page)).toContainText('Previous selection');
    await expect(quickMenu(page).locator('[value="web-app-ui ' + concept + '"]')).toBeVisible();
    expect(await page.evaluate(id => window.__nativeFixture.commands.filter(c => c.id === id)
      .map(c => c.command), next)).toEqual(['/subject product Exact', '/subject --list']);
  });
}

for (const change of ['registration', 'removed domain', 'registered main', 'Product during discovery']) {
  test('Design restart stops at changed ' + change, async ({ page }) => {
    const { tabAction } = await import('./runner-tab-actions.mjs');
    const registered = change === 'registered main';
    const id = await open(page, registered ? { product: 'Second' } : {}, registered ? ['Second'] : []);
    await page.evaluate(async ([id, change]) => {
      const f = window.__nativeFixture;
      const current = f.sessions.get(id).control.observation.design_run;
      if (change === 'registration') current.target.product_id = 'former';
      if (change === 'Product during discovery') {
        const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
        bridge.invoke = async (method, args, ...rest) => {
          const result = await invoke(method, args, ...rest);
          if (method === 'runner_command' && args.command === '/subject --list' && args.id !== id) {
            await new Promise(resolve => { window.releaseDiscovery = resolve; });
          }
          return result;
        };
      }
      Object.assign(current, { domain: change === 'removed domain' ? 'retired' : 'web-app-ui',
        concept_id: 'main', registered: false, operation: 'new' });
      await f.publish(id);
    }, [id, change]);
    await expect(quickField(page, 'Design')).toContainText('main');
    await tabAction(page.locator('.runner-row.active'), 'ready');
    await expect.poll(() => activePty(page)).not.toBe(id);
    if (change === 'Product during discovery') {
      await page.waitForFunction(() => !!window.releaseDiscovery);
      // Simulate a different Product confirmed on the Runner before Hub gets the delayed receipt.
      await page.evaluate(async id => {
        const f = window.__nativeFixture;
        const subject = f.sessions.get(id).control.observation.design_run;
        subject.target = { ...subject.target, product: 'Other', product_id: 'other' };
        await f.publish(id);
        window.releaseDiscovery();
      }, await activePty(page));
    }
    await expect(page.locator('.runner-output-diagnostic').filter({ hasText: 'Could not restore' })).toBeVisible();
    const commands = await page.evaluate(id => window.__nativeFixture.commands
      .filter(c => c.id === id).map(c => c.command), await activePty(page));
    expect(commands).toEqual(['/subject product ' + (registered ? 'Second' : 'Exact'),
      ...change === 'registration' ? [] : ['/subject --list']]);
    await expect(quickField(page, 'Design')).toHaveText('—');
  });
}

async function installCatalog(page, id) {
  await page.evaluate(id => {
    const { design, control } = window.__nativeFixture.sessions.get(id);
    const command = design.command.bind(design);
    const scope = purpose => ({ purposes: [purpose], shared: {}, exceptions: [], document: 'concept.json' });
    const catalog = { main: scope('Store'), minigame: scope('Play') };
    design.command = result => {
      if (result.command === '/subject web-app-ui +cancel') {
        Object.assign(result, { state: 'rejected', phase: 'completed', ownerStatus: 'CANCELLED' });
        return;
      }
      command(result);
      if (result.command === '/subject --list') {
        result.concepts = { 'web-app-ui': catalog, 'editor-layout': { main: scope('Tools') } };
        result.subjects.forEach(row => row.registered = true);
      } else if (result.command.startsWith('/subject web-app-ui ')) {
        const [, , name, , source] = result.command.split(' ');
        const concept_id = name.replace(/^\+/, '');
        Object.assign(control.observation.design_run, { concept_id, inheritance_source: source ?? null,
          applicability: catalog[concept_id], registered: !!catalog[concept_id],
          operation: !catalog[concept_id] ? 'new' : design.operation ?? 'modify' });
      }
    };
  }, id);
}

async function bind(page, project = 'Exact', service = 'web-app-ui') {
  await chooseQuick(page, 'Project / Target', project);
  await expect(quickField(page, 'Project / Target')).toContainText(project);
  await chooseQuick(page, 'Design', service + (project === 'Second' ? ' Existing' : ' New'));
  await expect(quickField(page, 'Design')).toContainText(service);
}
test('Design catalog, modification, scope review, registration and inherited creation', async ({ page }) => {
  const id = await open(page);
  await installCatalog(page, id);
  const field = quickField(page, 'Design'), menu = quickMenu(page);
  await field.click();
  await expect(menu).toContainText('Tools');
  await expect(menu).toContainText('Store');
  const heading = menu.getByRole('heading', { name: 'web-app-ui' });
  const child = menu.locator('[value="web-app-ui main"]');
  expect((await child.boundingBox()).x).toBeGreaterThan((await heading.boundingBox()).x);
  await page.keyboard.press('Home');
  await expect(child).toBeFocused();
  await menu.locator('button[value="web-app-ui minigame"]').click();
  await expect(field).toContainText('minigame · Modify existing concept');
  await page.evaluate(id => {
    const s = window.__nativeFixture.sessions.get(id);
    const design = s.control.observation.design_run;
    design.proposal = { scope_only: true, changes: { minigame: { ...design.applicability, purposes: ['Play and score'] } } };
    const project = s.run.project.bind(s.run);
    s.run.project = () => {
      if (design.proposal) Object.assign(design, { applicability: design.proposal.changes.minigame,
        proposal: null, operation: null, revision: 'project-rev' });
      return project();
    };
  }, id);
  await send(page, '/brief');
  await field.click();
  await expect(menu).toContainText('Scope changes only');
  await expect(menu).toContainText('Play and score');
  await verifyDesignChanges(page, id, field, menu);
});

async function verifyDesignChanges(page, id, field, menu) {
  await page.keyboard.press('Escape');
  await send(page, '/run');
  await field.click();
  await expect(menu).toContainText('project-rev');
  await expect(menu).not.toContainText('Scope changes only');
  await expect(menu).toContainText('Play and score');
  await page.evaluate(id => window.__nativeFixture.sessions.get(id).design.operation = 'fresh', id);
  await menu.locator('button[value="web-app-ui main"]').click();
  await expect(field).toContainText('main · Design from scratch');
  await field.click();
  await expect(menu).not.toContainText('project-rev');
  const add = menu.locator('details').filter({ hasText: 'web-app-ui' });
  await add.locator('summary').click();
  await add.getByRole('textbox').fill('cancel');
  await add.getByRole('button').click();
  await expect(field).toContainText('main · Design from scratch');
  await field.click();
  await add.locator('summary').click();
  await add.getByRole('textbox').fill('shop');
  await add.getByRole('combobox').selectOption('main');
  await add.getByRole('button').click();
  await expect(field).toContainText('shop · New');
  await field.click();
  await expect(menu).toContainText('Inherit from · main');
}

const requests = (page, id) => page.evaluate(id => window.__nativeFixture.sessions.get(id).run.requests, id);
const outcome = (page, id, value) => page.evaluate(({ id, value }) => {
  window.__nativeFixture.sessions.get(id).design.outcome = value;
}, { id, value });

test('Design opens selection and preserves an unsent draft until a subject is ready', async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true, quick: true, brief: true,
    runResult: 'pending', workMode: 'succeeded', design: {} });
  await configure(page);
  await launchProduct(page, 'design-run');
  await expect(quickField(page, 'Project / Target')).toContainText('Exact');
  await send(page, 'Start with typography');
  await expect(quickField(page, 'Design')).toHaveText('—');
  const instructions = () => page.evaluate(() => window.__nativeFixture.deliveredSets.map(r => r.instruction));
  await expect(quickMenu(page)).toBeVisible();
  await expect(input(page)).toHaveValue('Start with typography');
  expect(await instructions()).toEqual([]);
  await page.keyboard.press('Escape');
  await chooseQuick(page, 'Design', 'web-app-ui New');
  await input(page).press('Enter');
  await send(page, 'Review');
  await expect.poll(instructions).toEqual(['Start with typography', 'Review']);
  await expect(page.locator('.xterm-rows')).toContainText('Advisor response');
});

test('Design commands and invocation work without work.submit or recovery families', async ({ page }) => {
  const id = await open(page, { noSubmit: true });
  await bind(page);
  await send(page, '/brief');
  await expect(page.locator('.xterm-rows')).toContainText('Advisor brief');
  await send(page, '/run');
  await expect(quickField(page, 'Design')).toContainText('Existing');
  await send(page, '/resume');
  await expect(page.locator('.xterm-rows')).toContainText('Resumed registration');
  expect(await page.evaluate(id => window.__nativeFixture.sessions.get(id).feature.requests
    .filter(request => request.operation === 'work.submit'), id)).toEqual([]);
});

test('Design Run selects a project and domain, discusses and registers through Run', async ({ page }) => {
  const id = await open(page);
  await quickField(page, 'Design').click();
  await expect(quickMenu(page)).toContainText('web-app-ui');
  await page.keyboard.press('Escape');
  await bind(page);
  await expect(quickField(page, 'Design')).toContainText('New');
  await display(page, 'run-mode');
  await expect(domain(page, 'design-run').locator('.runner-row')).toHaveCount(1);
  await send(page, 'Keep it simple');
  await expect(page.locator('.xterm-rows')).toContainText('Advisor response');
  for (let index = 1; index <= 2; index++) {
    await send(page, '/brief');
    await expect.poll(() => page.evaluate(() => window.__nativeFixture.commands.filter(c => c.command === '/brief').length)).toBe(index);
  }
  await expect(page.locator('.xterm-rows')).toContainText('Advisor brief');
  await send(page, '/run');
  await expect(quickField(page, 'Design')).toContainText('Existing');
  await quickField(page, 'Design').click();
  await expect(quickMenu(page)).toContainText('Published');
  await expect(quickMenu(page)).toContainText('project-rev');
  await expect(quickMenu(page)).toContainText('concept.json');
  await page.keyboard.press('Escape');
  await outcome(page, id, 'unchanged');
  await send(page, '/run  keep  spacing');
  await expect.poll(async () => (await requests(page, id)).filter(r => r.operation === 'run.invoke')).toEqual([
    { operation: 'run.invoke', api_version: 1 }, { operation: 'run.invoke', api_version: 1, text: ' keep  spacing' }]);
  await quickField(page, 'Design').click();
  await expect(quickMenu(page)).toContainText('Unchanged');
});

test('Design Run keeps domain IDs and reference evidence and routes resume as a command', async ({ page }) => {
  const drift = ['changed', 'missing', 'unsupported'].map(status => ({ path: status + '.png', purpose: 'spacing',
    expected: 'a'.repeat(64), observed: status === 'changed' ? 'b'.repeat(64) : null, status }));
  const id = await open(page, { drift, product: 'Second' }, ['Second']);
  await bind(page, 'Second', 'editor-layout');
  await expect(quickField(page, 'Design')).toContainText('Existing');
  await quickField(page, 'Design').click();
  for (const item of [...drift.map(d => d.path), 'spacing', 'a'.repeat(64), 'b'.repeat(64), '/run reference accept'])
    await expect(quickMenu(page)).toContainText(item);
  await page.keyboard.press('Escape');
  await outcome(page, id, 'decision');
  await send(page, '/run reference accept changed.png');
  await expect.poll(async () => (await requests(page, id)).length).toBeGreaterThan(0);
  await quickField(page, 'Design').click();
  await expect(quickMenu(page)).toContainText('Decision required');
  await page.keyboard.press('Escape');
  await send(page, '/resume');
  await expect(page.locator('.xterm-rows')).toContainText('Resumed registration');
  await quickField(page, 'Design').click();
  await expect(quickMenu(page)).toContainText('resumed-rev');
  expect((await requests(page, id)).filter(r => r.operation === 'run.invoke')).toHaveLength(1);
});

test('Design Run rejects duplicate registration and permits correction after interruption', async ({ page }) => {
  const id = await open(page);
  await bind(page);
  await outcome(page, id, 'pending');
  await send(page, '/run restart');
  await expect.poll(async () => (await requests(page, id)).some(r => r.operation === 'run.status')).toBe(true);
  await send(page, '/resume');
  await expect.poll(async () => (await requests(page, id)).filter(r => r.operation === 'run.status')).toHaveLength(2);
  await expect(input(page)).toHaveValue('');
  expect(await page.evaluate(() => window.__nativeFixture.commands.some(c => c.command === '/resume'))).toBe(false);
  await send(page, '/run restart');
  await expect(input(page)).toHaveValue('/run restart');
  expect((await requests(page, id)).filter(r => r.operation === 'run.invoke')).toHaveLength(1);
  await page.evaluate(id => {
    const session = window.__nativeFixture.sessions.get(id);
    session.design.outcome = 'CANCELLED';
    session.run.mode = 'pending';
  }, id);
  await outcome(page, id, 'published');
  await send(page, '/run reference replace sample => new');
  await expect(quickField(page, 'Design')).toContainText('Existing');
  await send(page, '/run reference remove new');
  await expect.poll(async () => (await requests(page, id)).filter(r => r.operation === 'run.invoke').map(r => r.text))
    .toEqual(['restart', 'reference replace sample => new', 'reference remove new']);
});

test('Design menu reuses rows, supports explicit listing and follows Project and language', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 650 });
  await open(page, {}, ['Second']);
  await chooseQuick(page, 'Project / Target', 'Exact');
  const commands = () => page.evaluate(() => window.__nativeFixture.commands.map(row => row.command));
  const field = quickField(page, 'Design');
  await field.click();
  await expect(quickMenu(page).getByRole('button', { name: 'web-app-ui New' })).toBeVisible();
  await page.keyboard.press('Home');
  await expect(quickMenu(page).locator('[value="web-app-ui"]')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(field).toBeFocused();
  await field.click();
  await expect(quickMenu(page).locator('[value="web-app-ui"]')).toBeEnabled();
  await expect(quickMenu(page)).not.toContainText('Refresh domains');
  expect(await commands()).toEqual(['/subject product Exact', '/subject --list']);
  await page.keyboard.press('Escape');
  await send(page, '/subject --list');
  await expect.poll(commands).toEqual(['/subject product Exact', '/subject --list', '/subject --list']);
  await chooseQuick(page, 'Project / Target', 'Second');
  await chooseAppPreference(page, 'settings', 'language', 'ko');
  await page.keyboard.press('Escape');
  await quickField(page, '디자인 분야').click();
  const option = quickMenu(page).locator('[value="web-app-ui"]');
  await expect(option).toContainText('등록됨');
  await expect(quickMenu(page)).not.toContainText('도메인 새로 고침');
  expect(await option.evaluate(node => node.getBoundingClientRect().right <= innerWidth)).toBe(true);
  await option.click();
  await expect.poll(commands).toEqual(['/subject product Exact', '/subject --list', '/subject --list', '/subject --list', '/subject web-app-ui']);
});

test('Design waits for the picker beyond command timeout and refreshes a stale binding once', async ({ page }) => {
  await page.clock.install();
  const id = await open(page);
  await page.evaluate(id => {
    const { design } = window.__nativeFixture.sessions.get(id);
    const original = design.command;
    design.command = result => result.command === '/subject web-app-ui'
      ? Object.assign(result, { state: 'pending-interaction', phase: 'awaiting_interaction' })
      : original(result);
  }, id);
  await chooseQuick(page, 'Design', 'web-app-ui New');
  const reads = () => page.evaluate(() => window.__nativeFixture.observationReads);
  await expect.poll(() => page.evaluate(id =>
    window.__nativeFixture.sessions.get(id).control.results[0].state, id)).toBe('pending-interaction');
  await page.clock.fastForward(70000);
  const before = await reads();
  await page.evaluate(async id => {
    const fixture = window.__nativeFixture;
    const { control } = fixture.sessions.get(id);
    Object.assign(control.results[0], { state: 'accepted', phase: 'completed', ownerStatus: 'SUCCESS' });
    await fixture.publish(id);
  }, id);
  await expect.poll(reads).toEqual([...before, id]);
  expect(await page.evaluate(() => window.__nativeFixture.commands.filter(x =>
    x.command === '/subject web-app-ui'))).toHaveLength(1);
});

test('implicit main keeps the discussion across repeated Design choices', async ({ page }) => {
  const id = await open(page);
  const field = quickField(page, 'Design');
  const row = quickMenu(page).locator('[value="web-app-ui"]');
  let start = Date.now();
  async function trace(step) {
    const commands = await page.evaluate(() => window.__nativeFixture.commands.map(r => r.command));
    console.log(step, Date.now() - start, commands);
    start = Date.now();
    return commands;
  }
  await field.click();
  await expect(row).toBeEnabled();
  await trace('first');
  await page.keyboard.press('Escape');
  await field.click();
  await expect(row).toBeEnabled();
  await trace('reopen');
  await row.click();
  await expect(field).toContainText('web-app-ui');
  await trace('select');
  await page.evaluate(async id => {
    const f = window.__nativeFixture;
    Object.assign(f.sessions.get(id).control.observation.design_run,
      { concept_id: 'main', discussion_run_id: 'd'.repeat(32) });
    await f.publish(id);
  }, id);
  await field.click();
  await expect(row).toBeEnabled();
  await trace('after');
  await row.click();
  await expect(field).toBeFocused();
  await expect(field).toContainText('web-app-ui');
  expect(await trace('repeat')).toEqual(['/subject product Exact', '/subject --list', '/subject web-app-ui']);
  expect(await page.evaluate(id => window.__nativeFixture.sessions.get(id).control.observation.design_run.discussion_run_id, id))
    .toBe('d'.repeat(32));
});

test('a delayed list cannot restore choices from a previous Product binding', async ({ page }) => {
  const id = await open(page);
  const field = quickField(page, 'Design');
  await page.evaluate(() => window.__nativeFixture.pauseWrites());
  await field.click();
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.commands.at(-1)?.command)).toBe('/subject --list');
  await page.keyboard.press('Escape');
  await page.evaluate(async id => {
    const f = window.__nativeFixture;
    const { control } = f.sessions.get(id);
    control.results[0].subjects = [{ id: 'obsolete', registered: false }];
    control.observation.design_run.target.product_id = 'replacement';
    await f.publish(id);
    f.resumeWrites();
  }, id);
  await field.click();
  await expect(quickMenu(page).locator('[value="web-app-ui"]')).toBeVisible();
  await expect(quickMenu(page).locator('[value="obsolete"]')).toHaveCount(0);
  expect(await page.evaluate(() => window.__nativeFixture.commands.map(c => c.command)))
    .toEqual(['/subject product Exact', '/subject --list', '/subject --list']);
});

test('Design joins rapid opens and retires rows on binding, registration and connection changes', async ({ page }) => {
  const id = await open(page);
  const field = quickField(page, 'Design');
  const row = quickMenu(page).locator('[value="web-app-ui"]');
  const lists = () => page.evaluate(() => window.__nativeFixture.commands.filter(c => c.command === '/subject --list').length);
  await page.evaluate(() => window.__nativeFixture.pauseWrites());
  await field.click();
  await expect.poll(lists).toBe(1);
  await page.keyboard.press('Escape');
  await field.click();
  await page.evaluate(() => window.__nativeFixture.resumeWrites());
  await expect(row).toBeEnabled();
  expect(await lists()).toBe(1);
  await row.click();
  await expect(field).toContainText('web-app-ui');
  for (const change of ['registered', 'product', 'provider', 'connection']) {
    await page.evaluate(async ({ id, change }) => {
      const f = window.__nativeFixture;
      const { control } = f.sessions.get(id);
      const view = control.observation;
      if (change === 'registered') view.design_run.registered = true;
      if (change === 'product') view.design_run.target.product_id += '-next';
      if (change === 'provider') f.sessions.get(id).feature.config.current.account.agent_id = 'claude';
      if (change === 'connection') control.presentationGeneration++;
      await f.publish(id);
    }, { id, change });
    await field.click();
    await expect(row).toContainText('Existing');
    await expect(row).toBeEnabled();
    await page.keyboard.press('Escape');
  }
  expect(await lists()).toBe(5);
});
test('registered selection keeps its operation unless explicitly reopened', async ({ page }) => {
  const id = await open(page);
  await installCatalog(page, id);
  const field = quickField(page, 'Design');
  const menu = quickMenu(page);
  const main = menu.locator('[value="web-app-ui main"]');
  await field.click();
  await main.click();
  await expect(field).toContainText('main · Modify existing concept');
  await field.click();
  await main.click();
  await expect(field).toBeFocused();
  await page.evaluate(id => window.__nativeFixture.sessions.get(id).design.operation = 'fresh', id);
  await field.click();
  await menu.getByRole('button', { name: 'Change design operation' }).click();
  await expect(field).toContainText('main · Design from scratch');
  await field.click();
  await menu.locator('[value="web-app-ui minigame"]').click();
  await expect(field).toContainText('minigame · Design from scratch');
  expect(await page.evaluate(() => window.__nativeFixture.commands.map(c => c.command)))
    .toEqual(['/subject product Exact', '/subject --list', '/subject web-app-ui main',
      '/subject web-app-ui main', '/subject web-app-ui minigame']);
});

test('rejected Design subject leaves the binding, discussion and draft intact', async ({ page }) => {
  const id = await open(page);
  await bind(page);
  await input(page).fill('Keep discussing this project');
  await quickField(page, 'Design').click();
  await expect(quickMenu(page).locator('[value="editor-layout"]')).toBeVisible();
  await page.evaluate(id => { window.__nativeFixture.sessions.get(id).design.error = 'Discussion bound'; }, id);
  await quickMenu(page).locator('[value="editor-layout"]').click();
  await expect(page.locator('.xterm-rows')).toContainText('Discussion bound');
  await expect(quickField(page, 'Design')).toContainText('web-app-ui');
  await expect(input(page)).toHaveValue('Keep discussing this project');
  expect(await page.evaluate(() => window.__nativeFixture.commands.map(c => c.command)))
    .toEqual(['/subject product Exact', '/subject --list', '/subject web-app-ui', '/subject editor-layout']);
  await page.evaluate(id => { window.__nativeFixture.sessions.get(id).design.error = ''; }, id);
  await quickField(page, 'Design').click();
  await expect(quickMenu(page).locator('[value="editor-layout"]')).toBeEnabled();
  expect(await page.evaluate(() => window.__nativeFixture.commands.at(-1).command)).toBe('/subject --list');
});

test('Design Run discovery diagnostics, retry, invalid selection and cancellation', async ({ page }) => {
  const id = await open(page);
  await chooseQuick(page, 'Project / Target', 'Exact');
  for (const error of ['Configure Design Knowledge Library in /settings', 'No supported domains']) {
    await page.evaluate(({ id, error }) => { window.__nativeFixture.sessions.get(id).design.error = error; }, { id, error });
    await quickField(page, 'Design').click();
    await expect(quickMenu(page)).toContainText('DESIGN_RUN_REJECTED');
    await expect(page.locator('.xterm-rows')).toContainText(error);
    await page.keyboard.press('Escape');
  }
  await page.evaluate(id => { window.__nativeFixture.sessions.get(id).design.error = ''; }, id);
  await quickField(page, 'Design').click();
  await expect(quickMenu(page).getByRole('button', { name: 'web-app-ui New' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(quickField(page, 'Design')).toHaveText('—');
  await send(page, '/subject invalid');
  await expect(page.locator('.xterm-rows')).toContainText('Unsupported /subject invalid');
  await chooseQuick(page, 'Design', 'web-app-ui New');
  await expect(quickField(page, 'Design')).toContainText('New');
});

test('Design placement, delayed discovery and restored tabs keep separate identities', async ({ page }) => {
  const id = await open(page, {}, ['Second']);
  await chooseQuick(page, 'Project / Target', 'Exact');
  await expect(quickField(page, 'Project / Target')).toContainText('Exact');
  await display(page, 'run-mode');
  const group = domain(page, 'design-run');
  const first = await group.locator('.runner-row').getAttribute('data-runner-id');
  await page.evaluate(() => window.__nativeFixture.pauseWrites());
  await quickField(page, 'Design').click();
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.commands.at(-1)?.command)).toBe('/subject --list');
  await page.keyboard.press('Escape');
  await launchProduct(page, 'design-run', 'Second');
  await expect(group.locator('.runner-row')).toHaveCount(2);
  await page.evaluate(() => window.__nativeFixture.resumeWrites());
  await expect(quickField(page, 'Project / Target')).toContainText('Second');
  await bind(page, 'Second', 'editor-layout');
  const before = await ids(group);
  await hoverDrop(page, group.locator('.runner-row').last(), group.locator('.runner-row').first(), false);
  await page.mouse.up();
  await expect.poll(() => ids(group)).toEqual([...before].reverse());
  await expect(quickField(page, 'Design')).toContainText('editor-layout');
  await group.locator('[data-runner-id="' + first + '"] .nav-row').first().click();
  await expect(quickField(page, 'Design')).toHaveText('—');
  expect(await activePty(page)).toBe(id);
  await expect(quickField(page, 'Project / Target')).toContainText('Exact');
  await page.reload();
  await expect.poll(() => ids(group)).toEqual([...before].reverse());
});

test('An empty reselected discussion can resume without invoking registration', async ({ page }) => {
  const id = await open(page);
  await bind(page);
  await send(page, '/resume');
  await expect(quickField(page, 'Design')).toContainText('Existing');
  await quickField(page, 'Design').click();
  await expect(quickMenu(page)).toContainText('resumed-rev');
  expect(await requests(page, id)).toEqual([]);
});

for (const failure of ['RUN_DISPATCH_UNKNOWN', 'Run admission receipt lost']) {
  test('Design recovery without replay after ' + failure, async ({ page }) => {
    const id = await open(page);
    await bind(page);
    await page.evaluate(({ id, failure }) => {
      const { run } = window.__nativeFixture.sessions.get(id);
      if (failure === 'Run admission receipt lost') run.mode = 'lost-admission';
      else {
        const project = run.project.bind(run);
        run.project = () => ({ ...project(), dispatch_status: 'unknown', initiation_status: 'unknown',
          outcome_unknown: true, code: failure });
      }
    }, { id, failure });
    await outcome(page, id, 'pending');
    await send(page, '/run');
    await quickField(page, 'Design').click();
    await expect(quickMenu(page)).toContainText(failure);
    await page.keyboard.press('Escape');
    await send(page, '/run');
    await expect(input(page)).toHaveValue('/run');
    await send(page, '/resume');
    await expect(input(page)).toHaveValue('');
    await quickField(page, 'Design').click();
    await expect(quickMenu(page)).toContainText('resumed-rev');
    await expect(quickMenu(page)).not.toContainText(failure);
    expect((await requests(page, id)).filter(r => r.operation === 'run.invoke')).toHaveLength(1);
  });
}

for (const failure of ['RUN_NOT_OBSERVED', 'status transport lost']) {
  test('Explicit recovery checks again after ' + failure, async ({ page }) => {
    const id = await open(page);
    await bind(page);
    await outcome(page, id, 'pending');
    await page.evaluate(({ id, failure }) => {
      const { run, feature } = window.__nativeFixture.sessions.get(id);
      const submit = run.submit.bind(run);
      run.submit = async request => {
        const admission = await submit(request);
        if (request.operation === 'run.status' && run.requests.length === 2) {
          if (failure === 'status transport lost') throw new Error(failure);
          Object.assign(feature.features.results.at(-1), { state: 'rejected', code: failure,
            reply: { outcome_unknown: true, reason: 'Missing observation' } });
        }
        return admission;
      };
    }, { id, failure });
    await send(page, '/run');
    await quickField(page, 'Design').click();
    await expect(quickMenu(page)).toContainText(failure);
    await page.keyboard.press('Escape');
    await verifyMissedPublication(page, id);
  });
}

async function verifyMissedPublication(page, id) {
  await outcome(page, id, 'published');
  await send(page, '/resume');
  await expect.poll(async () => (await requests(page, id)).map(r => r.operation))
    .toEqual(['run.invoke', 'run.status', 'run.status']);
  await quickField(page, 'Design').click();
  await expect(quickMenu(page)).toContainText('project-rev');
  expect(await page.evaluate(() => window.__nativeFixture.commands.some(c => c.command === '/resume'))).toBe(false);
}

test('A rejected resume preserves Runner feedback and the duplicate guard', async ({ page }) => {
  const id = await open(page);
  await bind(page);
  await page.evaluate(id => {
    const f = window.__nativeFixture;
    const { run, design } = f.sessions.get(id);
    run.mode = 'lost-admission';
    const command = design.command;
    design.command = result => {
      if (result.command !== '/resume') return command(result);
      Object.assign(result, { phase: 'completed', state: 'rejected', code: 'DESIGN_RUN_REJECTED',
        ownerStatus: 'REJECTED', presentation_disposition: 'runner_published' });
      f.emit(id, 'No matching registration. Restore the confirmed repository, project and domain.');
    };
  }, id);
  await send(page, '/run');
  await expect.poll(() => requests(page, id)).toHaveLength(1);
  await send(page, '/resume');
  await expect(page.locator('.xterm-rows')).toContainText('No matching registration');
  await send(page, '/run');
  await expect(input(page)).toHaveValue('/run');
  expect(await requests(page, id)).toHaveLength(1);
});

test('Design generation change keeps duplicate protection until Runner replacement', async ({ page }) => {
  const id = await open(page);
  await bind(page);
  await page.evaluate(id => { window.__nativeFixture.sessions.get(id).run.mode = 'lost-admission'; }, id);
  await send(page, '/run');
  await expect.poll(() => requests(page, id)).toHaveLength(1);
  await page.evaluate(async id => {
    const f = window.__nativeFixture;
    const { control } = f.sessions.get(id);
    control.features.generation++;
    control.presentationGeneration++;
    await f.publish(id);
  }, id);
  await send(page, '/run');
  await expect(input(page)).toHaveValue('/run');
  await replaceRunner(page, id);
  await send(page, '/run');
  await expect(quickField(page, 'Design')).toContainText('Existing');
  expect((await requests(page, id)).map(r => r.operation)).toEqual(['run.invoke', 'run.invoke']);
});

async function replaceRunner(page, id) {
  await page.evaluate(async id => {
    const f = window.__nativeFixture;
    const { control, run } = f.sessions.get(id);
    control.runnerSessionId = 'successor';
    control.presentationGeneration++;
    control.features.generation++;
    run.mode = 'pending';
    await f.publish(id);
  }, id);
}

test('An unanswered status is shared, expires and cannot overwrite a later publication', async ({ page }) => {
  const id = await open(page);
  await bind(page);
  const evidence = await page.evaluate(async id => {
    const { RunnerTypedRun } = await import('/src/hub/RunnerTypedRun.ts');
    const { tr } = await import('/src/hub/i18n.ts');
    const { control: snapshot, run, design } = window.__nativeFixture.sessions.get(id);
    const session = id;
    const { generation } = snapshot.features;
    design.outcome = 'pending';
    const typed = new RunnerTypedRun(() => ({ session, snapshot }), async (_, request) => {
      const admission = await run.submit(request);
      if (run.requests.length === 2) snapshot.features.results.pop();
      return admission;
    }, 25, () => {});
    await typed.submit({ session, generation }, '');
    return exercise();

    async function exercise() {
      const pending = typed.checkDesign();
      const shared = pending === typed.checkDesign();
      await pending;
      const diagnostic = tr(typed.designDiagnostic);
      const blocked = typed.designBlocked;
      const active = typed.designPending;

      const stale = run.project();
      design.outcome = 'published';
      await typed.checkDesign();
      typed.receive(stale);
      return { shared, diagnostic, blocked, active, revision: typed.designRun?.publication_revision,
        requests: run.requests.map(item => item.operation) };
    }
  }, id);
  expect(evidence).toMatchObject({ shared: true, blocked: true, active: false, revision: 'project-rev',
    requests: ['run.invoke', 'run.status', 'run.status'] });
  expect(evidence.diagnostic).toContain('CONTROL_COMPLETION_TIMEOUT');
});

test('A delayed admission cannot claim a replacement Runner or another tab', async ({ page }) => {
  const id = await open(page, {}, ['Second']);
  await bind(page);
  await page.evaluate(id => {
    const { run } = window.__nativeFixture.sessions.get(id);
    const submit = run.submit.bind(run);
    run.submit = request => {
      run.requests.push(request);
      run.submit = submit;
      return new Promise(resolve => { run.release = resolve; });
    };
  }, id);
  await send(page, '/run');
  await expect.poll(() => requests(page, id)).toHaveLength(1);
  await display(page, 'run-mode');
  const group = domain(page, 'design-run');
  const first = await group.locator('.runner-row').getAttribute('data-runner-id');
  await launchProduct(page, 'design-run', 'Second');
  await expect(quickField(page, 'Project / Target')).toContainText('Second');
  await bind(page, 'Second', 'editor-layout');
  await send(page, '/resume');
  await expect(page.locator('.xterm-rows')).toContainText('Resumed registration');
  await group.locator('[data-runner-id="' + first + '"] .nav-row').first().click();
  await replaceRunner(page, id);

  await page.evaluate(id => window.__nativeFixture.sessions.get(id).run.release(
    { state: 'submitted', generation: 1, id: 8001 }), id);
  await send(page, '/run');
  await expect(quickField(page, 'Design')).toContainText('Existing');
  expect((await requests(page, id)).map(r => r.operation)).toEqual(['run.invoke', 'run.invoke']);
});

test('A lost resume acknowledgement still permits explicit command recovery', async ({ page }) => {
  const id = await open(page);
  await bind(page);
  await page.evaluate(() => window.__nativeFixture.failWrite());
  await send(page, '/resume');
  const attempts = () => page.evaluate(() => window.__nativeFixture.commands.filter(c => c.command === '/resume').length);
  await expect.poll(attempts).toBe(1);
  await send(page, '/run');
  await expect(input(page)).toHaveValue('/run');
  await send(page, '/resume');
  await expect.poll(attempts).toBe(2);
  await quickField(page, 'Design').click();
  await expect(quickMenu(page)).toContainText('resumed-rev');
  expect(await requests(page, id)).toEqual([]);
});

test('Design binding rejects another concept on restore and after operation clearance', async ({ page }) => {
  const id = await open(page);
  await bind(page);
  const evidence = await page.evaluate(async id => {
    const { RunnerTypedRun } = await import('/src/hub/RunnerTypedRun.ts');
    const { control: snapshot, run } = window.__nativeFixture.sessions.get(id);
    const typed = new RunnerTypedRun(() => ({ session: id, snapshot }), (_, request) => run.submit(request), 25, () => {});
    const subject = snapshot.observation.design_run;
    subject.concept_id = 'main';
    const binding = typed.currentDesignBinding;
    subject.concept_id = 'minigame';
    typed.restoreDesign(binding, 'original');
    const blocked = typed.designBlocked;
    subject.concept_id = 'main';
    await typed.submit({ session: id, generation: snapshot.features.generation }, '');
    await typed.checkDesign();
    const revision = typed.designRun?.publication_revision;
    subject.operation = null;
    const cleared = typed.designRun?.publication_revision;
    subject.concept_id = 'minigame';
    return [blocked, revision, cleared, typed.designRun?.publication_revision, typed.designMatches];
  }, id);
  expect(evidence).toEqual([false, 'project-rev', 'project-rev', undefined, false]);
});

test('Restored Design input guards only its owner and never dispatches', async ({ page }) => {
  const id = await open(page);
  await bind(page);
  const evidence = await page.evaluate(async id => {
    const { RunnerTypedRun } = await import('/src/hub/RunnerTypedRun.ts');
    const { PendingInputs } = await import('/src/hub/pendingInputs.ts');
    const { control: snapshot, run } = window.__nativeFixture.sessions.get(id);
    const typedRun = new RunnerTypedRun(() => ({ session: id, snapshot }), (_, request) => run.submit(request), 25, () => {});
    const authenticatedConnection = { id, runnerSessionId: snapshot.runnerSessionId, generation: snapshot.features.generation,
      connectionGeneration: snapshot.presentationGeneration };
    const control = { authenticatedConnection, snapshot, typedRun, commands: {} };
    const inputs = new PendingInputs();
    inputs.hydrate([{ text: '/run', ticket: 'retained', connection: { ...authenticatedConnection },
      designBinding: typedRun.currentDesignBinding }]);
    inputs.reconcile(() => control);
    const guard = typedRun.designBlocked && !typedRun.designPending;
    snapshot.runnerSessionId = authenticatedConnection.runnerSessionId = 'new';
    typedRun.observe();
    inputs.reconcile(() => control);
    return [guard, typedRun.designBlocked, inputs.uncertain, run.requests];
  }, id);
  expect(evidence).toEqual([true, false, false, []]);
});

test('Unknown delivery allows dialogue, settings, clearing and exact reselection', async ({ page }) => {
  const id = await open(page);
  await bind(page);
  await page.evaluate(id => {
    const { run, design, feature, control } = window.__nativeFixture.sessions.get(id);
    run.mode = 'lost-admission';
    const command = design.command;
    design.command = result => {
      command(result);
      if (result.command === '/clear') {
        feature.config.current.target = '';
        control.observation.design_run = null;
      }
    };
  }, id);
  await send(page, '/run');
  await expect.poll(() => requests(page, id)).toHaveLength(1);
  await send(page, 'Describe the layout');
  await expect(page.locator('.xterm-rows')).toContainText('Advisor response');
  await send(page, '/settings');
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.commands.at(-1)?.command)).toBe('/settings');
  await send(page, '/clear');
  await expect(quickField(page, 'Design')).toHaveText('—');
  await bind(page);
  await send(page, '/resume');
  await expect(page.locator('.xterm-rows')).toContainText('Resumed registration');
  expect(await requests(page, id)).toHaveLength(1);
});

test('Design Run reconciles a missed completion without replaying the invocation', async ({ page }) => {
  const id = await open(page);
  await bind(page);
  await outcome(page, id, 'pending');
  await send(page, '/run register');
  const statuses = async () => (await requests(page, id)).filter(r => r.operation === 'run.status');
  await expect.poll(statuses).toHaveLength(1);
  await page.evaluate(async id => {
    const f = window.__nativeFixture;
    const session = f.sessions.get(id);
    session.subscription = null;
    await f.publish(id);
    session.design.outcome = 'published';
    session.subscription = 2;
    await f.publish(id);
  }, id);
  await expect.poll(statuses).toHaveLength(2);
  expect((await requests(page, id)).filter(r => r.operation === 'run.invoke')).toHaveLength(1);
  await expect(quickField(page, 'Design')).toContainText('Existing');
  await quickField(page, 'Design').click();
  await expect(quickMenu(page)).toContainText('project-rev');
});
