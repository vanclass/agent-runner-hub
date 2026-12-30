// Only the synthetic transport uses these responses. All selection and submission goes through the mounted Hub.
export function installDesign(session, present, options) {
  const { feature, control, run } = session;
  const inspect = feature.config.inspection.bind(feature.config);
  feature.config.inspection = (...args) => {
    const page = inspect(...args);
    page.options.run_modes.push('design-run', 'art-run');
    return page;
  };
  if (options.noSubmit) feature.features.work.operations = ['work.status', 'work.observe'];
  feature.config.current.target = '';
  feature.features.run.run_modes = ['issue-run', 'design-run', 'art-run'];
  const view = control.observation;
  Object.assign(feature.features.work, { product_discussion: true, discussion_run_id: true });
  feature.productDiscussion = () => {
    const subject = view.run_mode === 'design-run' ? view.design_run : view.art_run;
    if (!subject?.operation) return;
    const { target, domain, operation } = subject;
    return { target: structuredClone(target), domain, operation };
  };
  feature.retainDiscussion = () => {
    const subject = view.run_mode === 'design-run' ? view.design_run : view.art_run;
    return subject.discussion_run_id ??= 'd'.repeat(32);
  };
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
      if (result.command.startsWith('/subject product ')) {
        const product = result.command.slice('/subject product '.length);
        const project = view.target.project;
        state.binding = { project, product, product_id: options.ids?.[product] ?? product, generation: product };
        const key = view.run_mode === 'art-run' ? 'art_run' : 'design_run';
        view[key] = { target: state.binding, domain: '', stage: 'domain', registered: false, operation: null,
          concept: null, revision: null, reference_integrity: [] };
        return;
      }
      if (view.run_mode === 'art-run' && name === '/subject') {
        const project = view.target.project;
        if (view.art_run?.target.project !== project) view.art_run = null;
        if (domain) {
          if (view.art_run?.domain) view.art_run.operation = domain;
          else view.art_run = { target: view.art_run?.target ?? { project, generation: project }, domain, registered: true,
            stage: 'operation', operation: '', revision: 'source', concept: 'concept.json', reference_integrity: [] };
          result.art = view.art_run;
          if (domain === 'web-app-ui') view.art_run.concepts = result.command.split(' ').slice(2).sort();
        } else if (view.art_run?.domain) {
          result.stage = 'operation';
          result.subjects = [{ id: 'inspect', label: 'Full inspection', registered: true },
            { id: 'inspect-with-correction', label: 'Full inspection and correction', registered: true }];
        } else if (project === 'Empty') {
          Object.assign(result, { state: 'rejected', ownerStatus: 'REJECTED', code: 'ART_RUN_FAILED' });
          present('No registered design concepts');
        } else {
          result.stage = 'domain';
          result.subjects = [{ id: 'shop', registered: true, label: 'Store UI' }, { id: 'draft', registered: false }];
          result.availability = [{ id: 'retired', code: 'unsupported_service', reason: 'Restore service' }];
        }
        return;
      }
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
          view.design_run = { operation: registered ? 'modify' : 'new',
            target: state.binding?.project === project ? state.binding
            : { project, generation: project }, domain, registered,
            revision: 'baseline', concept: registered ? 'concept.json' : null, reference_integrity: options.drift ?? [] };
          present(project + ' · ' + domain);
        }
      }
      if (name === '/brief') present('Advisor brief: keep the sidebar');
      if (name === '/resume' && view.run_mode === 'art-run') {
        result.art = { ...view.art_run, ...state.art };
        result.outcome = result.art.outcome;
        return;
      }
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
    if (view.run_mode === 'art-run') {
      if (!state.art) return response;
      return { ...response, initiation_status: 'started', dispatch_status: 'returned',
        owner_status: state.owner || 'SUCCESS', outcome: state.art.outcome ?? '',
        art: { ...view.art_run, ...state.art } };
    }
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
