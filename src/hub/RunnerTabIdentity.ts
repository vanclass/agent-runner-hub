import { accountAvatarKey, isAccountAvatarKey } from './accountAvatars';
import type { RunnerView } from './model';
import { isSessionProvider } from './runnerConfigContract';
import { observedSettings } from './runnerConfigDefaults';
import type { ControlSnapshot } from './runnerControl';

export class RunnerTabIdentity {
  private tabId?: string;
  private sessionId?: string | null;
  private serial?: number;
  display: Pick<RunnerView, 'provider' | 'accountIdentity'> = {};

  observe(tabId: string | undefined, installationRoot: string, snapshot: ControlSnapshot) {
    const { runnerSessionId, observationSerial, observation } = snapshot;
    if (tabId !== this.tabId || runnerSessionId !== this.sessionId) {
      this.tabId = tabId;
      this.sessionId = runnerSessionId;
      this.serial = undefined;
      this.display = {};
    }
    if (!tabId || !runnerSessionId || !observationSerial || observationSerial === this.serial) return;
    this.serial = observationSerial;
    // Partial observations can confirm activity without supplying selection data.
    if (!observation) return;
    const agentId = observation.selection.agent_id;
    const provider = isSessionProvider(agentId) ? agentId : undefined;
    const account = observation.attention.account_setup_required ? undefined : observedSettings(observation).account;
    const identity = provider && account?.agent_id === provider && account.profile_name
      ? { ...account, installationRoot } : undefined;
    this.display = {
      provider,
      accountIdentity: identity && isAccountAvatarKey(accountAvatarKey(identity)) ? identity : undefined,
    };
  }
}
