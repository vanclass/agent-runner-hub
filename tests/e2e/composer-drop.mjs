import { HubActions } from '../native/webdriver/hub-actions.mjs';
import { testBrowser } from './test-browser.mjs';

const actions = page => new HubActions(testBrowser(page));

export async function drop(page, paths) {
  const surface = await page.locator('.runner-composer').count() ? 'runner' : 'single-entry';
  return actions(page).attachments.dropPaths(surface, paths);
}
