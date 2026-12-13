import type { TrackedAccount } from './HubAccountUsage';
import { sameInstallation } from './runnerConfigContract';

type AccountIdentity = [installationRoot: string, profile: string];
export type UsageOrder = { provider: string; accounts: AccountIdentity[] }[];

export function validUsageOrder(value: unknown): value is UsageOrder {
  return Array.isArray(value) && value.every(group => group && typeof group.provider === 'string'
    && Object.keys(group).length === 2 && Array.isArray(group.accounts)
    && group.accounts.every((pair: unknown) => Array.isArray(pair) && pair.length === 2
      && pair.every(part => typeof part === 'string')));
}

function matches([root, profile]: AccountIdentity, account: TrackedAccount) {
  return profile === account.profile_name && sameInstallation(root, account.installationRoot);
}

export function usagePresentation(accounts: readonly TrackedAccount[], saved: UsageOrder = []) {
  const order = saved.map(group => ({ provider: group.provider, accounts: [...group.accounts] }));
  const visible = new Map<AccountIdentity, TrackedAccount>();
  for (const account of accounts) {
    const provider = account.agent_id;
    let group = order.find(item => item.provider === provider);
    if (!group) {
      group = { provider, accounts: [] };
      order.push(group);
    }
    let identity = group.accounts.find(pair => matches(pair, account));
    if (!identity) {
      identity = [account.installationRoot, account.profile_name];
      group.accounts.push(identity);
    }
    visible.set(identity, account);
  }

  const groups: [string, TrackedAccount[]][] = [];
  for (const group of order) {
    const rows = group.accounts.flatMap(pair => visible.get(pair) ?? []);
    if (rows.length) groups.push([group.provider, rows]);
  }

  // Refill only visible slots. Absent accounts and Providers retain their positions.
  function move(provider: string | undefined, from: number, to: number): UsageOrder {
    if (provider === undefined) return reorder(order, group => group.accounts.some(pair => visible.has(pair)), from, to);
    return order.map(group => group.provider !== provider ? group : {
      provider, accounts: reorder(group.accounts, pair => visible.has(pair), from, to),
    });
  }
  return { groups, move };
}

function reorder<T>(all: T[], visible: (item: T) => boolean, from: number, to: number) {
  const items = all.filter(visible);
  items.splice(to, 0, ...items.splice(from, 1));
  let index = 0;
  return all.map(item => visible(item) ? items[index++] : item);
}
