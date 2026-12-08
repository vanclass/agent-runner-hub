import { useLayoutEffect, useRef, useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { selectFiles, selectFolder } from '../../.project-config/managed/web-app-desktop/io/nativeIO';
import { errorText, HubError, msg, type HubText } from './i18n';
import type { PathSelection } from './projectManagement';

type DialogSelection = Pick<PathSelection, 'kind' | 'initial_directory' | 'root_directory' | 'format' | 'runner_create_directory'>;
type PickResult = { path: string } | { path: null };

/** The consumer binds the current destination and owns any use of the selected path. */
export function useNativePathPicker(scope: unknown) {
  const generation = useRef(0);
  const alive = useRef(true);
  const picking = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<HubText>('');
  useLayoutEffect(() => {
    alive.current = true;
    return () => { alive.current = false; ++generation.current; };
  }, []);
  useLayoutEffect(() => invalidate(), [scope]);

  function invalidate() {
    ++generation.current;
    setError('');
  }

  async function pick(selection: DialogSelection, isCurrent: () => boolean): Promise<PickResult | undefined> {
    if (picking.current || !isCurrent()) return;
    const request = ++generation.current;
    const valid = () => alive.current && request === generation.current && isCurrent();
    picking.current = true;
    setPending(true);
    setError('');
    try {
      if (!isTauri()) throw new HubError(msg('location.nativeRequired'));
      // The dialog starts at the advertised root. Runner owns containment of the returned path.
      const directory = selection.root_directory || selection.initial_directory || undefined;
      const filters = selection.format ? [{ name: selection.format.toUpperCase(), extensions: [selection.format] }] : undefined;
      const path = selection.kind === 'directory'
        ? await selectFolder(directory, selection.runner_create_directory)
        : await selectFiles(false, filters, directory);
      if (valid()) return { path: typeof path === 'string' ? path : null };
    } catch (reason) {
      if (valid()) {
        setError(errorText(reason));
        return { path: null };
      }
    } finally {
      picking.current = false;
      if (alive.current) setPending(false);
    }
  }

  return { pick, pending, error, invalidate };
}
