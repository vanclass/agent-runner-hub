import { BlockedPrerequisite } from '../../../tools/native-probe/case.mjs';
import { Dom } from '../../../tools/native-probe/dom.mjs';
import { startupMs } from '../../../tools/native-probe/limits.mjs';
import { ComposerAttachments, instructionSelector } from './composer-attachments.mjs';
import { GeneratedImages } from './generated-images.mjs';
import { ApplicationSettings } from './application-settings.mjs';
import { HubLogs } from './hub-logs.mjs';
import { RunnerObservations } from './runner-observations.mjs';
import { RunnerTabs } from './runner-tabs.mjs';
import { RunnerTerminal } from './terminal-buffer.mjs';

const configuration = { provider: 1, account: 2, model: 3, reasoning: 4, fast: 5, mode: 6, target: 7, directRoot: 7 };
const row = '.runner-quick-settings';
const popup = row + ' .quick-popover';
const trigger = name => row + ' .quick-grid > button:nth-child(' + configuration[name] + ')';
const providers = { Codex: 'codex', Claude: 'claude', None: 'none' };
const modes = { 'Pure Direct Run': 'pure-direct-run', 'Direct Run': 'direct-run', 'Task Run': 'task-run',
  'Issue Run': 'issue-run', 'Subagent Run': 'subagent-run', 'Design Run': 'design-run', 'Art Run': 'art-run' };
export class HubActions {
  constructor(browser) {
    this.browser = browser;
    this.dom = new Dom(browser);
    this.attachments = new ComposerAttachments(this.dom);
    this.images = new GeneratedImages(this.dom);
    this.tabs = new RunnerTabs(this.dom);
    this.settings = new ApplicationSettings(this.dom);
    this.logs = new HubLogs(this.dom, this.settings);
    this.observations = new RunnerObservations(browser);
    this.terminal = new RunnerTerminal(browser);
  }

  wait(predicate, timeoutMsg, timeout = startupMs) {
    return this.browser.waitUntil(predicate, { timeout, timeoutMsg });
  }

  async openConfiguration() {
    await this.wait(() => this.dom.state(row), 'Quick Settings unavailable');
  }

  installationPath(location) {
    return this.dom.changeValue('.runner-location input', location);
  }

  installationState() {
    return this.browser.execute(async () => ({
      saved: await window.__TAURI_INTERNALS__.invoke('runner_location_read'),
      open: !!document.querySelector('.installation-setup[open]'),
      pending: document.querySelector('.runner-location')?.getAttribute('aria-busy') === 'true',
      verified: !!document.querySelector('.installation-success'),
      rejection: document.querySelector('.runner-location [role="alert"]')?.textContent ?? null
    }));
  }

  async verifyInstallation(timeout = startupMs) {
    await this.dom.click('.installation-verify');
    let state;
    await this.wait(async () => {
      state = await this.installationState();
      return !state.pending && (!state.open || state.verified || state.rejection);
    }, 'Installation UI did not settle', timeout);
    return state;
  }

  selectSingleEntry() {
    return this.tabs.selectSingleEntry();
  }

  async selectEntrySetting(name, value, description) {
    const field = `${row} .quick-grid > button[name="${name}"]`;
    await this.wait(() => this.dom.state(field), 'Single Entry control unavailable: ' + name);
    await this.dom.click(field);
    let index;
    await this.wait(async () => (index = await this.browser.execute((selector, value, description) =>
      [...document.querySelectorAll(selector)].findIndex(button => button.getAttribute('aria-disabled') === 'false'
        && (!description || button.getAttribute('aria-description') === description)
        && (button.getAttribute('value') === value || button.querySelector('.quick-option-label').textContent === value)),
    popup + ' button.quick-option', value, description ?? '')) >= 0, 'Single Entry option unavailable: ' + name);
    await this.clickQuickOption(index);
  }

  activeRunner() {
    return this.tabs.active();
  }

  addRunner() {
    return this.tabs.add();
  }

  selectRunner(id) {
    return this.tabs.select(id);
  }

  async field(name) {
    const controls = await this.browser.execute(selector => Array.from(document.querySelectorAll(selector), node => ({
      text: node.textContent, aria: node.getAttribute('aria-label'),
      disabled: node.getAttribute('aria-disabled') === 'true', pressed: node.getAttribute('aria-pressed') === 'true',
    })), row + ' .quick-grid > button');
    const state = controls[configuration[name] - 1];
    if (!state) return null;
    const provider = providers[controls[0].text];
    const decode = value => {
      if (!value || value === '—') return null;
      if (name === 'account') return { agent_id: provider, profile_name: value };
      if (name === 'model') return { agent_id: provider, model: value,
        reasoning_effort: controls[3].text, service_tier: controls[4].pressed ? 'fast' : 'default' };
      if (name === 'mode') return modes[value] ?? value;
      if (name === 'target') return ['workspace', 'agent-workspace'].includes(value.toLowerCase())
        ? { binding_state: 'bound', owner: 'Workspace', project: '' }
        : { binding_state: 'bound', owner: 'Project', project: value };
      return value;
    };
    if (name === 'fast') return { ...state, value: state.pressed };
    if (name === 'directRoot') return { ...state, value: decode(state.text) };
    if (state.disabled) return { ...state, value: decode(state.text), options: [] };
    await this.dom.click(trigger(name));
    const options = await this.browser.execute(selector => Array.from(document.querySelectorAll(selector), node => ({
      label: node.querySelector('.quick-option-label').textContent, disabled: node.getAttribute('aria-disabled') === 'true',
      selected: node.getAttribute('aria-current') === 'true',
    })), popup + ' .quick-option');
    if (await this.dom.state(popup)) await this.dom.key(popup, 'Escape');
    return { ...state, value: decode(state.text), options: options.map(option => ({ ...option, value: decode(option.label) })) };
  }

  async providerLabels() {
    const state = await this.dom.state(trigger('provider'));
    return state ? ['Effective Provider: ' + state.text] : [];
  }

  async edit(name, value) {
    if (name === 'directRoot') {
      const input = popup + ' .directory-input input';
      if (!await this.dom.state(input)) await this.dom.click(trigger(name));
      if (!await this.dom.state(input)) await this.chooseQuickLabel('Direct / Pure Direct Root');
      await this.dom.changeValue(input, value);
      await this.browser.execute(selector => document.querySelector(selector).form.requestSubmit(), input);
      return;
    }
    if (name === 'fast') {
      if ((await this.field(name)).value !== value) {
        await this.dom.click(trigger(name));
        await this.chooseQuickLabel(value ? 'Fast on' : 'Default');
      }
      return;
    }
    const comparable = item => name === 'model' ? item?.model : item;
    const optionIndex = async () => (await this.field(name))?.options.findIndex(option =>
      !option.disabled && JSON.stringify(comparable(option.value)) === JSON.stringify(comparable(value))) ?? -1;
    let index;
    await this.wait(async () => (index = await optionIndex()) >= 0, 'Quick Settings choice unavailable: ' + name);
    await this.dom.click(trigger(name));
    await this.clickQuickOption(index);
  }
  async chooseRunModeReservation(label) {
    await this.chooseQuickLabel(label);
    if (label === 'Subagent Run') {
      // The mode row opens the catalog. Any enabled role requests the same mode reservation.
      const role = popup + '[aria-label="Run Mode · Subagent"] .quick-option[value][aria-disabled="false"]';
      await this.wait(() => this.dom.state(role), 'Missing enabled Subagent role');
      await this.dom.click(role);
    }
    return modes[label];
  }
  async chooseQuickLabel(label) {
    const selector = popup + ' .quick-option';
    let index;
    await this.wait(async () => (index = await this.browser.execute((selector, label) =>
      Array.from(document.querySelectorAll(selector)).findIndex(button =>
        button.getAttribute('aria-disabled') === 'false' && button.querySelector('.quick-option-label')?.textContent === label),
    selector, label)) >= 0, 'Quick Settings choice unavailable: ' + label);
    await this.clickQuickOption(index);
  }
  clickQuickOption(index) {
    return this.browser.execute((selector, index) => {
      const choice = document.querySelectorAll(selector)[index];
      if (!choice || choice.getAttribute('aria-disabled') === 'true') throw new Error('Quick Settings choice unavailable');
      choice.click();
    }, popup + ' .quick-option', index);
  }

  async selectProviderAccount(provider, account) {
    if (account?.agent_id !== provider) throw new TypeError('Account must be qualified by the requested Provider');
    const label = Object.keys(providers).find(name => providers[name] === provider);
    if ((await this.dom.state(trigger('provider')))?.text !== label) await this.edit('provider', label);
    const current = await this.field('account');
    if (current?.value?.agent_id === provider && current.value.profile_name === account.profile_name) return;
    const accounts = current?.options.filter(option => !option.disabled && option.value) ?? [];
    if (accounts.length && !accounts.some(option => option.value.agent_id === provider)) {
      throw new BlockedPrerequisite('Requested Provider is outside the current Hub account catalog');
    }
    await this.edit('account', account);
  }

  instructionState(surface) {
    return this.dom.state(instructionSelector(surface));
  }

  async draft(surface, text) {
    await this.wait(async () => {
      const state = await this.instructionState(surface);
      return state && !state.disabled && !state.readOnly;
    }, 'Instruction editor unavailable: ' + surface);
    await this.dom.changeValue(instructionSelector(surface), text);
  }

  // Enter submits the current draft, including supported slash commands and /run.
  // Control+Enter uses the application's IssueRun Brief action.
  submit(surface, { brief = false } = {}) {
    return this.dom.key(instructionSelector(surface), 'Enter', { code: 'Enter', ctrlKey: brief });
  }
}
