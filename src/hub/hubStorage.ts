import { checkpoint, retained } from './hubAttachment';

type HubStorage = Pick<Storage, 'getItem' | 'setItem'>;

function memoryStorage(): HubStorage {
  return {
    getItem: key => retained<string>('storage:' + key) ?? null,
    setItem: (key, value) => { void checkpoint('storage:' + key, value); },
  };
}

// Native startup sets this before any script runs in a transient webview.
// Access the persistent store lazily so callers retain their storage-error handling.
export const transientHub = (window as Window & { __HUB_TRANSIENT__?: true }).__HUB_TRANSIENT__ === true;
export const hubStorage: HubStorage = transientHub ? memoryStorage() : {
  getItem: key => localStorage.getItem(key),
  setItem: (key, value) => localStorage.setItem(key, value),
};

export function discardLegacyAccountUsage() {
  if (transientHub) return;
  try {
    localStorage.removeItem('agent-runner-hub.account-usage.v1');
  } catch { /* Live usage is independent of legacy storage cleanup. */ }
}
