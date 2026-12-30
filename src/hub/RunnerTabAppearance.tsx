import type { ReactNode } from 'react';
import { t } from './i18n';
import { requestLabel } from './runModeLabel';
import type { RunnerView, SidebarActivity } from './model';
import type { IssueRunActivityGroups } from './runnerControl';
import { ProviderIcon } from './ProviderIcon';

export type RunnerTabAppearance = Pick<RunnerView, 'provider' | 'name' | 'productLabel' | 'activity' | 'issueRunActivityGroups'
  | 'requestKinds' | 'unreadCompletion' | 'synchronizing' | 'freshWorkBlock'>;

type MarkerState = SidebarActivity | 'synchronizing';
const statusLabel = (state: Exclude<MarkerState, 'mixed'>) => t(({ idle: 'tabs.states.idle', running: 'tabs.states.running',
  attention: 'tabs.states.attention', failed: 'tabs.states.failed', starting: 'status.starting',
  recovery: 'tabs.states.recovery',
  stopped: 'tabs.states.stopped',
  stopping: 'tabs.states.stopping',
  suspended: 'tabs.states.suspended', unknown: 'tabs.states.unknown', synchronizing: 'tabs.states.synchronizing' } as const)[state]);
export function StatusMarker({ state: activity, label, groups, tooltip = false, description }: {
  state: MarkerState; label?: string; groups?: IssueRunActivityGroups; tooltip?: boolean; description?: string;
}) {
  const mixedGroups = activity === 'mixed' ? groups : undefined;
  const state = activity === 'mixed' && !mixedGroups ? 'unknown' : activity;
  const name = activity === 'mixed'
    ? mixedGroups ? t('tabs.states.mixed', { active: mixedGroups.active, suspended: mixedGroups.suspended })
      : statusLabel('unknown')
    : label ?? statusLabel(activity);
  return <span className={`status-dot ${state}`} role="img" aria-label={name} aria-description={description}
    title={description ? `${name}\n${description}` : tooltip || mixedGroups ? name : undefined}>
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="9" />
      {state === 'stopped' && <rect x="9" y="9" width="6" height="6" fill="currentColor" />}
      {state === 'idle' && <circle cx="12" cy="12" r="2" fill="currentColor" stroke="none" />}
      {state === 'running' && <path d="m10 8 6 4-6 4Z" />}
      {state === 'attention' && <path d="M12 7v6m0 4h.01" />}
      {state === 'suspended' && <path d="M10 8v8m4-8v8" />}
      {state === 'recovery' && <path d="M8 12a4 4 0 1 1 1 3M8 8v4h4" />}
      {state === 'mixed' && <path d="m7 9 5 3-5 3Z M14.5 9v6m2.5-6v6" />}
      {state === 'failed' && <path d="m9 9 6 6m0-6-6 6" />}
      {state === 'unknown' && <path d="M9.5 9a2.5 2.5 0 0 1 5 0c0 2-2.5 2-2.5 4m0 4h.01" />}
      {state === 'synchronizing' && <path d="M8 10a4.5 4.5 0 0 1 7.5-1.5L17 10m0-3v3h-3m2 4a4.5 4.5 0 0 1-7.5 1.5L7 14m0 3v-3h3" />}
      {(state === 'starting' || state === 'stopping') && <g className="starting-dots" fill="currentColor" stroke="none">
        <circle cx="7" cy="12" r="1.25" />
        <circle cx="12" cy="12" r="1.25" />
        <circle cx="17" cy="12" r="1.25" />
      </g>}
    </svg>
  </span>;
}

export function RunnerTabMarker({ runner }: { runner: RunnerTabAppearance }) {
  const request = runner.requestKinds && requestLabel(runner.requestKinds);
  const browser = runner.requestKinds?.includes('browser_authentication');
  return <StatusMarker state={runner.synchronizing ? 'synchronizing' : runner.activity ?? 'unknown'}
    groups={runner.issueRunActivityGroups} tooltip={runner.synchronizing
      || runner.activity === 'recovery' || runner.activity === 'suspended' || runner.activity === 'stopped'}
    description={browser ? t('notificationSounds.userRequest') : request || runner.freshWorkBlock || undefined}
    label={browser ? request : request ? t('tabs.states.userAction') : undefined} />;
}

export function RunnerTabContent({ runner, avatar, context }: { runner: RunnerTabAppearance; avatar?: ReactNode; context?: string }) {
  return <>
    <ProviderIcon provider={runner.provider} />
    {avatar}
    <RunnerTabMarker runner={runner} />
    <span className="runner-name">{context && context + ' · '}{runner.name}</span>
    {runner.unreadCompletion && <span className="unread-completion" role="img" aria-label={t('tabs.unread')}>●</span>}
  </>;
}
