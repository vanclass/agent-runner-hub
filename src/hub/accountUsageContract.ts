export const refreshUsage = 'account_usage.refresh';
export const listResetCredits = 'account_usage.reset_credits.list';
export const consumeResetCredit = 'account_usage.reset_credits.consume';

export type UsageOperation = typeof refreshUsage | typeof listResetCredits | typeof consumeResetCredit;
export type AccountIdentity = { agent_id: string; profile_name: string };
export type UsageRequest = { account: AccountIdentity } & (
  | { operation: typeof refreshUsage | typeof listResetCredits }
  | { operation: typeof consumeResetCredit; credit_id: string }
);

export type UsageCapability = {
  version: 1;
  operations: UsageOperation[];
  refresh_providers: string[];
  reset_credit_providers: string[];
};

export type ResetCredit = {
  credit_id: string;
  title: string;
  description: string;
  expires_at: number | null;
  expiry_unavailable: boolean;
};
export type ResetCreditList = { available_reset_credits: number; entries: ResetCredit[] };
export type CreditOutcome = 'reset' | 'alreadyRedeemed' | 'nothingToReset' | 'noCredit';
export type CreditResult = CreditOutcome | 'rejected' | 'failure' | 'unknown';
export type UsageReply = {
  observation?: unknown;
  reset_credits?: ResetCreditList | null;
  consume?: { sent: boolean; outcome_unknown: boolean; available: boolean; outcome: CreditOutcome | null; code?: string } | null;
  post_refresh?: { reset_credits: ResetCreditList | null; code?: string | null } | null;
};
