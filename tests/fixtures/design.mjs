// Only the synthetic transport uses these responses. All selection and submission goes through the mounted Hub.
export function installDesign(session, present, options) {
  const { feature, control, run } = session;
  const inspect = feature.config.inspection.bind(feature.config);
  feature.config.inspection = (...args) => {
    const page = inspect(...args);
    page.options.run_modes.push('design-run');
    return page;
  };
  if (options.noSubmit) feature.features.work.operations = ['work.status', 'work.observe'];
  feature.config.current.target = '';
  feature.features.run.run_modes = ['issue-run', 'design-run'];
  const view = control.observation;
  for (const name of ['/subject', '/run', '/brief']) view.commands.push({
    id: name.slice(1), text: name, visible: true, enabled: true, children: [], aliases: [],
  });
  Object.assign(view.commands.find(command => command.text === '/resume'), { enabled: true, disabled_reason: '' });
  const services = options.services ?? ['web-app-ui', 'editor-layout'];
  const state = session.design = {
    outcome: 'published',
    command(result) {
      const [name, argument] = result.command.split(' ');
      const domain = argument === '--list' ? undefined : argument;
      Object.assign(result, { state: 'accepted', phase: 'completed', ownerStatus: 'SUCCESS' });
      if (name === '/subject') {
        if (state.error || domain && !services.includes(domain)) {
          Object.assign(result, { state: 'rejected', code: 'DESIGN_RUN_REJECTED', ownerStatus: 'REJECTED' });
          present(state.error || 'Unsupported /subject ' + domain);
        } else if (!domain) {
          result.domains = services;
          result.subjects = services.map(id => ({ id, registered: view.target.project === 'Second'
            || (view.design_run?.domain === id && view.design_run.registered) }));
        }
        else {
          const project = view.target.project;
          const registered = project === 'Second';
          view.design_run = { target: { project, generation: project }, domain, registered,
            revision: 'baseline', concept: registered ? 'concept.json' : null, reference_integrity: options.drift ?? [] };
          present(project + ' · ' + domain);
        }
      }
      if (name === '/brief') present('Advisor brief: keep the sidebar');
      if (name === '/resume') {
        Object.assign(result, { publicationRevision: 'resumed-rev', outcome: 'published' });
        Object.assign(view.design_run, { registered: true, concept: 'concept.json' });
        present('Resumed registration');
      }
    },
  };
  const submit = feature.submit.bind(feature);
  feature.submit = request => {
    if (request.operation === 'work.submit') present('Advisor response: calm palette');
    return submit(request);
  };
  const project = run.project.bind(run);
  run.project = () => {
    const response = project();
    if (state.outcome === 'pending') return response;
    const success = ['published', 'unchanged'].includes(state.outcome);
    if (success) Object.assign(view.design_run, { registered: true, concept: 'concept.json' });
    const decision = state.outcome === 'decision';
    return { ...response, dispatch_status: 'returned', initiation_status: success ? 'started' : 'not_started',
      design: structuredClone(view.design_run), owner_status: success || decision ? 'SUCCESS' : state.outcome,
      user_input_required: decision, outcome: success ? state.outcome : '',
      publication_revision: success ? 'project-rev' : '' };
  };
}
