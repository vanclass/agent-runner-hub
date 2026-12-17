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
    case 'storage': return t('preferences.poolStorage');
    case 'unsafe_path': return t('preferences.poolUnsafePath');
    case 'profile_unavailable': return t('preferences.poolProfileUnavailable');
    case 'changed': return t('preferences.poolChanged');
    case 'unsupported': return t('preferences.poolUnsupported');
    default: return t('preferences.poolFailure');
  }
}

export function useUnitySandboxCount(root: string | undefined, editing: boolean, onSaved: () => void) {
  const [state, setState] = useState<State>({ phase: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const reading = useRef<{ root?: string; result: Promise<string> }>();
  const writing = useRef<Promise<string>>();
  const generation = useRef(0);
  const editorRoot = useRef<string>();

  useLayoutEffect(() => {
    const returning = !editing && editorRoot.current === root;
    editorRoot.current = editing ? root : undefined;
    if (!root) {
      if (reading.current) reading.current.root = undefined;
      setState({ phase: 'loading' });
      return;
    }
    if (returning && !reading.current) return;

    const current = generation.current;
    setState({ phase: 'loading' });
    async function load() {
      // Rejoin the Settings read on editor entry. After dismissal or an
      // installation change, wait for stale work without using its result.
      const previous = writing.current ?? (reading.current?.root !== root ? reading.current?.result : undefined);
      if (previous) {
        await previous.catch(() => undefined);
        if (generation.current !== current) return;
      }
      reading.current ??= {
        root,
        result: invoke<string>('unity_sandbox_count').finally(() => { reading.current = undefined; }),
      };
      try {
        const value = await reading.current.result;
        if (generation.current === current) setState({ phase: 'ready', value });
      } catch (cause) {
        if (generation.current === current) setState({ phase: 'failed', cause });
      }
    }
    void load();
    return () => { generation.current++; };
  }, [root, editing, attempt]);

  const value = state.phase === 'loading' ? undefined : state.value;
  async function apply(count: string) {
    if (value === undefined || writing.current || reading.current) return;
    const current = generation.current;
    setState({ phase: 'saving', value });
    try {
      writing.current = invoke<string>('save_unity_sandbox_count', { count });
      const saved = await writing.current;
      if (current !== generation.current) return;
      if (saved !== count) throw 'unconfirmed';
      setState({ phase: 'ready', value: saved });
      onSaved();
    } catch (cause) {
      if (current === generation.current) setState({ phase: 'failed', value, cause });
    } finally {
      writing.current = undefined;
    }
  }
  const retry = () => setAttempt(n => n + 1);
  const uncertain = state.phase === 'failed' && (state.cause === 'changed' || state.cause === 'unconfirmed');
  return {
    value, saving: state.phase === 'saving', apply, retry,
    refresh: value !== undefined && uncertain ? retry : undefined,
    error: state.phase === 'failed' ? message(state.cause) : undefined,
    pending: state.phase === 'loading' ? t('preferences.poolLoading')
      : state.phase === 'saving' ? t('preferences.poolSaving') : undefined,
  };
}
