import { chooseAppPreference } from './application-menu.mjs';
import { expect } from './runner-test-setup.mjs';

export async function roleInteraction(page, outcome) {
  await page.evaluate(outcome => {
    const fixture = window.__nativeFixture, bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    fixture.answers = [];
    bridge.invoke = async (command, args) => {
      if (command !== 'runner_command' || !args.command.startsWith('/subject ')) return invoke(command, args);
      fixture.answers.push(args.command);
      const { control } = fixture.sessions.get(args.id);
      const id = fixture.answers.length + 1000;
      const result = { id, command: args.command, state: 'accepted', phase: 'completed', ownerStatus: 'SUCCESS' };
      control.results = [result];
      if (outcome === 'cancelled') result.ownerStatus = 'CANCELLED';
      else if (outcome === 'unknown') result.state = 'outcome-unknown';
      else if (outcome === 'pending') Object.assign(result, { state: 'queued', phase: 'queued' });
      else control.observation.subagent_run = {
        role_id: outcome === 'wrong' ? 'role-1' : args.command.split(' ').at(-1),
        session_state: 'awaiting_input', subagent_run_id: '', invocation_id: '', input_ready: true,
      };
      await fixture.publish(args.id);
      return { state: 'submitted', id, generation: control.features.generation };
    };
  }, outcome);
}

export async function assignedEntry(page) {
  await expect(page.getByRole('main', { name: 'Runner workspace', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
}

export async function entry(page, text = '/status') {
  await page.evaluate(() => { for (const { control } of window.__nativeFixture.sessions.values()) {
    const s = control.observation?.selection;
    if (!s) continue;
    s.next_model = s.model; s.next_reasoning_effort = s.reasoning_effort; s.next_service_tier = s.service_tier;
  } });
  await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
  await chooseAppPreference(page, 'runner', 'allocation', 'reuse-idle');
  await page.keyboard.press('Escape');
  await page.getByRole('textbox', { name: 'Single Entry instructions', exact: true }).fill(text);
}
