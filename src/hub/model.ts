import type { HubText, MessageKey } from './i18n';
import type { AccountAvatarIdentity } from './accountAvatars';
import type { SessionProvider } from './runnerConfigContract';
import type { IssueRunActivityGroups, RunnerActivity } from './runnerControl';

export type SidebarActivity = RunnerActivity | 'starting' | 'failed' | 'recovery';
export type RunnerRemovalRisk = 'settled' | 'active' | 'unknown';
export type RunnerRemovalTarget = { id: string; name: string; risk: Exclude<RunnerRemovalRisk, 'settled'> };

export type RunnerView = {
  readonly id: string;
  readonly createdOrder: number;
  readonly name: string;
  readonly productLabel?: string;
  readonly provider?: SessionProvider;
  readonly accountIdentity?: AccountAvatarIdentity;
  readonly status: 'idle' | 'running' | 'attention' | 'disconnected' | 'starting' | 'exited' | 'failed';
  readonly canSubmit?: boolean;
  readonly exitCode?: number | null;
  readonly detail?: HubText;
  readonly draft?: string;
  readonly submitting?: boolean;
  readonly activity?: SidebarActivity;
  readonly settlementActivity?: MessageKey;
  readonly freshWorkBlock?: string;
  readonly synchronizing?: boolean;
  readonly issueRunActivityGroups?: IssueRunActivityGroups;
  readonly removalRisk?: RunnerRemovalRisk;
  readonly unreadCompletion?: boolean;
  readonly requestKinds?: readonly import('./runModeLabel').RequestKind[];
  readonly closing?: boolean;
};
