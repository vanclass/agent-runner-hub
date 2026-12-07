import { msg, useHubTranslation, type HubText } from './i18n';
import type { RunnerFailure } from './RunnerTabRestoration';
import type { RunnerStatusNotifications } from './RunnerStatusNotifications';

export function publishTermination(notifications: RunnerStatusNotifications, source: object,
  failure: Pick<RunnerFailure, 'exitCode' | 'output'>, diagnostic: HubText) {
  const reason = typeof diagnostic !== 'string' && diagnostic.key === 'lifecycle.exit'
    ? diagnostic.values?.diagnostic || diagnostic : diagnostic;
  return notifications.publish(source, {
    kind: 'termination',
    title: msg('lifecycle.currentTermination'),
    text: typeof reason === 'number' ? String(reason) : reason,
    status: failure.exitCode === null ? undefined : msg('lifecycle.terminationExitCode', { code: failure.exitCode }),
    tone: 'error',
    output: failure.output || undefined,
  });
}

export function RetainedTerminationOutput({ output }: { output: string }) {
  const { t } = useHubTranslation();
  return <section className="runner-failure-output" aria-label={t('lifecycle.terminationOutput')}>
    <pre tabIndex={0}>{output}</pre>
  </section>;
}
