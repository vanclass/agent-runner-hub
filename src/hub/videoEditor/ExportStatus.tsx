import { useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { HubModal } from '../HubModal';
import { useHubTranslation } from '../i18n';
import { ExportResult } from './ExportControls';
import { mediaIssue, nativeIssue, type Issue } from './mediaIssue';
import { videoEditorAvailable, type ExportMode, type MediaExport, type MediaReply } from './mediaService';
import './exportStatus.css';

const stateLabel = {
  queued: 'videoEditor.queued',
  running: 'videoEditor.running',
  completed: 'videoEditor.completed',
  failed: 'videoEditor.failed',
  canceled: 'videoEditor.canceled',
  uncertain: 'videoEditor.uncertain',
} as const;

type Job = {
  id: number;
  destination: string;
  mode: ExportMode;
  state: keyof typeof stateLabel;
  reply: MediaReply<MediaExport> | null;
  failure: unknown;
};
type Snapshot = { revision: number; jobs: Job[]; issue?: Issue };
let snapshot: Snapshot = { revision: -1, jobs: [] };
const observers = new Set<() => void>();
let stop: Promise<() => void> | undefined;

function command<T>(kind: string, job?: number) {
  return invoke<T>('video_editor', { id: '', action: { kind, job } });
}

async function refresh() {
  try {
    const next = await command<Snapshot>('exports');
    if (next.revision < snapshot.revision) return;
    snapshot = next;
  } catch (error) {
    snapshot = { ...snapshot, issue: nativeIssue(error) };
  }
  observers.forEach(update => update());
}

function subscribe(update: () => void) {
  if (!videoEditorAvailable()) return () => {};
  observers.add(update);
  if (!stop) {
    stop = listen('video-exports-changed', refresh);
    void stop.then(refresh, () => refresh());
  }
  return () => {
    observers.delete(update);
    if (!observers.size) {
      void stop?.then(unlisten => unlisten(), () => {});
      stop = undefined;
    }
  };
}

function Diagnostics({ issue }: { issue: Issue }) {
  const { tr } = useHubTranslation();
  return <div className="export-issue">{tr(issue.text)}
    {issue.diagnostics.map((item, index) => <div key={index}>
      <strong>{item.code}</strong> · {item.phase}
      {[item.path, item.detail, item.next_action].filter(Boolean).map((line, i) => <div key={i}>{line}</div>)}
    </div>)}
  </div>;
}

function problem(job: Job) {
  return job.failure ? nativeIssue(job.failure) : job.reply ? mediaIssue(job.reply) : undefined;
}

export function ExportStatus() {
  const { t } = useHubTranslation();
  const { jobs, issue } = useSyncExternalStore(subscribe, () => snapshot);
  const [open, setOpen] = useState(false);
  const [actionError, setActionError] = useState<Issue>();
  if (!jobs.length && !issue && !open) return null;
  const count = (state: Job['state']) => jobs.filter(job => job.state === state).length;
  const running = count('running');
  const queued = count('queued');
  const issues = jobs.filter(job => problem(job) || job.state === 'failed').length + Number(!!issue);
  const totals = t('videoEditor.totals', { completed: count('completed'), issues });
  const counts = t('videoEditor.counts', { running, queued });
  async function act(kind: 'cancel_export' | 'export_folder', id: number) {
    setActionError(undefined);
    try { await command(kind, id); }
    catch (error) { setActionError(nativeIssue(error)); }
    await refresh();
  }

  return <>
    <button type="button" className="export-status" data-running={running} data-queued={queued}
      title={totals} aria-haspopup="dialog" onClick={() => { setOpen(true); void refresh(); }}>
      <span aria-live="polite">{running || queued ? counts : t('videoEditor.exports') + ' · ' + totals}</span>
      {!!issues && (running || queued) > 0 && <strong> · ⚠ {issues}</strong>}
    </button>
    {open && createPortal(<HubModal className="hub-dialog export-list" aria-labelledby="export-list-title"
      onDismiss={() => { setOpen(false); setActionError(undefined); }}
      initialFocus={dialog => dialog.querySelector('button')?.focus()}>
      <button type="button" className="settings-close" aria-label={t('menu.close')} onClick={() => { setOpen(false); setActionError(undefined); }}>×</button>
      <h1 id="export-list-title">{t('videoEditor.exports')}</h1>
      <p role="status">{counts} · {totals}</p>
      {issue && <Diagnostics issue={issue} />}
      {actionError && <Diagnostics issue={actionError} />}
      {jobs.map(job => {
        const detail = problem(job);
        return <article key={job.id} data-state={job.state}>
          <header>
            <strong title={job.destination}>{job.destination.split(/[\\/]/).pop()}</strong>
            <span>{t(`videoEditor.${job.mode}`)} · {t(stateLabel[job.state])}</span>
            {job.state === 'queued' && <button onClick={() => void act('cancel_export', job.id)}>{t('videoEditor.cancelJob')}</button>}
            {job.state === 'completed' && <button onClick={() => void act('export_folder', job.id)}>{t('videoEditor.folder')}</button>}
          </header>
          {job.reply?.result?.published ? <ExportResult result={job.reply.result} /> : <div>{job.destination}</div>}
          {detail && <Diagnostics issue={detail} />}
        </article>;
      })}
    </HubModal>, document.querySelector('.hub') ?? document.body)}
  </>;
}
