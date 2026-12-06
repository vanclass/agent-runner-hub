import { invoke, isTauri } from '@tauri-apps/api/core';
import { transientHub } from './hubStorage';
import { errorText, HubError, msg, type MessageKey } from './i18n';

export type RunnerInstallation = { root: string; python: string };
const launchReasons = {
  'missing-installation': 'lifecycle.missingInstallation',
  'installation-unavailable': 'lifecycle.installationUnavailable',
  'permission': 'lifecycle.permission',
  'invalid-installation': 'lifecycle.invalidInstallation',
  'managed-python': 'lifecycle.managedPython',
  'process-launch': 'lifecycle.processLaunch',
} as const satisfies Record<string, MessageKey>;

export function launchFailure(location: string, reason: unknown, verifying = false) {
  const code = reason && typeof reason === 'object' && 'code' in reason && 'detail' in reason
    && typeof reason.code === 'string' && typeof reason.detail === 'string' ? reason.code : '';
  const notCreated = Object.hasOwn(launchReasons, code);
  const cause = verifying && ['missing-installation', 'invalid-installation'].includes(code)
    ? msg('lifecycle.chooseInstallation') : notCreated ? msg(launchReasons[code as keyof typeof launchReasons])
      : verifying ? msg('lifecycle.installationUnavailable') : '';
  return { notCreated, detail: msg(verifying ? 'lifecycle.verifyInstallation'
    : notCreated ? 'lifecycle.launch' : 'lifecycle.launchUnknown', {
    location, cause: !verifying && code === 'process-launch' ? '' : cause, code, diagnostic: errorText(reason),
  }) };
}
const legacyKey = 'agent-runner-hub.installation';

export type InstallationDraft = { location: string; error: ReturnType<typeof errorText> };

export async function loadRunnerInstallation(): Promise<{ installation: RunnerInstallation } | InstallationDraft> {
  let location = '';
  try {
    const saved = isTauri() ? await invoke<string | null>('runner_location_read') : null;
    const migrate = saved === null && !transientHub;
    location = saved ?? (migrate ? localStorage.getItem(legacyKey) ?? '' : '');
    if (!location.trim()) return { location, error: '' };
    const installation = await resolveRunnerInstallation(location);
    if (migrate) await persistRunnerLocation(installation, true);
    return { installation };
  } catch (reason) {
    return { location, error: errorText(reason) };
  }
}
const resolving = new Map<string, Promise<RunnerInstallation>>();

export async function resolveRunnerInstallation(location: string) {
  if (!isTauri()) throw new HubError(msg('location.nativeRequired'));
  const key = location.trim();
  const pending = resolving.get(key);
  if (pending) return pending;
  const request = invoke<RunnerInstallation>('runner_resolve', { location: key })
    .catch(reason => { throw new HubError(launchFailure(key, reason, true).detail); })
    .finally(() => resolving.delete(key));
  resolving.set(key, request);
  return request;
}

export async function persistRunnerLocation(installation: RunnerInstallation, migrate = false) {
  if (transientHub) return;
  try {
    await invoke('runner_location_save', { location: installation.root, migrate });
  } catch (reason) {
    throw new HubError(launchFailure(installation.root, reason, true).detail);
  }
  try { localStorage.removeItem(legacyKey); } catch { /* The shared location is already canonical. */ }
}
