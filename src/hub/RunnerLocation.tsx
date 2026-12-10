import { useHubTranslation, t, tr, errorText, type HubText } from './i18n';
import { useEffect, useRef, useState } from 'react';
import { persistRunnerLocation, resolveRunnerInstallation, type InstallationDraft, type RunnerInstallation } from './runnerInstallation';
import { DirectoryInput } from './DirectoryInput';

export type { RunnerInstallation } from './runnerInstallation';

export function RunnerLocation({ installation, onChange, draft, onCancel }: {
  installation: RunnerInstallation | null; onChange: (installation: RunnerInstallation) => void;
  draft?: InstallationDraft;
  onCancel?: () => void;
}) {
  useHubTranslation();
  const [location, setLocation] = useState(installation?.root ?? draft?.location ?? '');
  const generation = useRef(0);
  const locationRef = useRef(location);
  locationRef.current = location;
  useEffect(() => () => { ++generation.current; }, []);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<HubText>(draft?.error ?? '');
  async function verify() {
    const request = ++generation.current;
    setPending(true); setError('');
    try {
      const result = await resolveRunnerInstallation(location);
      if (generation.current !== request) return;
      await persistRunnerLocation(result);
      if (generation.current === request) setLocation(result.root);
      onChange(result);
    } catch (reason) { if (generation.current === request) setError(errorText(reason)); }
    finally { if (generation.current === request) setPending(false); }
  }
  return <form className="runner-location" aria-label={t('location.installation')} aria-busy={pending}
    onSubmit={event => { event.preventDefault(); if (!pending && location.trim()) void verify(); }}>
    <DirectoryInput label={t('location.label')} value={location} disabled={pending}
      isCurrent={() => locationRef.current === location && !pending}
      placeholder={t('location.placeholder')} onChange={value => { ++generation.current; setLocation(value); setError(''); }} />
    <p className="installation-help">{t('location.help')}</p>
    {pending && <p role="status">{t('location.verifying')}</p>}
    {installation?.root === location && !pending && <p className="installation-success" role="status">{t('location.verified')}</p>}
    {error && <p role="alert">{tr(error)}</p>}
    {onCancel && <button className="installation-cancel" type="button" onClick={onCancel}>{t('menu.cancel')}</button>}
    <button className="installation-verify" type="submit" data-hub-primary={onCancel ? '' : undefined}
      disabled={pending || !location.trim()}>
      {t(pending ? 'location.verifying' : draft ? 'setup.start' : 'location.verify')}
    </button>
  </form>;
}
