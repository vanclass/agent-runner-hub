import { useCallback, useRef, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { ConfirmationDialog } from './ConfirmationDialog';
import { errorText, HubError, msg, t, useHubTranslation } from './i18n';
import type { RunnerRemovalTarget } from './model';

type Decision = {
  exports: boolean;
  targets: RunnerRemovalTarget[];
  resolve: (approved: boolean) => void;
  reject: (error: unknown) => void;
};

export function useHubExitConfirmation(getTargets: () => RunnerRemovalTarget[]) {
  useHubTranslation();
  const [decision, setDecision] = useState<Decision>();
  const pending = useRef<Decision>();

  const confirmExit = useCallback(async (signal: AbortSignal, exports = false) => {
    const targets = exports ? [] : getTargets();
    if (!exports && !targets.length) return true;
    const window = getCurrentWindow();
    try {
      const wasHidden = !await window.isVisible();
      const wasMinimized = await window.isMinimized();
      if (signal.aborted) return false;
      if (wasHidden) await window.show();
      if (wasMinimized) await window.unminimize();
      await window.setFocus();
      if (!await window.isVisible()) throw new Error(t('hubExit.windowHidden'));
      if (signal.aborted) return false;
      const abort = () => pending.current?.resolve(false);
      signal.addEventListener('abort', abort, { once: true });
      const approved = await new Promise<boolean>((resolve, reject) => {
        const request = { targets, resolve, reject, exports };
        pending.current = request;
        setDecision(request);
      }).finally(() => signal.removeEventListener('abort', abort));
      if (!approved && !signal.aborted) {
        if (wasMinimized) await window.minimize();
        if (wasHidden) await window.hide();
      }
      return approved;
    } catch (error) {
      // Keep the Hub reachable if presentation or visibility restoration fails.
      try { await window.show(); } catch { /* The native Open Hub action remains available. */ }
      throw new HubError(msg('hubExit.presentationFailed', { detail: errorText(error) }));
    } finally {
      pending.current = undefined;
      if (!signal.aborted) setDecision(undefined);
    }
  }, [getTargets]);
  const presentationFailed = useCallback((error: unknown) => pending.current?.reject(error), []);

  const dialog = decision && <ConfirmationDialog title={t('hubExit.title')}
    describedBy="hub-exit-consequence hub-exit-targets"
    cancelLabel={t(decision.exports ? 'videoEditor.cancelExit' : 'hubExit.cancel')}
    confirmLabel={t(decision.exports ? 'videoEditor.exitAfter' : 'hubExit.confirm')}
    onCancel={() => decision.resolve(false)} onConfirm={() => decision.resolve(true)}
    onPresentationError={presentationFailed}
    description={<>
      <p id="hub-exit-consequence">{t(decision.exports ? 'videoEditor.exitPrompt' : 'hubExit.consequence')}</p>
      <dl id="hub-exit-targets" className="tab-close-target">
        {decision.targets.map(({ id, name, risk }) => <div key={id}>
          <dt>{name}</dt><dd>{t(risk === 'active' ? 'hubExit.active' : 'hubExit.unknown')}</dd>
        </div>)}
      </dl>
    </>} />;
  return { confirmExit, dialog };
}
