import { featureDetail, transportDetail, record, same, type InteractionAction, type StructuredInteraction } from './runnerConfigContract';
import { submitRunnerFeature, controlTiming, type RunnerControlConnection } from './runnerControlTransport';
import type { RunnerInteraction } from './RunnerInteraction';
import type { WorkAttempt } from './runnerWork';
import type { ProductRun } from './productRun';
import { decisionMenu, languageView, readLanguageDocument, sameDraft, supported,
  type Decision, type LanguageRequest, type LanguageView, type ProductTarget } from './languageRun';

type Connection = Pick<RunnerControlConnection, 'authenticated' | 'snapshot' | 'when'>;
type Prompt = { view: LanguageView; decision: Decision; menu: StructuredInteraction; sending: boolean };
const refresh = 'LANGUAGE_REFRESH_REQUIRED';

export class RunnerLanguage {
  private target?: ProductTarget;
  private session?: string;
  get restoreProduct(): ProductRun | undefined {
    if (!this.target) return;
    return { mode: 'language-run', product: this.target.product, registration: this.target.product_id, members: this.members };
  }
  private verified?: LanguageView;
  private turn?: { attempt: WorkAttempt; view: LanguageView };
  private pending?: symbol;
  private waiting = false;
  private decision?: { view: LanguageView; decision: Decision };
  report(error: unknown) { this.error = String(error); this.changed(); }
  async checkDecision() {
    const pending = this.decision;
    if (pending && this.waiting && !this.prompt)
      await this.inspectPrompt(pending.view, pending.decision);
  }
  members: string[] = [];
  prompt?: Prompt;
  error = '';

  constructor(private connection: Connection, private interactions: RunnerInteraction,
    private fresh: () => Promise<unknown>, private changed: () => void) {}

  get available() { return supported(this.connection.snapshot.features); }
  get capability() { return this.connection.snapshot.features?.languageRun; }
  get busy() { return !!this.pending; }
  get confirming() { return this.waiting; }
  get current() {
    if (!this.session || this.connection.authenticated?.runnerSessionId !== this.session) return;
    return languageView(this.connection.snapshot, this.target);
  }
  get view() {
    const current = this.current;
    if (current && this.verified && sameDraft(current, this.verified) && current.state === this.verified.state)
      return { ...current, consultation_ready: current.consultation_ready ?? this.verified.consultation_ready };
    return current;
  }
  get canConsult() {
    const view = this.view;
    return !this.busy && this.progress !== 'accepted' && this.progress !== 'executing'
      && !!view?.operation && view.consultation_ready === true && !this.connection.snapshot.observation?.attention.account_setup_required;
  }
  get progress() {
    const turn = this.turn, view = this.view;
    if (!turn || !view || turn.view.discussion_run_id !== view.discussion_run_id
      || !same(turn.view.target, view.target) || turn.view.operation !== view.operation) return;
    const { work, submission, submissionId, uncertain } = turn.attempt;
    if (uncertain || !submissionId || submission?.id !== submissionId || submission.state !== 'accepted'
      || submission.operation !== 'work.submit' || submission.phase !== 'completed'
      || !record(submission.reply) || submission.reply.receipt !== 'dispatch_received'
      || work?.submission_request_id !== submissionId || work.observation_id !== 'api:' + submissionId
      || work.run_mode !== 'language-run' || work.origin !== 'api') return 'unverified';
    if (!work.terminal) return work.started_event_id ? 'executing' : 'accepted';
    if (work.outcome !== 'succeeded') return 'unsuccessful';
    const discussion = work.discussion;
    if (!work.execution_id || work.admission !== 'admitted' || work.work_id?.kind !== 'subagent_turn' || work.work_id.role_id !== 'language_advisor' || !discussion
      || !same(view.target, discussion.target) || discussion.domain !== view.domain
      || discussion.operation !== view.operation) return 'unverified';
    return discussion.state === 'incorporated' && !!view.discussion_run_id
      && discussion.discussion_run_id === view.discussion_run_id ? 'incorporated' : 'returned';
  }

  observe() {
    if (this.verified && (!sameDraft(this.verified, this.current) || this.verified.state !== this.current?.state))
      this.verified = undefined;
    if (!this.connection.authenticated || this.connection.authenticated.runnerSessionId !== this.session) {
      this.verified = undefined;
      this.prompt = undefined;
      this.turn = undefined;
    }
  }

  private async reobserve() {
    this.verified = undefined;
    const origin = this.connection.authenticated;
    await this.fresh();
    if (!origin || !same(origin, this.connection.authenticated)) throw Error(refresh);
    return this.verified = this.current;
  }

  async bind(project: string, request: ProductRun, current: () => boolean) {
    const connection = this.connection.authenticated;
    if (!connection || !this.available || !current()) return false;
    if (this.connection.snapshot.observation?.selection.agent_id !== 'codex') {
      this.error = 'LANGUAGE_CODEX_REQUIRED';
      return false;
    }
    const { product, registration } = request;
    this.error = '';
    const prior = this.connection.snapshot.observation;
    try {
      let target = prior?.language_run?.target;
      if (!target) {
        if (prior?.design_run?.target || prior?.art_run?.target || prior?.run_mode === 'language-run') return false;
        const reply = await this.send({ operation: 'language.product', project, product });
        const value = reply.target;
        if (!current() || !same(connection, this.connection.authenticated) || !record(value) || value.project !== project || value.product !== product
          || typeof value.product_id !== 'string' || !value.product_id || registration && value.product_id !== registration
          || typeof value.binding !== 'string' || !value.binding) return false;
        target = { project, product, product_id: value.product_id };
        const bound = await this.send({ operation: 'language.bind', ...target, binding: value.binding });
        if (!record(bound.language_run) || !same(bound.language_run.target, target)) return false;
      }
      if (target.project !== project || target.product !== product || !target.product_id
        || registration && registration !== target.product_id || !same(connection, this.connection.authenticated)) return false;
      this.target = target;
      this.session = connection.runnerSessionId;
      this.members = request.members;
      return !!await this.reobserve() && current();
    } catch (error) {
      this.error = String(error);
      return false;
    }
  }

  private async send(request: LanguageRequest, decision?: Decision, view?: LanguageView) {
    const origin = this.connection.authenticated;
    if (!origin || !this.available) throw Error(refresh);
    const admission = await submitRunnerFeature(origin.id, 'language', { ...request, api_version: 1 })
      .catch(reason => { throw Error(transportDetail(request.operation, reason)); });
    if (admission.state !== 'submitted') throw Error(admission.detail);
    if (admission.generation !== origin.generation) throw Error(refresh);
    const receipt = (allowPrompt: boolean) => this.connection.when(() => {
      if (!same(origin, this.connection.authenticated)) return false as const;
      const item = this.connection.snapshot.features?.results.find(result => result.id === admission.id
        && result.feature === 'language' && result.operation === request.operation);
      if (item && (item.state === 'pending-interaction' && allowPrompt
        || !['sending', 'queued', 'pending-interaction'].includes(item.state))) return item;
    }, allowPrompt ? request.operation === 'language.resume' ? 245000 : controlTiming.completionMs : undefined);
    let result = await receipt(true);
    if (result && result.state === 'pending-interaction' && decision && view) {
      this.waiting = true;
      this.decision = { view, decision };
      this.changed();
      try {
        await this.inspectPrompt(view, decision);
        result = await receipt(false);
      } finally {
        this.waiting = false;
        this.decision = undefined;
        this.prompt = undefined;
      }
    }
    if (!result || !same(origin, this.connection.authenticated)) throw Error(refresh);
    if (result.phase !== 'completed' || result.state !== 'accepted' || !record(result.reply)) {
      const reply = record(result.reply) ? result.reply : {};
      throw Error([featureDetail(result), reply.owner_status, reply.reason].filter(Boolean).join(' · ') || result.state);
    }
    return result.reply;
  }

  private async inspectPrompt(view: LanguageView, decision: Decision) {
    const response = await this.interactions.request({ operation: 'interaction.observe' });
    const menu = response.state === 'accepted' && decisionMenu(response.reply, view, decision);
    if (!this.waiting || this.decision?.view !== view || this.prompt) return;
    if (menu && this.matchesPrompt(view)) this.prompt = { view, decision, menu, sending: false };
    else this.error = featureDetail(response) || refresh;
    this.changed();
  }

  private matchesPrompt(view: LanguageView) {
    const observed = this.connection.snapshot.observation?.language_run;
    if (!observed || !this.connection.authenticated) return false;
    // Awaiting confirmation can temporarily omit the proposal in the lightweight view.
    return sameDraft(view, observed.state === 'awaiting_confirmation' && !observed.proposal_id
      ? { ...observed, proposal_id: view.proposal_id } : observed);
  }

  async respond(prompt: Prompt, action: InteractionAction) {
    if (!this.waiting || this.prompt !== prompt || prompt.sending || !prompt.menu.actions.includes(action.action)) return;
    if (action.action === 'confirm' && !prompt.menu.choices.some(c => c.enabled && c.choice_id === action.choice_id)) return;
    prompt.sending = true;
    this.changed();
    try {
      const latest = await this.interactions.request({ operation: 'interaction.observe' });
      const menu = decisionMenu(latest.reply, prompt.view, prompt.decision);
      if (latest.state !== 'accepted' || !menu || !same(menu, prompt.menu)
        || this.prompt !== prompt || !this.waiting || !this.matchesPrompt(prompt.view)) throw Error(refresh);
      const result = await this.interactions.request({ operation: 'interaction.respond',
        interaction_id: menu.interaction_id, ...action });
      if (result.state !== 'accepted') throw Error(featureDetail(result) || refresh);
    } catch (error) {
      if (this.prompt === prompt) this.error = String(error);
    } finally {
      if (this.prompt === prompt) this.prompt = undefined;
      this.changed();
    }
  }

  private async perform<T>(run: () => Promise<T>) {
    if (this.busy) return;
    const token = this.pending = Symbol();
    this.error = '';
    this.changed();
    try { return await run(); }
    catch (error) {
      this.error = String(error);
      await this.reobserve().catch(() => undefined);
    } finally {
      if (this.pending === token) this.pending = undefined;
      this.changed();
    }
  }

  update() { return this.perform(() => this.reobserve()); }

  read(view: LanguageView, request: LanguageRequest) {
    return this.perform(async () => {
      const current = () => sameDraft(view, this.current) && view.state === this.current?.state;
      if (!current()) throw Error(refresh);
      const origin = this.connection.authenticated;
      const doc = await readLanguageDocument(view, request, page => this.send(page), () =>
        current() && same(origin, this.connection.authenticated));
      if (!sameDraft(view, await this.reobserve()) || !current() || !same(origin, this.connection.authenticated)) throw Error(refresh);
      return doc;
    });
  }

  act(view: LanguageView, request: LanguageRequest) {
    return this.perform(async () => {
      const fresh = await this.reobserve();
      if (!fresh || !sameDraft(view, fresh) || view.state !== fresh.state) throw Error(refresh);
      const action = request.action;
      if (action === 'approve' && (!fresh.proposal_id || fresh.approval_eligible !== true)) throw Error(refresh);
      const decision = request.operation === 'language.subject' ? 'replace'
        : action === 'approve' || action === 'withdraw' ? action : undefined;
      this.turn = undefined;
      const result = await this.send({ ...request, checkpoint: fresh.checkpoint }, decision, fresh);
      const after = await this.reobserve();
      if (request.operation === 'language.leave') {
        if (after || this.connection.snapshot.observation?.run_mode === 'language-run') throw Error(refresh);
        this.target = undefined;
      } else if (!after) throw Error(refresh);
      return result;
    });
  }

  async consult(submit: (checkpoint: string) => Promise<WorkAttempt>) {
    const view = this.view;
    if (!view || !this.canConsult) throw Error(refresh);
    const attempt = await this.perform(async () => {
      const fresh = await this.reobserve();
      if (!fresh || !sameDraft(view, fresh) || !fresh.consultation_ready) throw Error(refresh);
      const attempt = await submit(fresh.checkpoint);
      this.turn = { view, attempt };
      return attempt;
    });
    if (!attempt) throw Error(this.error || refresh);
    void this.finishTurn(attempt);
    return attempt;
  }

  private async finishTurn(attempt: WorkAttempt) {
    await this.connection.when(() => !this.connection.authenticated || attempt.notSent || attempt.uncertain
      || attempt.submission?.state !== 'accepted' || attempt.work?.terminal && attempt.work.discussion?.state !== 'pending'
      || this.turn?.attempt !== attempt ? true : undefined);
    if (this.turn?.attempt === attempt && this.connection.authenticated && !this.busy) await this.update();
  }
}
