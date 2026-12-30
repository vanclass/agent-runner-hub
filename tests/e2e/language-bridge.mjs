import { configure, launchProduct, transport } from './runner-test-setup.mjs';

// Language and foreground replies stay with the caller's languageCall handler.
export async function languageBridge(page, features, recoveryContexts, specialistRecovery) {
  await transport(page, undefined, { auto: true, work: true, quick: true,
    extraTargetProjects: ['local'], languageFeatures: features, recoveryContexts, specialistRecovery });
  await configure(page);
  await page.evaluate(async () => {
    const { ActivityStore } = await import('/src/hub/runnerStructuredActivity.ts');
    const mount = ActivityStore.prototype.mount;
    ActivityStore.prototype.mount = function () {
      window.languageActivity = this;
      return mount.call(this);
    };
    const fixture = window.__nativeFixture, bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    const requests = new Map();
    bridge.invoke = async (command, args, ...rest) => {
      const session = fixture.sessions.get(args?.id);
      if (session && command === 'runner_refresh_observation' && session.control.observation.language_run) {
        const { observation } = await window.languageCall({ operation: 'observe' });
        session.control.observation.language_run = observation.language_run;
      }
      if (session && command === 'runner_feature') {
        const { feature, request } = args.request;
        if (['language','interaction'].includes(feature) || request.operation === 'work.submit') {
          const reply = await window.languageCall(request);
          const id = reply.request_id;
          const receipt = { id, feature, operation: request.operation, state: reply.status, phase: reply.phase,
            reply, code: reply.code, admission: 'queued' };
          requests.set(id, receipt);
          if (reply.original) Object.assign(requests.get(reply.original.request_id), { phase: 'completed',
            state: reply.original.status, reply: reply.original, code: reply.original.code });
          if (request.operation === 'language.bind' && reply.language_run) {
            session.feature.config.current.run_mode = 'language-run';
            session.control.observation.language_run = reply.language_run;
          } else if (request.operation === 'language.leave') {
            session.feature.config.current.run_mode = reply.run_mode;
            delete session.control.observation.language_run;
          }
          session.feature.features.results.push(receipt);
          if (request.operation === 'work.submit' && reply.work) {
            session.feature.observations.set(reply.work.observation_id, reply.work);
            void window.languageCall({ operation: 'work.status', api_version: 1, submission_request_id: id })
              .then(({ work }) => {
                session.feature.observations.set(work.observation_id, work);
                session.feature.push(work, 'updated');
              });
          }
          await fixture.publish(args.id);
          return { id, state: 'submitted', generation: session.feature.features.generation };
        }
      }
      return invoke(command, args, ...rest);
    };
  });
  await launchProduct(page, 'language-run', 'side', ['local','side'], 'b'.repeat(32));
}
