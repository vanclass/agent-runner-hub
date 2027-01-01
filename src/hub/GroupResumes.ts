import { runnerOwnsPresentation } from './runnerSubmission';
import type { CommandAttempt, RunnerCommands } from './RunnerCommands';
import type { RunnerControl } from './runnerControl';
import type { ActivitySample, ActivityStore } from './runnerStructuredActivity';
import type { RunnerStatusNotifications } from './RunnerStatusNotifications';
import { errorText, msg, type HubText } from './i18n';

type Offer = {
  work_group_id: string; generation: number; target: string;
  state: 'available' | 'pending' | 'waiting_capacity';
};
export type GroupResult = {
  work_group_id: string; issue_run_id?: string | null; resume_target?: string | null;
  status?: string | null; live_resume_outcome?: string | null; failure_code?: string | null;
  actual_result?: string | null; recommended_next_action?: string | null;
};
export type GroupObservation = {
  issue_run_id: string; state_revision: number; groups: Offer[]; group_results?: GroupResult[];
};
export type ResumeView = {
  action?: () => void; disabled?: boolean; loading?: boolean; capacity?: boolean;
  label?: 'executionActivity.requesting' | 'executionActivity.acceptedGroup'
    | 'executionActivity.pendingGroup' | 'executionActivity.reserved';
};
type Request = {
  binding: string; run: string; offer: Offer; activity: string; previous: string[];
  attempt?: CommandAttempt; phase: 'sending' | 'accepted' | 'unknown' | 'running' | 'settled';
  blockedAt?: number;
  runningAt?: number;
};

function matches(sample: ActivitySample, run: string, offer: Offer) {
  const a = sample.associations;
  return sample.kind === 'work_group' && a.run_id === run && a.work_group_id === offer.work_group_id
    && (a.candidate_generation_id === undefined || a.candidate_generation_id === String(offer.generation));
}

function results(rows: GroupResult[] | undefined, run: string, offer: Offer) {
  return rows?.filter(row => row.work_group_id === offer.work_group_id && row.resume_target === offer.target
    && (row.issue_run_id == null || row.issue_run_id === run)) ?? [];
}

// Runner parses these two arguments with POSIX shlex.
function argument(value: string) {
  return /[\s'"\\]/.test(value) ? "'" + value.replaceAll("'", "'\\''") + "'" : value;
}

const executing = (row: ActivitySample) => row.elapsed?.running ||
  ['running', 'verified_live', 'continued', 'resumed'].includes(row.status);

export class GroupResumes {
  private readonly requests = new Map<string, Request>();
  private readonly unsubscribe: () => void;

  constructor(private readonly control: Pick<RunnerControl, 'authenticatedConnection' | 'snapshot'
    | 'observationFresh' | 'canResumeGroup' | 'fresh'>,
    private readonly commands: Pick<RunnerCommands, 'command'>,
    private readonly notices: Pick<RunnerStatusNotifications, 'publish' | 'remove'>,
    private readonly activity: Pick<ActivityStore, 'getSnapshot' | 'subscribe'>,
    private readonly changed: () => void) {
    this.unsubscribe = activity.subscribe(() => {
      if (this.requests.size) this.observe();
    });
  }

  dispose() {
    this.unsubscribe();
    for (const request of this.requests.values()) this.notices.remove(request);
    this.requests.clear();
  }

  private get binding() {
    const auth = this.control.authenticatedConnection;
    return auth && JSON.stringify(auth);
  }

  private get observation() {
    const o = this.control.snapshot.observation;
    const sample = o?.issue_run_group_resume;
    if (!this.control.observationFresh || !this.binding || o?.run_mode !== 'issue-run'
      || !sample?.issue_run_id || !Number.isSafeInteger(sample.state_revision)) return;
    if ([o.issue_run_execution_ownership, o.issue_run_execution, o.issue_run_user_action]
      .some(owner => owner?.issue_run_id && owner.issue_run_id !== sample.issue_run_id)) return;
    return sample;
  }

  presentation() {
    const sample = this.observation;
    if (!sample?.groups.length && !this.requests.size) return;
    const offers = new Map(sample?.groups.map(item => [item.work_group_id, item]));
    const binding = this.binding;
    return (row: ActivitySample): ResumeView | undefined => {
      const id = row.associations.work_group_id;
      if (row.kind !== 'work_group' || !id || executing(row)) return;
      const candidate = offers.get(id);
      const offer = sample && candidate && matches(row, sample.issue_run_id, candidate) ? candidate : undefined;
      const request = this.requests.get(id);
      const current = request && matches(row, request.run, request.offer)
        && (!offer || offer.target === request.offer.target) ? request : undefined;
      if (offer?.state === 'pending') return { label: 'executionActivity.pendingGroup' };
      if (offer?.state === 'waiting_capacity') return { label: 'executionActivity.reserved', capacity: true };
      if (current?.phase === 'sending') return { label: 'executionActivity.requesting', loading: true };
      if (current?.phase === 'accepted') return { label: 'executionActivity.acceptedGroup' };
      if (current && this.blocksResume(current)) return;
      if (!sample || !binding || offer?.state !== 'available'
        || !offer.target || !Number.isSafeInteger(offer.generation)) return;
      const command = '/resume --work-group-id ' + argument(offer.work_group_id) + ' --if-target ' + argument(offer.target);
      return { disabled: !this.control.canResumeGroup(command),
        action: () => this.submit(binding, sample.issue_run_id, row.activity_id, offer, command) };
    };
  }

  private blocksResume(request: Request) {
    return request.phase !== 'settled' || (request.blockedAt !== undefined
      && request.blockedAt === this.control.snapshot.observationSerial);
  }

  private async submit(binding: string, run: string, activity: string, offer: Offer, command: string) {
    const id = offer.work_group_id;
    const valid = () => {
      const sample = this.observation;
      const row = this.activity.getSnapshot()?.records.get(activity);
      return this.binding === binding && sample?.issue_run_id === run && row && !executing(row)
        && matches(row, run, offer) && sample.groups.some(item => item.work_group_id === id
          && item.generation === offer.generation && item.target === offer.target && item.state === 'available')
        && this.control.canResumeGroup(command);
    };
    const prior = this.requests.get(id);
    if (!valid() || prior && prior.offer.target === offer.target && this.blocksResume(prior)) return;
    if (prior) this.notices.remove(prior);
    const previous = results(this.observation?.group_results, run, offer).map(row => JSON.stringify(row));
    const request: Request = { binding, run, activity, offer, previous, phase: 'sending' };
    this.requests.set(id, request);
    this.changed();
    try {
      request.attempt = await this.commands.command(command, () => this.requests.get(id) === request && !!valid());
    } catch (reason) {
      if (this.requests.get(id) === request) this.finish(request, 'failed', errorText(reason));
    }
    if (this.requests.get(id) === request) this.changed();
  }

  private finish(request: Request, outcome: 'success' | 'stale' | 'failed', reason?: HubText, cancelled = false) {
    request.phase = 'settled';
    if (outcome !== 'failed') request.blockedAt = this.control.snapshot.observationSerial;
    if (!reason) this.notices.remove(request);
    else this.warn(request, reason, cancelled ? 'result' : outcome === 'stale' ? 'warning' : 'error');
  }

  private warn(request: Request, reason: HubText, tone: 'warning' | 'error' | 'result' = 'warning') {
    const group = request.offer.work_group_id;
    this.notices.publish(request, { tone, text: msg('executionActivity.groupNotice', { group, reason }) }, true);
  }

  observe() {
    if (!this.requests.size) return;
    const { observation } = this.control.snapshot;
    const sample = this.observation;
    for (const [id, request] of this.requests) {
      const { run, offer, attempt } = request;
      if (request.binding !== this.binding || attempt?.retired || this.control.observationFresh &&
        (observation?.run_mode !== 'issue-run' || [observation.issue_run_execution_ownership,
          observation.issue_run_execution, observation.issue_run_user_action, sample]
          .some(owner => owner?.issue_run_id && owner.issue_run_id !== run))) {
        this.notices.remove(request);
        this.requests.delete(id);
        continue;
      }
      if (request.phase === 'settled') continue;
      const row = this.activity.getSnapshot()?.records.get(request.activity);
      if (row && matches(row, run, offer) && executing(row)) {
        if (request.phase === 'unknown') this.notices.remove(request);
        if (request.phase !== 'running') request.runningAt = this.control.snapshot.observationSerial;
        request.phase = 'running';
      }

      // Only settlements added after this request can describe it. The pass list
      // is ordered and can be replaced when Runner retires the previous pass.
      const retained = results(sample?.group_results, run, offer);
      const last = retained.length - 1;
      const reply = attempt?.result;
      const result = last >= 0 && JSON.stringify(retained[last]) !== request.previous[last]
        ? retained[last] : results(reply?.groupResults, run, offer).at(-1);
      if (sample) request.previous = retained.map(item => JSON.stringify(item));
      const stale = (result?.failure_code ?? reply?.code) === 'ISSUE_RUN_RESUME_TARGET_CHANGED';
      if (result || stale || reply?.state === 'rejected' || reply?.state === 'failure') {
        const cancelled = result?.live_resume_outcome === 'cancelled' || result?.status === 'CANCELLED'
          || reply?.ownerStatus === 'CANCELLED';
        const success = result && !cancelled && !result.failure_code && result.live_resume_outcome !== 'rejected'
          && (result.status === 'SUCCESS' || !result.status && result.live_resume_outcome === 'completed');
        const detail = [...new Set([result?.failure_code ?? reply?.code, result?.actual_result,
          result?.recommended_next_action, ...reply?.diagnostics ?? []].filter(Boolean))].join(' · ');
        const reason = msg(stale ? 'executionActivity.staleGroup'
          : cancelled ? 'executionActivity.cancelledGroup' : 'executionActivity.failedGroup');
        if (success) this.finish(request, 'success');
        else if (!result && runnerOwnsPresentation(reply?.presentation_disposition))
          this.finish(request, stale ? 'stale' : 'failed');
        else this.finish(request, stale ? 'stale' : 'failed', detail
          ? msg('executionActivity.groupNotice', { group: reason, reason: detail }) : reason, cancelled);
        if (stale) void this.control.fresh().catch(() => {});
        continue;
      }
      if (request.phase === 'running') {
        // A fresh offer after an observed execution can reuse its guard.
        if (row && matches(row, run, offer) && !executing(row)
          && this.control.snapshot.observationSerial !== request.runningAt
          && sample?.groups.some(item => matches(row, run, item) && item.state === 'available'))
          this.requests.delete(id);
        continue;
      }
      if (!attempt) continue;
      if (attempt.state === 'not-sent') {
        this.finish(request, 'failed', attempt.admission.state === 'not-sent' ? attempt.admission.detail
          : msg('runtime.entry.unsent', { reason: reply?.code }));
      } else if (attempt.state === 'completed' && reply?.state === 'accepted') {
        if (reply.executionOutcome !== 'accepted' && reply.executionCompleted !== false) {
          this.finish(request, 'success');
        } else if (reply.executionOutcome === 'accepted' && reply.executionCompleted === false
          && reply.acceptedWorkGroupIds?.includes(id)) {
          request.phase = 'accepted';
          this.notices.remove(request);
        } else this.unknown(request);
      } else if (attempt.state === 'unknown') this.unknown(request);
    }
  }

  private unknown(request: Request) {
    if (request.phase === 'unknown') return;
    request.phase = 'unknown';
    const attempt = request.attempt;
    this.warn(request, msg('runtime.session.deliveryFailure', {
      diagnostic: attempt?.admission.state === 'outcome-unknown' ? attempt.admission.detail : attempt?.result?.code,
    }));
  }
}
