import { useState, type ReactNode } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { writeText } from '@tauri-apps/plugin-clipboard-manager';
import { HubDialog } from './HubDialog';
import { useHubTranslation } from './i18n';
import type { RunnerRestarts } from './RunnerRestarts';
import type { SidebarGroupRegistration } from './SidebarGroup';
import './restartProgress.css';

type RestartSnapshot = RunnerRestarts['snapshot'];
type RestartItem = RestartSnapshot['items'][number];
type Selection = {
  index: number;
  opener: HTMLButtonElement;
  restoreFocus: (groupRemains: boolean) => void;
};
type Presentation = { batch: number; dismissed: ReadonlySet<number>; selection?: Selection };

const problemLabels = {
  failed: 'restart.status.failed',
  'restoration-failed': 'restart.status.restoration-failed',
  'restoration-uncertain': 'restart.status.restoration-uncertain',
} as const;

function isProblem(status: RestartItem['status']): status is keyof typeof problemLabels {
  return status === 'failed' || status === 'restoration-failed' || status === 'restoration-uncertain';
}

export function useRestartProgress(snapshot: RestartSnapshot): {
  group: SidebarGroupRegistration | null; dialog: ReactNode;
} {
  const { t } = useHubTranslation();
  const [presentation, setPresentation] = useState<Presentation>(() => ({ batch: snapshot.batch, dismissed: new Set() }));
  if (presentation.batch !== snapshot.batch) {
    setPresentation({ batch: snapshot.batch, dismissed: new Set() });
    return { group: null, dialog: null };
  }

  const { dismissed, selection } = presentation;
  const processed = snapshot.total - snapshot.pending - snapshot.running;
  const active = processed < snapshot.total;
  const outstanding = snapshot.items.map((item, index) => ({ item, index }));
  const problems = outstanding.filter(({ item, index }) => isProblem(item.status) && !dismissed.has(index));
  const problemCount = problems.length;
  if (!active && !problemCount) return { group: null, dialog: null };
  const label = t('restart.compact', { processed, total: snapshot.total });

  const group: SidebarGroupRegistration = {
    id: 'restart',
    title: t('restart.title'),
    persistentSummary: <div className="restart-summary">
      <div aria-live="polite">
        <span>{label}</span>
        {problemCount > 0 && <span className="restart-problems">{t('restart.problemCount', { count: problemCount })}</span>}
      </div>
      <progress max={snapshot.total} value={processed} aria-label={label} />
    </div>,
    content: ({ restoreFocus }) => <div className="restart-items">
      {([
        ['running', 'restart.restarting'],
        ['pending', 'restart.pending'],
        ['failed', problemLabels.failed],
        ['restoration-failed', problemLabels['restoration-failed']],
        ['restoration-uncertain', problemLabels['restoration-uncertain']],
      ] as const).map(([status, heading]) => {
        const problem = isProblem(status);
        const items = (problem ? problems : outstanding).filter(({ item }) => item.status === status);
        return items.length > 0 && <section key={status}>
          <h3>{problem ? `${t(heading)} (${items.length})` : t(heading, { count: items.length })}</h3>
          <ul>{items.map(({ item, index }) => <li key={index} data-status={item.status}>
            <span className="restart-runner" title={item.name}>{item.name}</span>
            {problem && <button type="button" aria-haspopup="dialog" aria-description={t(heading)} onClick={event =>
              setPresentation({ ...presentation, selection: { index, opener: event.currentTarget, restoreFocus } })
            }>{t('restart.viewLog')}</button>}
          </li>)}</ul>
        </section>;
      })}
    </div>,
  };

  function closeDetail(remove: boolean) {
    if (!selection) return;
    setPresentation({
      batch: presentation.batch,
      dismissed: remove ? new Set([...dismissed, selection.index]) : dismissed,
    });
    requestAnimationFrame(() => {
      if (!remove && selection.opener.isConnected) selection.opener.focus({ preventScroll: true });
      else selection.restoreFocus(!remove || active || problemCount > 1);
    });
  }

  const dialog = selection && <RestartDetail item={snapshot.items[selection.index]}
    onClose={() => closeDetail(false)} onRemove={() => closeDetail(true)} />;
  return { group, dialog };
}

function RestartDetail({ item, onClose, onRemove }: {
  item: RestartItem; onClose: () => void; onRemove: () => void;
}) {
  const { t, tr } = useHubTranslation();
  const [copy, setCopy] = useState<'ok' | 'failed'>();
  if (!isProblem(item.status)) return null;
  const detail = item.detail === undefined ? '' : tr(item.detail);
  return <HubDialog className="restart-detail" title={item.name}
    description={t(problemLabels[item.status])} onClose={onClose}>
    <pre tabIndex={0}>{detail}</pre>
    <div className="restart-detail-actions">
      <button type="button" onClick={async () => {
        try {
          if (isTauri()) await writeText(detail);
          else await navigator.clipboard.writeText(detail);
          setCopy('ok');
        } catch { setCopy('failed'); }
      }}>{t('restart.copy')}</button>
      <button type="button" onClick={onRemove}>{t('restart.remove')}</button>
    </div>
    {copy && <p role="status">{t(copy === 'ok' ? 'restart.copied' : 'preview.copyFailed')}</p>}
  </HubDialog>;
}
