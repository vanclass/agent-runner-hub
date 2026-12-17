import { invoke } from '@tauri-apps/api/core';
import { useLayoutEffect, useRef, useState } from 'react';
import { t } from './i18n';

type State =
  | { phase: 'loading' }
  | { phase: 'ready'; value: string }
  | { phase: 'saving'; value: string }
  | { phase: 'failed'; value?: string; cause: unknown };

function message(cause: unknown) {
  switch (cause) {
    case 'invalid': return t('preferences.poolInvalid');
    case 'legacy': return t('preferences.poolLegacy');
    case 'permission': return t('preferences.poolPermission');
    case 'input': return t('preferences.invalidSandboxCount');
    case 'unconfirmed': return t('preferences.poolUnconfirmed');
    default: return t('preferences.poolStorage');
  }
}

export function useUnitySandboxCount(visible: boolean, editing: boolean, onSaved: () => void) {
  const [state, setState] = useState<State>({ phase: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const reading = useRef<Promise<string>>();
  const returning = useRef(false);
  useLayoutEffect(() => {
    if (!visible) {
      setState({ phase: 'loading' });
      returning.current = false;
      return;
    }
    if (!editing && returning.current) {
      returning.current = false;
      return;
    }
    returning.current = editing;
    let active = true;
    setState({ phase: 'loading' });
    reading.current ??= invoke<string>('unity_sandbox_count').finally(() => { reading.current = undefined; });
    reading.current.then(
      value => { if (active) setState({ phase: 'ready', value }); },
      cause => { if (active) setState({ phase: 'failed', cause }); },
    );
    return () => { active = false; };
  }, [visible, editing, attempt]);

  const value = state.phase === 'loading' ? undefined : state.value;
  async function apply(count: string) {
    if (value === undefined || state.phase === 'saving') return;
    setState({ phase: 'saving', value });
    try {
      const saved = await invoke<string>('save_unity_sandbox_count', { count });
      if (saved !== count) throw 'unconfirmed';
      setState({ phase: 'ready', value: saved });
      onSaved();
    } catch (cause) {
      setState({ phase: 'failed', value, cause });
    }
  }
  return {
    value, saving: state.phase === 'saving', apply, retry: () => setAttempt(n => n + 1),
    error: state.phase === 'failed' ? message(state.cause) : undefined,
    pending: state.phase === 'loading' ? t('preferences.poolLoading')
      : state.phase === 'saving' ? t('preferences.poolSaving') : undefined,
  };
}
