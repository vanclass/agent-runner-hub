// Renderer-only fixture for the native command boundary. The Rust tests own
// scheduling assertions, and the Windows probe uses actual Runner processes.
export function externalWorkFixture(fixture, methods, reply) {
  const jobs = new Map();
  const lost = new Set();
  const response = record => ({ protocol: 'runner.management.v1', domain: 'workload', type: 'response', ...record });
  const request = async (workerId, method, params) => {
    fixture.requests.push({ workerId, method, params });
    return response(await reply(method, params));
  };
  fixture.disconnect = () => {
    const worker = fixture.workerId ?? 1;
    lost.add(worker);
    fixture.workerId = worker + 1;
  };

  async function submit({ method: qualified, params, jobId, updates }) {
    if (!qualified.startsWith('workload.')) throw new Error('Expected a domain-qualified method');
    const method = qualified.slice('workload.'.length);
    const job = { method, params };
    jobs.set(jobId, job);
    try {
      const cancelled = new Promise(resolve => { job.cancelQueued = () => { job.cancelled = true; resolve(); }; });
      updates.onmessage({ kind: 'queued' });
      await Promise.race([Promise.resolve(fixture.beforeAssignment?.(method, params)), cancelled]);
      if (job.cancelled) throw { kind: 'cancelled', unsent: true };
      const workerId = job.workerId = fixture.workerId ?? 1;
      updates.onmessage({ kind: 'assigned', workerId });
      const initial = await request(workerId, method, params);
      const result = { workerId, response: initial };
      if (method === 'scopes') result.methods = methods.map(method => 'workload.' + method);
      if (initial.outcome !== 'accepted') return result;
      const operation_id = job.receipt = initial.result.operation_id;
      updates.onmessage({ kind: 'accepted', workerId, response: initial });

      let previous;
      try {
        while (!lost.has(workerId)) {
          const observed = await request(workerId, 'operations.get', { operation_id });
          if (observed.outcome !== 'success' || observed.result?.operation_id !== operation_id)
            throw new Error('Runner returned a different operation receipt');
          if (observed.result.state === 'settled') return { ...result, operation: observed.result };
          const reservations = method === 'cleanup.bulk' ? await request(workerId, 'cleanup.reservations', {}) : undefined;
          const view = JSON.stringify([observed, reservations]);
          if (view !== previous) {
            updates.onmessage({ kind: 'progress', workerId, response: observed, related: reservations });
            previous = view;
          }
          await new Promise(resolve => setTimeout(resolve, 40));
        }
        throw new Error('Originating process exited');
      } catch (error) {
        return { ...result, followFailure: { kind: 'transport', detail: error.message } };
      }
    } finally {
      jobs.delete(jobId);
    }
  }

  async function cancel({ jobId, selector }) {
    const result = { queued: 0, replies: [], failures: [] };
    for (const [id, job] of jobs) {
      if (jobId ? id !== jobId : !job.method.startsWith('cleanup.')
          || JSON.stringify(job.params.scope) !== JSON.stringify(selector.scope)
          || selector.workload && job.method === 'cleanup.start'
            && JSON.stringify(job.params.workload) !== JSON.stringify(selector.workload)) continue;
      if (job.workerId === undefined) {
        job.cancelQueued();
        result.queued += 1;
      } else if (job.receipt) {
        const method = job.method === 'export.start' ? 'export.cancel' : 'cleanup.cancel';
        const params = method === 'export.cancel' ? { operation_id: job.receipt }
          : selector ?? { scope: job.params.scope, workload: job.params.workload };
        result.replies.push({ workerId: job.workerId, response: await request(job.workerId, method, params) });
      }
    }
    return result;
  }
  return { submit, cancel };
}
