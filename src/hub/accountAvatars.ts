import { RunnerOptionCatalogs } from './RunnerOptionCatalogs';
import type { ConfigAccount } from './runnerConfigContract';

export type AccountAvatarIdentity = ConfigAccount & { installationRoot: string };

export const accountAvatarPalette = Object.freeze([
  '#078E9C', '#356BC4', '#7755B5', '#C24C72', '#BC5540', '#B77920',
  '#35804C', '#596574', '#32363F', '#E5B94C', '#A7C9EE', '#E8ADC6',
] as const);

export const accountAvatarIconIds = Object.freeze([
  'user', 'cat', 'dog', 'bird', 'rabbit', 'fish', 'bot', 'ghost', 'star',
  'moon', 'zap', 'flame', 'gem', 'heart', 'crown', 'rocket', 'gamepad-2', 'coffee',
] as const);

export type AccountAvatarIconId = typeof accountAvatarIconIds[number];
export type AccountAvatarContent = { kind: 'text'; text: string } | { kind: 'icon'; iconId: AccountAvatarIconId };
export type AccountAvatarAppearance = { backgroundColor?: string; content?: AccountAvatarContent };

export function accountAvatarKey({ installationRoot, agent_id, profile_name }: AccountAvatarIdentity): string {
  return JSON.stringify([RunnerOptionCatalogs.rootKey(installationRoot), agent_id, profile_name]);
}

export function isAccountAvatarKey(key: string): boolean {
  let tuple: unknown;
  try { tuple = JSON.parse(key); } catch { return false; }
  if (!Array.isArray(tuple) || tuple.length !== 3) return false;
  const [installationRoot, agent_id, profile_name] = tuple;
  // The normalized POSIX filesystem root is empty, and a Windows drive root loses its slash.
  return typeof installationRoot === 'string' && /^(?:[a-z]:(?:\/|$)|\/|$)/.test(installationRoot)
    && !/[\u0000-\u001f\u007f]/.test(installationRoot)
    && validIdentityPart(agent_id) && validIdentityPart(profile_name)
    && accountAvatarKey({ installationRoot, agent_id, profile_name }) === key;
}

function validIdentityPart(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim() && !/[\u0000-\u001f\u007f]/.test(value);
}

function avatarColorIndex(key: string): number {
  // FNV-1a 32 over UTF-8 bytes, interpreted as unsigned before palette indexing.
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(key)) hash = Math.imul(hash ^ byte, 0x01000193);
  return (hash >>> 0) % accountAvatarPalette.length;
}

export function resolveAccountAvatar(
  identity: AccountAvatarIdentity, appearance?: AccountAvatarAppearance,
): Required<AccountAvatarAppearance> {
  return {
    backgroundColor: appearance?.backgroundColor ?? accountAvatarPalette[avatarColorIndex(accountAvatarKey(identity))],
    content: appearance?.content ?? { kind: 'text', text: identity.profile_name[Symbol.iterator]().next().value ?? '' },
  };
}

function hasOnlyFields(value: unknown, fields: string[]): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).every(key => fields.includes(key));
}

function projectContent(value: unknown): AccountAvatarContent | undefined {
  if (hasOnlyFields(value, ['kind', 'text']) && value.kind === 'text'
    && typeof value.text === 'string' && /^[^\uD800-\uDFFF]{1,2}$/u.test(value.text)) {
    return { kind: 'text', text: value.text };
  }
  if (hasOnlyFields(value, ['kind', 'iconId']) && value.kind === 'icon') {
    const iconId = accountAvatarIconIds.find(id => id === value.iconId);
    if (iconId) return { kind: 'icon', iconId };
  }
}

export function projectAccountAvatar(value: unknown): AccountAvatarAppearance | undefined {
  if (!hasOnlyFields(value, ['backgroundColor', 'content'])) return;
  const appearance: AccountAvatarAppearance = {};
  if (value.backgroundColor !== undefined) {
    if (typeof value.backgroundColor !== 'string' || !/^#[\da-f]{6}$/i.test(value.backgroundColor)) return;
    appearance.backgroundColor = value.backgroundColor;
  }
  if (value.content !== undefined) {
    const content = projectContent(value.content);
    if (!content) return;
    appearance.content = content;
  }
  return appearance;
}
