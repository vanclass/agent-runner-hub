import { useId, useState } from 'react';
import { useHubTranslation } from './i18n';
import type { RunnerRestarts } from './RunnerRestarts';

type RestartSnapshot = RunnerRestarts['snapshot'];

const statusLabels = {
  restarted: 'restart.status.restarted',
  'context-restored': 'restart.status.context-restored',
  'mode-restored': 'restart.status.mode-restored',
  pending: 'restart.status.pending',
  running: 'restart.status.running',
  removed: 'restart.status.removed',
  failed: 'restart.status.failed',
  'restoration-failed': 'restart.status.restoration-failed',
  'restoration-uncertain': 'restart.status.restoration-uncertain',
} as const;

export function RestartProgress({ snapshot, failed, onDismiss }: {
  snapshot: RestartSnapshot; failed: number; onDismiss: () => void;
}) {
  const { t, tr } = useHubTranslation();
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const panelId = useId();
  const open = hovered || focused;
  const processed = snapshot.total - snapshot.pending - snapshot.running;
  const settled = processed === snapshot.total;
  const completed = snapshot.restarted + snapshot.contextRestored + snapshot.modeRestored;
  const label = t('restart.compact', { processed, total: snapshot.total });

  return <div className="restart-progress" onPointerEnter={() => setHovered(true)}
    onPointerLeave={() => setHovered(false)} onFocus={() => setFocused(true)}
    onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
    }}>
    <button type="button" className="restart-progress-trigger" aria-expanded={open} aria-controls={panelId}
      data-failed={failed > 0}>
      <span aria-live="polite">{label}{failed > 0 && ' · ' + t('restart.failureCount', { failed })}</span>
      <progress max={snapshot.total} value={processed} aria-label={label} />
    </button>
    <section id={panelId} className="restart-progress-panel" aria-label={label} tabIndex={0} hidden={!open}>
      <p>{t('restart.progress', {
        restarted: completed, running: snapshot.running, pending: snapshot.pending, failed, removed: snapshot.removed,
      })}</p>
      {snapshot.pending > 0 && <p>{t('restart.pending')}</p>}
      <ul>
        {snapshot.items.map((item, index) => <li key={index} data-status={item.status}>
          <strong>{item.name}</strong> · {t(statusLabels[item.status])}
          {item.detail !== undefined && <p>{tr(item.detail)}</p>}
        </li>)}
      </ul>
      {settled && failed > 0 && <button type="button" onClick={onDismiss}>{t('restart.dismiss')}</button>}
    </section>
  </div>;
}
