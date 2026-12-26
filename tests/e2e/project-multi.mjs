import { test, expect } from '../../.project-config/managed/web-app-testing/fixture.mjs';
import { productCases } from './product-run.mjs';

function bridge() {
  let input = false, review, applied, settings, order;
  window.multiRequest = (method, params, { workspace, original, other, response, row }) => {
    const single = { ...original, project: 'Flat', registration_id: 'c'.repeat(32) };
    const projects = order ?? [original, workspace, single, other];
    const repositories = [
      { repository_id: 'repo', display_name: 'Studio', structure: 'multi', projects: [original, other] },
      { repository_id: 'flat', display_name: 'Flat repo', structure: 'single', projects: [single] },
    ];
    const previous = { backend: 'git', management_mode: 'local', repository_name: 'observed',
      github_token: { protected: true, configured: true }, auto_commit_publish: false };
    const draft_id = 'shared';
    const root = { draft_id: 'config', screen: 'project_settings_root', entries: [row('structure', 'Convert')], path: [],
      closed: false, busy: false };
    const failure = failure_code => response(undefined, 'rejected', { failure_code, guidance: 'Reopen the exact Project' });
    switch (method) {
      case 'projects.list':
      case 'projects.order.capture': return response({ projects, repositories, order_id: 'order' });
      case 'projects.order.apply':
        order = params.projects;
        return response({ projects: order });
      case 'repositories.open':
        if (params.project === 'Flat') return response({ draft_id: 'single', repository_id: 'flat', project: 'Flat',
          projects: ['Flat'], previous, origin: previous, sources: { Flat: previous }, conflicts: [], drift: [], options: {} });
        return response({ draft_id, repository_id: 'repo', project: params.project,
        projects: ['Game', 'Other'], previous, origin: { repository_name: 'observed' },
        sources: { Game: { ...previous, repository_name: 'stored' }, Other: { ...previous, auto_commit_publish: true } },
        conflicts: ['auto_commit_publish'], drift: ['repository_name'],
        options: { management_mode: ['local', 'remote'], connection: ['connect', 'create'] } });
      case 'repositories.review':
        return response({ draft_id, review_id: 'shared-review',
          review: { previous, values: { ...previous, ...params.edits }, projects: ['Game', 'Other'],
            changed: ['management_mode'], connection: params.connection } });
      case 'repositories.apply': return failure('PROJECT_MANAGEMENT_REVIEW_CHANGED');
      case 'repositories.discard': return response({ closed: true });
      case 'settings.open': return response(applied && window.uncertain
        ? { ...review, draft_id: 'resumed', review_id: 'retained', recovery: { request_id: 'structure-op' },
          execution: { ...review.execution, review_id: 'retained', account_required: false } } : root);
      case 'operations.get': return response({ operation: { request_id: 'structure-op', project: 'Flat',
        operation: 'settings_apply', state: 'running', outcome: 'unverified', terminal: false } });
      case 'settings.invoke':
        input = true;
        return response({ ...root, entries: [], user_action: { kind: 'input', types: ['string', 'object'],
          setting_id: 'structure', continuation: 'settings.submit', required_fields: ['child'],
          path_lists: ['shared', 'retain', 'adapt'] } });
      case 'settings.submit':
        if (!input) throw new Error('No conversion input');
        review = { ...root, review_id: 'exact', entries: [row('apply', 'Apply')],
          execution: { continuation: 'settings.apply', review_id: 'exact', account_required: !window.uncertain,
            accounts_method: 'settings.migration_accounts', conflict_role: 'merge_resolver' },
          review: { structure: { source: 'Studio/Game', destination: 'Studio', project: 'Game',
            mode: 'local', branch: 'main', base: 'abc', directories: { ['Game/' + 'long-name/'.repeat(12)]: 'Shared/' + 'long-name/'.repeat(12) },
            warnings: ['Review mapped paths'], tracked: { 'Game/start': 'start' },
            dependencies: { literal: { start: { before: 'after' } }, semantic: ['Game/start'] },
            selection: params.value, retained: ['Shared'] } } };
        return response(review);
      case 'settings.migration_accounts': return response({ agent_id: 'provider', profiles: ['Alice', 'Bob'] });
      case 'settings.apply':
        if (applied) throw new Error('Repeated Apply');
        applied = true;
        if (window.uncertain) throw { request_id: 'delivery', detail: 'Delivery interrupted' };
        settings = { ...root, entries: [], closed: true };
        return failure('MIGRATION_ACCOUNT_REQUIRED');
      case 'settings.view': return response(settings ?? review ?? root);
    }
  };
}

export function multiCases(openManagement) {
  const calls = page => page.evaluate(() => window.managementFixture.assignments);
  const open = async page => {
    await page.addInitScript(bridge);
    await openManagement(page, 'multi');
    await page.getByRole('button', { name: 'Game', exact: true }).click();
  };
  productCases(openManagement, open);
  test('Multi inventory retains standalone input and editor across tabs', async ({ page }, info) => {
    await open(page);
    await page.getByRole('button', { name: 'Flat', exact: true }).click();
    await page.getByRole('button', { name: 'Convert' }).click();
    const child = page.getByLabel('Child folder');
    await child.fill('Pending');
    const input = await child.elementHandle();
    await page.getByRole('tab', { name: 'Repository Settings' }).click();
    await expect(page.locator('.repository-scope')).toContainText('Flat');
    const value = page.locator('.repository-field input[value="observed"]');
    await value.fill('edited');
    const requests = await calls(page);
    await page.getByRole('tab', { name: 'Project Settings' }).click();
    await expect(child).toHaveValue('Pending');
    expect(await child.evaluate((node, before) => node === before, input)).toBe(true);
    await page.getByRole('tab', { name: 'Repository Settings' }).click();
    await expect(page.locator('.repository-field input[value="edited"]')).toBeVisible();
    expect(await calls(page)).toEqual(requests);
    await page.setViewportSize({ width: 680, height: 480 });
    await expect(page.locator('.repository-settings .settings-commands')).toBeInViewport();
    await page.screenshot({ path: info.outputPath('repository.png') });
  });
  test('Multi groups follow exact captured order and keep selection', async ({ page }) => {
    await open(page);
    const sidebar = page.locator('.management-projects');
    const heading = sidebar.getByRole('button', { name: 'Studio · Multi' });
    const search = sidebar.getByRole('searchbox');
    await expect(heading).toHaveAttribute('aria-expanded', 'true');
    await heading.click();
    await expect(sidebar.getByRole('button')).toHaveText(['Studio · Multi', 'Workspace', 'Flat']);
    await search.fill('other');
    await expect(sidebar.getByRole('button')).toHaveText(['Studio · Multi', 'Other']);
    await search.fill('Studio');
    await expect(sidebar.getByRole('button')).toHaveText(['Studio · Multi', 'Game', 'Other']);
    await search.clear();
    await expect(heading).toHaveAttribute('aria-expanded', 'false');
    await heading.click();
    await expect(sidebar.locator('[data-project-key] button')).toHaveText(['Game', 'Other', 'Workspace', 'Flat']);
    await sidebar.getByRole('button', { name: 'Game' }).press('Alt+ArrowDown');
    await expect(sidebar.locator('[data-project-key] button')).toHaveText(['Other', 'Game', 'Workspace', 'Flat']);
    await expect(sidebar.locator('[aria-current]')).toHaveText('Game');
    const order = (await calls(page)).find(item => item.method === 'projects.order.apply');
    expect(order.workerId).toBe(7);
    expect(order.params.projects.map(item => item.registration_id)).toEqual(['b'.repeat(32), undefined,
      'c'.repeat(32), 'a'.repeat(32)]);
    await sidebar.getByRole('button', { name: 'Game' }).press('Alt+ArrowDown');
    await expect(sidebar.locator('[data-project-key] button')).toHaveText(['Workspace', 'Other', 'Game', 'Flat']);
    await heading.click();
    await heading.press('Alt+ArrowDown');
    await expect(sidebar.getByRole('button')).toHaveText(['Workspace', 'Flat', 'Studio · Multi']);
    const moved = (await calls(page)).filter(item => item.method === 'projects.order.apply').at(-1);
    expect(moved.workerId).toBe(7);
    expect(moved.params.projects.map(item => item.registration_id)).toEqual([
      undefined, 'c'.repeat(32), 'b'.repeat(32), 'a'.repeat(32)]);
    await expect(heading).toHaveAttribute('aria-expanded', 'false');
    await expect(heading).toBeFocused();
    await heading.click();
    await expect(sidebar.locator('[aria-current]')).toHaveText('Game');
    await sidebar.getByRole('button', { name: 'Game' }).dragTo(sidebar.getByRole('button', { name: 'Other' }));
    await expect(sidebar.locator('[data-project-key] button')).toHaveText(['Workspace', 'Flat', 'Game', 'Other']);
    await expect(sidebar.locator('[aria-current]')).toHaveText('Game');
  });
  test('Multi Repository conflict, drift and stale synchronous Review', async ({ page }) => {
    await open(page);
    await page.getByRole('tab', { name: 'Repository Settings' }).click();
    const editor = page.locator('.repository-settings');
    await expect(page.locator('.repository-scope')).toContainText('Game, Other');
    await expect(editor).toContainText('Configured');
    await editor.getByLabel(/Choose a source/).selectOption('Other');
    await editor.getByText('Use observed origin').click();
    await editor.locator('select').first().selectOption('remote');
    await editor.getByLabel('Remote connection').selectOption('connect');
    await page.getByRole('button', { name: 'Other', exact: true }).click();
    await expect(page.getByRole('tab', { name: 'Project Settings' })).toHaveAttribute('aria-selected', 'true');
    await page.getByRole('tab', { name: 'Repository Settings' }).click();
    await expect(editor.getByLabel('Remote connection')).toHaveValue('connect');
    await expect(editor).toBeVisible();
    await editor.getByText('Review shared changes').click();
    await expect(editor.getByRole('heading', { name: /Review shared changes.*repo/ })).toBeVisible();
    await expect(editor.getByText(/Affected Projects.*Game, Other/)).toBeVisible();
    const modified = editor.locator('tr[data-changed="true"]');
    await expect(modified.locator('td')).toHaveText(['local', 'remote']);
    await expect(editor.locator('tr').filter({ hasText: 'Configured' }).locator('td')).toHaveText(['Configured', 'Configured']);
    await page.getByRole('tab', { name: 'Project Settings' }).click();
    await page.getByRole('tab', { name: 'Repository Settings' }).click();
    await editor.getByText('Apply to all members').click();
    await expect(page.getByText('PROJECT_MANAGEMENT_REVIEW_CHANGED', { exact: false }).first()).toBeVisible();
    await expect(editor.getByText('Apply to all members')).toHaveCount(0);
    await editor.getByText('Discard draft').click();
    await expect(editor).toHaveCount(0);
    const repo = (await calls(page)).filter(item => item.method.startsWith('repositories.'));
    expect(repo.map(item => item.workerId)).toEqual([7, 7, 7, 7]);
    expect(repo[1].params).toEqual({ draft_id: 'shared', choices: { auto_commit_publish: 'Other' },
      edits: { repository_name: 'observed', management_mode: 'remote' }, connection: 'connect' });
    expect(repo[2].params.review_id).toBe('shared-review');
  });
  test('Multi uncertain conversion reopens the exact registration without replay', async ({ page }) => {
    await open(page);
    await page.evaluate(() => { window.uncertain = true; });
    await page.getByRole('button', { name: 'Flat', exact: true }).click();
    await page.getByRole('button', { name: 'Convert' }).click();
    await page.getByLabel('Child folder').fill('App');
    await page.getByLabel('Keep at root').fill('tools\nREADME.md');
    await page.locator('.management-input button').click();
    await page.getByRole('button', { name: 'Apply', exact: true }).click();
    await page.getByRole('button', { name: 'Reopen Settings' }).click();
    await expect(page.locator('[data-draft-id="resumed"]')).toBeVisible();
    const requests = await calls(page);
    expect(requests.filter(item => item.method === 'settings.migration_accounts')).toHaveLength(0);
    expect(requests.find(item => item.method === 'settings.submit').params.value)
      .toEqual({ child: 'App', shared: [], retain: ['tools', 'README.md'], adapt: [] });
    expect(requests.filter(item => item.method === 'settings.apply').map(item => item.params))
      .toEqual([{ draft_id: 'config', review_id: 'exact' }]);
    expect(requests.filter(item => item.method === 'settings.open').at(-1).params.project).toBe('Flat');
    expect(requests.filter(item => item.method === 'operations.get').map(item => item.params.operation_id))
      .toEqual(['structure-op']);
  });
  test('Multi repository and adaptation labels follow the Hub language', async ({ page }) => {
    await open(page);
    await page.getByRole('button', { name: 'Convert' }).click();
    for (const [language, label, adapt] of [
      ['ko', '멀티', '에이전트 수정이 필요한 경로'],
      ['en', 'Multi', 'Paths requiring Agent edits'],
    ]) {
      await page.evaluate(async lang => (await import('/src/hub/i18n.ts')).initializeHubLanguage(lang), language);
      await expect(page.getByRole('button', { name: 'Studio · ' + label })).toBeVisible();
      await expect(page.getByLabel(adapt)).toBeVisible();
    }
  });
  test('Multi managed conversion binds an explicit account and exact Review once', async ({ page }) => {
    await open(page);
    await page.getByRole('button', { name: 'Convert' }).click();
    await page.getByLabel('Shared directories').fill('Shared');
    await page.getByLabel('Paths requiring Agent edits').fill('Game/start');
    await page.locator('.management-input button').click();
    await expect(page.locator('.management-review')).toContainText('Game/start');
    const table = page.locator('.structure-review table');
    await page.setViewportSize({ width: 680, height: 480 });
    await expect(page.getByRole('alert').filter({ hasText: 'Review mapped paths' })).toBeInViewport({ ratio: 1 });
    expect(await table.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await table.scrollIntoViewIfNeeded();
    await page.screenshot({ path: test.info().outputPath('structure.png') });
    await expect(table.getByRole('columnheader')).toHaveText(['Original path', 'Destination path']);
    await expect(table.locator('tbody tr').last().locator('td')).toHaveText(['Game/start', 'start']);
    await page.locator('.structure-review details summary').click();
    await expect(page.locator('.structure-review details')).toContainText('abc');
    const apply = page.getByRole('button', { name: 'Apply', exact: true });
    await expect(apply).toBeDisabled();
    await page.getByRole('combobox').selectOption('Bob');
    await apply.click();
    await expect(page.getByText(/MIGRATION_ACCOUNT_REQUIRED/).first()).toBeVisible();
    const requests = (await calls(page)).filter(item => item.method.startsWith('settings.'));
    expect(requests.filter(item => item.method === 'settings.migration_accounts')).toHaveLength(1);
    expect(requests.find(item => item.method === 'settings.submit').params.value)
      .toEqual({ child: null, shared: ['Shared'], adapt: ['Game/start'] });
    expect(requests.filter(item => item.method === 'settings.apply')).toMatchObject([{ workerId: 7,
      params: { draft_id: 'config', review_id: 'exact', account: { agent_id: 'provider', profile_name: 'Bob' } } }]);
  });
}
