import { t } from './i18n';
import type { DirectUserAction, IssueRunUserAction } from './runnerControl';

export type RequestKind = DirectUserAction['kind'] | IssueRunUserAction['requirements'][number]['kind'];

export function requestLabel(kinds: readonly RequestKind[]) {
  const labels = {
    browser_authentication: 'tabs.states.browser_authentication',
    clarification: 'tabs.states.clarification',
    approval: 'tabs.states.approval',
    discussion: 'tabs.states.discussion',
    human_request: 'tabs.states.human_request',
    dialogue: 'tabs.states.dialogue',
  } as const;
  return [...new Set(kinds)].map(kind => t(labels[kind])).join(' · ');
}

/** Display names only; Runner protocol and persisted mode IDs stay unchanged. */
export function runModeLabel(mode: string): string {
  switch (mode) {
    case 'pure-direct-run': return 'Pure Direct Run';
    case 'direct-run': return 'Direct Run';
    case 'task-run': return 'Task Run';
    case 'issue-run': return 'Issue Run';
    case 'design-run': return 'Design Run';
    case 'art-run': return 'Art Run';
    case 'language-run': return 'Language Run';
    case 'subagent-run': return 'Subagent Run';
    default: return mode;
  }
}
