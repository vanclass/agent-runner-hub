export async function openTabMenu(row) {
  await row.locator('.nav-row').click({ button: 'right' });
  return row.page().locator('.hub-context-menu');
}

export async function tabAction(row, action) {
  const menu = await openTabMenu(row);
  await menu.locator(`[data-context-item="${action}"]`).click();
}

export async function activeFixtureSession(page) {
  const output = page.locator('.terminal-host .xterm-rows');
  await output.getByText(/pty-\d+:/).first().waitFor({ state: 'attached' });
  return (await output.textContent()).match(/pty-\d+(?=:)/)[0];
}
