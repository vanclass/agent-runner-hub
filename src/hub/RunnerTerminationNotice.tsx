import { msg, useHubTranslation, type HubText } from './i18n';
import type { RunnerFailure } from './RunnerTabRestoration';
import type { RunnerStatusNotifications } from './RunnerStatusNotifications';

export function publishTermination(notifications: RunnerStatusNotifications, source: object, failure: RunnerFailure,
  diagnostic: HubText, previous: boolean, launch: boolean) {
  const reason = typeof diagnostic !== 'string' && diagnostic.key === 'lifecycle.exit'
    ? diagnostic.values?.diagnostic || diagnostic : diagnostic;
  notifications.publish(source, {
    title: launch ? undefined : msg(previous ? 'lifecycle.previousTermination' : 'lifecycle.currentTermination'),
    text: typeof reason === 'number' ? String(reason) : reason,
    status: failure.exitCode === null ? undefined : msg('lifecycle.terminationExitCode', { code: failure.exitCode }),
    tone: previous ? 'previous' : 'error',
    content: failure.output && <RetainedTerminationOutput output={failure.output} />,
  });
}

function RetainedTerminationOutput({ output }: { output: string }) {
  const { t } = useHubTranslation();
  return <section className="runner-failure-output" aria-label={t('lifecycle.terminationOutput')}>
    <pre tabIndex={0}>{output}</pre>
  </section>;
}
