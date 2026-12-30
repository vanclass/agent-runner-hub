import { accountAvatarKey, isAccountAvatarKey } from './accountAvatars';
import type { RunnerView } from './model';
import { isSessionProvider } from './runnerConfigContract';
import { designOperation, languageOperation } from './subjectLabels';
import { conceptIdentity } from './runnerRunContract';
import { observedSettings } from './runnerConfigDefaults';
import type { ControlSnapshot } from './runnerControl';

export class RunnerTabIdentity {
  private tabId?: string;
  private sessionId?: string | null;
  private serial?: number;
  private generation?: number;
  private connection?: number;
  display: Pick<RunnerView, 'provider' | 'accountIdentity' | 'productLabel'> = {};

  observe(tabId: string | undefined, installationRoot: string, snapshot: ControlSnapshot) {
    const { runnerSessionId, observationSerial, observation } = snapshot;
    if (tabId !== this.tabId || runnerSessionId !== this.sessionId
      || this.generation !== snapshot.features?.generation || this.connection !== snapshot.presentationGeneration) {
      this.generation = snapshot.features?.generation;
      this.connection = snapshot.presentationGeneration;
      this.tabId = tabId;
      this.sessionId = runnerSessionId;
      this.serial = undefined;
      this.display = {};
    }
    if (!tabId || !runnerSessionId || !observationSerial || observationSerial <= (this.serial ?? 0)) return;
    this.serial = observationSerial;
    // Partial observations can confirm activity without supplying selection data.
    if (!observation) return;
    const agentId = observation.selection.agent_id;
    const provider = isSessionProvider(agentId) ? agentId : undefined;
    const account = observation.attention.account_setup_required ? undefined : observedSettings(observation).account;
    const identity = provider && account?.agent_id === provider && account.profile_name
      ? { ...account, installationRoot } : undefined;
    const subject = observation.run_mode === 'design-run' ? observation.design_run
      : observation.run_mode === 'language-run' ? observation.language_run
      : observation.run_mode === 'art-run' ? observation.art_run : undefined;
    const binding = subject?.target;
    const language = observation.run_mode === 'language-run' ? observation.language_run : undefined;
    const context = binding?.product && binding.product_id && observation.target.binding_state === 'bound'
      && observation.target.owner === 'Project' && binding.project === observation.target.project
      ? [binding.product, subject?.domain, language?.concept?.subdomain,
        language ? language.concept?.name : conceptIdentity(observation.run_mode === 'design-run'
          ? observation.design_run : observation.art_run),
        language && language.concept?.id !== language.concept?.name && language.concept?.id].filter(Boolean).join(' · ') : undefined;
    const operation = subject?.operation;
    const operationLabel = language ? languageOperation : designOperation;
    this.display = {
      provider,
      get productLabel() {
        return context && [context, operationLabel(operation)].filter(Boolean).join(' · ');
      },
      accountIdentity: identity && isAccountAvatarKey(accountAvatarKey(identity)) ? identity : undefined,
    };
  }
}
