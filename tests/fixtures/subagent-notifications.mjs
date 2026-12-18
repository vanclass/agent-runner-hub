export function subagentNotifications(invocation, first = 1) {
  const work = { observation_id: 'terminal:' + first, origin: 'terminal', submission_request_id: null,
    run_mode: 'subagent-run', admission: 'admitted', owner: 'subagent_turn', owner_revision: 1,
    state: 'instruction_admitted', started_event_id: 0, terminal: false, outcome: 'pending', code: '',
    work_id: { kind: 'subagent_turn', id: invocation }, execution_id: '', event_id: first };
  const bound = { ...work, event_id: first + 1, execution_id: invocation,
    work_id: { kind: 'subagent_turn', id: 'role-run', role_id: 'worker', workload_name: 'Review',
      original_session_id: 'original' } };
  const started = { ...bound, event_id: first + 2, started_event_id: first + 2,
    owner: 'subagent_native_turn', state: 'execution_started', owner_revision: 2 };
  const interrupted = { ...started, event_id: first + 3, interruption_event_id: first + 3,
    state: 'suspended', outcome: 'interrupted' };
  const completed = { ...started, event_id: first + 4, owner_revision: 3, owner: 'subagent_settlement',
    state: 'succeeded', outcome: 'succeeded', terminal: true };
  return { admitted: work, bound, started, interrupted, completed };
}
