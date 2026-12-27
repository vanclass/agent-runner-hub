
import { useEffect, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { errorText, initializeHubLanguage, msg, type HubText } from './i18n';
import { sameRegistrationInteraction, useProjectRegistration, type RegistrationEdit, type RegistrationEntryPoint,
  type RegistrationSettlement } from './useProjectRegistration';
import {
  cancelQueuedProject, continueProject, draftKey, managementAppearanceEvent, managementRequest, projectJobId, projectKey,
  projectOperationId, projectRequestsSettled, readManagementAppearance, registrationKey, releaseProjectOrder, subscribeProjectManagement,
  isSettingsApply, settingsCancellation,
  type Appearance, type Diagnostic, type ManagementEvent, type ManagementResponse, type Operation,
  type ProjectAdmission, type ProjectCompletion, type ProjectIdentity, type ProjectJobUpdate,
  type PathSelection, type RegistrationCapabilities, type RegistrationView, type SettingsView,
} from './projectManagement';
import { ProjectOperationObservation } from './ProjectOperationObservation';
import { asRecord, projectCancelEvent, registrationEffect, removedProject, type ProjectEffect, type ProjectJobRow } from './projectManagementResults';
import { diagnosticText } from './ProjectDiagnostic';
import { useRepositorySettings } from './RepositorySettings';
import { useGodot } from './useGodot';

import { moveProject, type ProjectList } from './ProjectInventory';
type OrderCapture = ProjectList & { order_id: string };
type SettingsRename = { from: string; to: string; draftId: string; workerId: number };
type ActiveProjectJob = { jobId: string; workerId: number; draftId: string; interactionId?: string | null;
  operationKey?: string; continuing?: boolean; settingsCancellation?: SettingsView['cancellation'] };
type JobProgress = Extract<ProjectJobUpdate, { response: unknown }>;
type PresentedSettings = SettingsView & { saved?: boolean; reopen?: true };

function settingsRename(item: Operation, draftId: string, workerId: number): SettingsRename | undefined {
  const result = item.result;
  if (result && typeof result === 'object' && !Array.isArray(result) && item.project &&
      result.renamed_from === item.project && typeof result.project_identity === 'string') {
    return { from: item.project, to: result.project_identity, draftId, workerId };
  }
  const rename = item.evidence?.filter(event => event.boundary === 'identity_rename_completed').at(-1)?.payload;
  if (rename && typeof rename === 'object' && !Array.isArray(rename) && item.project &&
      typeof rename.identity === 'string') return { from: item.project, to: rename.identity, draftId, workerId };
}

export function useProjectManagement() {
  const [appearance, setAppearance] = useState<Appearance>({ theme: 'light', language: 'en' });
  const registration = useProjectRegistration(appearance.language);
  const [ready, setReady] = useState(false);
  const godot = useGodot((origin, next) => {
    if ('intent' in origin && 'intent' in next) {
      registration.projectView(origin.intent, origin, next);
    } else if (!('intent' in origin) && !('intent' in next)) {
      keepView(next, undefined, origin);
    }
  });
  const scm = useRepositorySettings(act, feedback, async result => {
    if (!repositories.some(item => item.repository_id === result.repository_id)) {
      await refreshProjects();
      return;
    }
    setInventory(current => ({ ...current, repositories: current.repositories?.map(repo =>
      repo.repository_id === result.repository_id ? { ...repo, settings_generation: result.settings_generation } : repo) }));
  });
  const language = useRef(appearance.language);
  const [methods, setMethods] = useState<string[]>([]);
  const [registrationCapabilities, setRegistrationCapabilities] = useState<RegistrationCapabilities>();
  const currentProjects = useRef<ProjectIdentity[]>([]);
  const [{ projects, repositories = [] }, setInventory] = useState<ProjectList>({ projects: [] });
  const [selected, setSelected] = useState<ProjectIdentity>();
  const [drafts, setDrafts] = useState<Record<string, PresentedSettings>>({});
  const [, redraw] = useState(0);
  const settle = useRef<ConstructorParameters<typeof ProjectOperationObservation>[1]>();
  const [observer] = useState(() => new ProjectOperationObservation(() => redraw(value => value + 1),
    (item, binding) => settle.current!(item, binding), error => setIssue(errorText(error))));
  const [pending, setPending] = useState(false);
  const [connectionIssue, setConnectionIssue] = useState<HubText>();
  const [issue, setIssue] = useState<HubText>();
  const [diagnostic, setDiagnostic] = useState<Diagnostic>();
  const [outcome, setOutcome] = useState<string>();
  const [activity, setActivity] = useState<Record<string, {
    event: ManagementEvent; releaseDiagnostic?: Diagnostic;
  }>>({});
  const [jobs, setJobs] = useState<Record<string, ProjectJobRow>>({});
  const live = useRef<{
    connected: boolean; pending: boolean; listRevision: number; draining: boolean;
    lost: Set<number>; executions: Map<string, ActiveProjectJob>; completions: Set<Promise<void>>;
    earlyProgress: Map<string, JobProgress>;
    intent?: ReturnType<ProjectOperationObservation['beginRequest']>;
  }>({ connected: false, pending: false, listRevision: 0, draining: false,
    lost: new Set(), executions: new Map(), completions: new Set(), earlyProgress: new Map() }).current;

  const selectedKey = selected && projectKey(selected);
  const view = selectedKey ? drafts[selectedKey] : undefined;
  const currentSettingsJob = view && activeSettings(view);
  const currentActivity = view && activity[JSON.stringify([draftKey(view.workerId, view.draft_id), view.interaction_id])];

  function keepProjects(inventory: ProjectList, rename?: SettingsRename) {
    const items = inventory.projects;
    const identity = JSON.stringify(items.map(projectKey));
    const changed = identity !== JSON.stringify(currentProjects.current.map(projectKey));
    currentProjects.current = items;
    const renamed = rename && items.find(item => item.owner === 'Project' && item.project === rename.to);
    setInventory(inventory);
    setSelected(current => {
      if (!current) return;
      const exact = items.find(item => projectKey(item) === projectKey(current));
      if (exact || current.owner !== 'Project') return exact;
      if (!current.registration_id) {
        return current.project === rename?.from && renamed?.owner === 'Project' && !renamed.registration_id
          ? renamed : undefined;
      }
      return items.find(item => item.owner === 'Project' && item.registration_id === current.registration_id);
    });
    if (changed || rename) setDrafts(current => {
      const next = Object.fromEntries(items.map(projectKey).filter(key => current[key]).map(key => [key, current[key]]));
      if (rename && renamed?.owner === 'Project') {
        const old = current[projectKey({ ...renamed, project: rename.from })];
        const key = projectKey(renamed);
        if (old?.draft_id === rename.draftId && old.workerId === rename.workerId && !next[key]) next[key] = old;
      }
      return next;
    });
    return changed;
  }

  async function refreshProjects(rename?: SettingsRename, explicit = false) {
    if (live.draining) return;
    const revision = ++live.listRevision;
    const reply = await managementRequest<ProjectList>('projects.list');
    if (revision !== live.listRevision || live.draining) return;
    if (!reply.result) throw new Error(diagnosticText(reply.diagnostic) || reply.outcome);
    const changed = keepProjects(reply.result, rename);
    if (changed || explicit) await refreshUnlink();
  }

  function keepView(result: PresentedSettings, key?: string, expected?: SettingsView) {
    if (live.lost.has(result.workerId)) return;
    setDrafts(current => {
      const target = key ?? Object.keys(current).find(item => current[item].draft_id === result.draft_id &&
        current[item].workerId === result.workerId);
      if (!target || !currentProjects.current.some(item => projectKey(item) === target)) return current;
      const next = { ...current };
      const previous = current[target];
      if (expected && (previous?.workerId !== expected.workerId || previous.draft_id !== expected.draft_id ||
          previous.interaction_id !== expected.interaction_id || previous.operation_id !== expected.operation_id ||
          previous.review_id !== expected.review_id)) return current;
      if (result.closed && !result.diagnostic && !result.operation_id && !result.saved) delete next[target];
      else next[target] = result;
      return next;
    });
  }

  settle.current = async (item, binding) => {
    if (binding.jobId) jobFeedback(binding.jobId, item.outcome, diagnosticText(item.diagnostic));
    if (isSettingsApply(item.operation) && binding.draftId) {
      try { await refreshProjects(settingsRename(item, binding.draftId, binding.workerId)); }
      catch (error) {
        observer.presentationFailed(item.request_id, binding.workerId, {
          failure_code: 'PROJECT_MANAGEMENT_PRESENTATION_FAILED', operation: 'projects.list',
        });
        setIssue(errorText(error));
      }
    }
  };

  function receive(workerId: number, event: ManagementEvent) {
    if (event.event === 'godot_progress') return godot.progress(workerId, event);
    const registrationEvent = !!registration.entryForDraft(event.draft_id, workerId) ||
      !!event.operation_id && event.interaction_id === event.operation_id && !event.action?.startsWith('settings.');
    if (event.operation_id) observer.receive(workerId, event, registrationEvent, live.intent);
    if (!registrationEvent && event.draft_id && event.interaction_id) {
      const key = draftKey(workerId, event.draft_id);
      if (['completion', 'guidance', 'user_action', 'progress', 'release_result', 'shutdown'].includes(event.event)) {
        setActivity(current => {
          const id = JSON.stringify([key, event.interaction_id]);
          const previous = current[id];
          const release = event.event === 'release_result';
          const retained = previous && (release || previous.event.event === 'completion' ||
            previous.event.event === 'user_action' && event.event === 'progress');
          return { ...current, [id]: { event: retained ? previous.event : event,
            releaseDiagnostic: (release ? event.diagnostic : undefined) ?? previous?.releaseDiagnostic } };
        });
      }
    }
  }

  function disconnect(workerId: number, reason: unknown) {
    live.lost.add(workerId);
    godot.disconnect(workerId);
    registration.disconnect(workerId);
    scm.disconnect(workerId);
    observer.disconnect(workerId, { failure_code: 'PROJECT_MANAGEMENT_CONNECTION_LOST' });
    setDrafts(current => Object.fromEntries(Object.entries(current).filter(([, value]) => value.workerId !== workerId)));
    setConnectionIssue(errorText(reason));
  }

  async function connect() {
    if (live.pending || live.draining) return;
    live.pending = true;
    setPending(true);
    setIssue(undefined);
    setConnectionIssue(undefined);
    try {
      const [listed, history] = await Promise.allSettled([
        managementRequest<ProjectList>('projects.list'),
        managementRequest<{ operations: Operation[] }>('operations.list'),
      ]);
      if (live.draining) return;
      if (listed.status === 'rejected') throw listed.reason;
      const list = listed.value;
      if (!list.result) throw new Error(diagnosticText(list.diagnostic) || list.outcome);
      live.connected = true;
      const available = (list.methods ?? []).filter(method => method.startsWith('project.')).map(method => method.slice(8));
      setMethods(available);
      setRegistrationCapabilities(undefined);
      keepProjects(list.result);
      if (history.status === 'fulfilled' && history.value.result) {
        observer.load(history.value.result.operations, history.value.workerId);
      } else {
        setIssue(history.status === 'rejected' ? errorText(history.reason)
          : diagnosticText(history.value.diagnostic) || history.value.outcome);
      }
      if (available.includes('registration.capabilities')) {
        const reply = await managementRequest<RegistrationCapabilities>('registration.capabilities');
        if (!live.draining) setRegistrationCapabilities(reply.result);
        if (!reply.result) feedback(reply);
      }
    } catch (error) {
      setConnectionIssue(errorText(error));
    } finally {
      live.pending = false;
      setPending(false);
    }
  }

  useEffect(() => {
    let disposed = false;
    const applyAppearance = (value: Appearance) => {
      if (disposed || !value) return;
      language.current = value.language;
      initializeHubLanguage(value.language);
      setAppearance(value);
    };
    const subscriptions = [
      listen<Appearance>(managementAppearanceEvent, event => applyAppearance(event.payload)),
      subscribeProjectManagement(notice => {
        if (disposed) return;
        if (notice.kind === 'failure') disconnect(notice.workerId, notice.failure);
        else if (notice.kind === 'drained') {
          live.connected = false;
          live.draining = true;
          void projectRequestsSettled().then(() => Promise.allSettled(live.completions))
            .then(() => { if (!disposed) observer.drain(); });
        } else if (notice.kind === 'event') receive(notice.workerId, notice.record);
      }),
      listen<{ jobId: string }>(projectCancelEvent, ({ payload }) => { if (!disposed) void cancelJob(payload.jobId); }),
    ];
    void Promise.all(subscriptions).then(async () => {
      const value = await readManagementAppearance();
      applyAppearance(value);
      if (!disposed) setReady(true);
    }).catch(error => { if (!disposed) setConnectionIssue(errorText(error)); });
    return () => {
      disposed = true;
      for (const subscription of subscriptions) void subscription.then(stop => stop(), () => {});
    };
  }, []);

  async function act(run: () => Promise<void>) {
    if (!live.connected || live.pending) return;
    live.pending = true;
    setPending(true);
    setIssue(undefined);
    setDiagnostic(undefined);
    setOutcome(undefined);
    try { await run(); }
    catch (error) {
      if (error && typeof error === 'object' && 'kind' in error && error.kind === 'cancelled') {
        setOutcome('cancelled');
        return;
      }
      setIssue(errorText(error));
      if (live.intent) observer.requestFailed(live.intent, error);
      else if (typeof error === 'object' && error && 'request_id' in error) setOutcome('unverified');
    } finally {
      live.pending = false;
      live.intent = undefined;
      setPending(false);
    }
  }

  function feedback(reply: Pick<ManagementResponse<unknown>, 'outcome' | 'diagnostic'>) {
    setOutcome(reply.outcome);
    setDiagnostic(reply.diagnostic);
  }

  function reviseJob(id: string, revise: (row?: ProjectJobRow) => ProjectJobRow | undefined) {
    setJobs(current => {
      const next = { ...current };
      const row = revise(next[id]);
      if (row) next[id] = row;
      else delete next[id];
      return next;
    });
  }

  function jobFeedback(id: string, outcome?: string, detail?: HubText) {
    reviseJob(id, row => row && outcome && ['failed', 'rejected', 'partial', 'unverified', 'blocked', 'unsent'].includes(outcome)
      ? { ...row, status: 'problem', outcome, detail, cancellable: false } : undefined);
  }

  function canRegister(kind: RegistrationEntryPoint) {
    return !!registrationCapabilities?.kinds.includes(kind) &&
      ['open', 'view', 'invoke', 'submit', 'back'].every(method => methods.includes('registration.' + method));
  }
  const recovery = registrationCapabilities?.recovery;
  const recoveryKinds = recovery?.method === 'registration.recovery' && recovery.screen === 'registration_recovery' &&
    methods.includes(recovery.method) ? recovery.kinds : undefined;

  function canRefreshRegistration(kind: RegistrationEntryPoint) {
    return methods.includes('registration.refresh') &&
      (!!registrationCapabilities?.refreshable_kinds.includes(kind) ||
        (recovery?.refresh_method === 'registration.refresh' && !!recoveryKinds?.includes(kind)));
  }

  async function refreshRegistration(kind: RegistrationEntryPoint) {
    if (!canRefreshRegistration(kind)) return;
    try { await registration.refresh(kind); }
    catch (error) { setIssue(errorText(error)); }
  }
  const refreshUnlink = () => refreshRegistration('unlink');

  function openRegistration(kind: RegistrationEntryPoint, fromMenu = false) {
    if (!canRegister(kind)) return;
    const existing = registration.currentView(kind);
    if (existing?.busy) return;
    const finished = existing && registrationEffect(observer.registrationAttempt(existing)?.operation);
    if (existing && !existing.unavailable && !(fromMenu && finished)) {
      if (fromMenu && existing.refresh_available) return act(() => refreshRegistration(kind));
      return;
    }
    return act(async () => {
      const id = projectJobId();
      try { await registration.open(kind, id); }
      catch (error) { registration.requestFailed(kind, id, error); }
    });
  }

  function jobUpdates(jobId: string, effect?: ProjectEffect, project = '', settings = false) {
    if (effect) reviseJob(jobId, () => ({ jobId, effect, project, status: 'pending', cancellable: true }));
    return (update: ProjectJobUpdate) => {
      if (update.kind === 'progress') {
        const origin = live.executions.get(jobId);
        if (origin) progress(origin, update);
        else live.earlyProgress.set(jobId, update);
      } else if (update.kind === 'accepted' && (effect || settings)) {
        reviseJob(jobId, () => ({ jobId, effect: effect ?? 'settings', project,
          status: 'running', cancellable: false }));
      }
    };
  }

  function progress(origin: ActiveProjectJob, update: JobProgress) {
    if (origin.workerId !== update.workerId || live.lost.has(origin.workerId)) return;
    const record = update.response.result as { operation?: Operation; draft_id?: string } | undefined;
    if (origin.operationKey && record?.operation) {
      const item = record.operation;
      if (observer.attempts.get(origin.operationKey)?.binding?.jobId !== origin.jobId) return;
      observer.receipt(origin.operationKey, origin.workerId, item);
      reviseJob(origin.jobId, row => row && { ...row, cancellable: !!item.cancellable && !item.terminal });
    } else if (!origin.operationKey && record?.draft_id === origin.draftId) {
      const view = { ...record as SettingsView, workerId: origin.workerId };
      if (view.interaction_id !== origin.interactionId) return;
      updateSettingsCancellation(origin, view);
      reviseJob(origin.jobId, row => row && { ...row, status: view.user_action ? 'decision' : 'running' });
      keepView(view);
    }
  }

  function updateSettingsCancellation(origin: ActiveProjectJob, view?: SettingsView) {
    if (origin.operationKey) return;
    origin.settingsCancellation = view && settingsCancellation(view, origin.interactionId);
    reviseJob(origin.jobId, row => row && { ...row, cancellable: !!origin.settingsCancellation,
      detail: origin.settingsCancellation ? row.detail : undefined });
  }

  function follow<T>(reply: ProjectAdmission<T>, draftId: string, interactionId: string | null | undefined,
    operationKey: string | undefined, completed: (completion: ProjectCompletion<T>) => Promise<void> | void,
    settings?: SettingsView) {
    if (!reply.settled) return;
    const { jobId, workerId } = reply;
    const origin: ActiveProjectJob = { jobId, workerId, draftId, interactionId, operationKey };
    live.executions.set(jobId, origin);
    if (settings) updateSettingsCancellation(origin, settings);
    const early = live.earlyProgress.get(jobId);
    live.earlyProgress.delete(jobId);
    if (early) progress(origin, early);
    const completion = reply.settled.then(async result => {
      if (result.workerId !== workerId) throw new Error('Project Management Worker mismatch');
      if (result.operation && operationKey) {
        const draft = result.draft as SettingsView | undefined;
        const diagnostics = settings && draft?.draft_id === draftId && draft.interaction_id === interactionId &&
          draft.operation_id === operationKey ? draft.presentation_diagnostics : undefined;
        observer.receipt(operationKey, workerId, diagnostics?.length ? { ...result.operation,
          presentation_diagnostics: [...diagnostics, ...(result.operation.presentation_diagnostics ?? [])],
        } : result.operation);
      }
      if (result.followFailure) throw result.followFailure;
      if (!result.operation) {
        updateSettingsCancellation(origin);
        if (result.interaction) receive(workerId, result.interaction);
        jobFeedback(jobId, result.interaction?.outcome);
      }
      await completed(result);
    }).catch(error => {
      if (operationKey && !live.draining) {
        if (observer.presentationFailed(operationKey, workerId, {
          failure_code: 'PROJECT_MANAGEMENT_PRESENTATION_FAILED', operation: 'project.view',
        })) {
          setIssue(errorText(error));
          return;
        }
        observer.unverifiable(operationKey, { failure_code: 'PROJECT_MANAGEMENT_CONNECTION_LOST' });
      }
      if (!live.draining) setIssue(errorText(error));
      jobFeedback(jobId, 'unverified', errorText(error));
    }).finally(() => {
      live.executions.delete(jobId);
      live.earlyProgress.delete(jobId);
      live.completions.delete(completion);
    });
    live.completions.add(completion);
    return completion;
  }

  async function editRegistration(kind: RegistrationEntryPoint, method: string, params?: Record<string, unknown>,
    expected?: RegistrationView) {
    const view = registration.currentView(kind);
    if (!view || view.busy || view.closed || view.unavailable ||
        (expected && !sameRegistrationInteraction(view, expected))) return;
    let admission: Awaited<ReturnType<RegistrationEdit>>;
    await act(async () => {
      const action = params?.action_id;
      const executes = method === 'registration.invoke' && view.entries.some(row =>
        row.id === action && row.enabled && (view.selection_executes ||
          (view.kind === 'new' ? ['start', 'retry', 'recheck', 'continue_fallback'] : ['link', 'retry'])
            .some(id => id === action)));
      const effect: ProjectEffect | undefined = !executes ? undefined : view.operation === 'new' ? 'create'
        : view.operation;
      const project = view.kind === 'unlink' && typeof action === 'string' ? action : view.project_id;
      const workerId = view.workerId;
      if (effect && typeof action === 'string') {
        live.intent = observer.beginRequest({ draftId: view.draft_id, workerId, action, effect, project, entryPoint: kind });
      }
      const jobId = projectJobId();
      registration.requestActivity(kind, { id: jobId, outcome: 'running' });
      const sent = await registration.send(kind, method, params, jobId, jobUpdates(jobId, effect, project))
        .catch(error => {
          failedJob(jobId, error);
          if (live.intent && !(error && typeof error === 'object' && error.kind === 'cancelled')) {
            const intent = live.intent;
            live.intent = undefined;
            observer.requestFailed(intent, error);
            const issue = observer.requestIssues.get(intent.identity);
            registration.requestActivity(kind, issue
              ? { id: jobId, outcome: issue.outcome, noticeId: intent.identity } : undefined);
          } else registration.requestFailed(kind, jobId, error);
          if (error && typeof error === 'object' && error.unsent && registration.currentView(kind) === view) {
            admission = { settled: Promise.resolve({ view, outcome: 'unsent' }) };
          }
          throw error;
        });
      if (!sent) { registration.requestActivity(kind); jobFeedback(jobId); return; }
      const { reply, operationId } = sent;
      const key = operationId ? registrationKey(workerId, operationId) : undefined;
      const noticeId = live.intent?.identity;
      if (live.intent) observer.requestResponse(live.intent, reply, key);
      live.intent = undefined;
      if (!operationId || !key) {
        const issue = noticeId ? observer.requestIssues.get(noticeId) : undefined;
        registration.requestActivity(kind, issue
          ? { id: reply.id || jobId, outcome: issue.outcome, noticeId }
          : { id: reply.id || jobId, outcome: reply.outcome === 'accepted' ? 'unverified' : reply.outcome,
            diagnostic: reply.diagnostic });
        jobFeedback(jobId, reply.outcome);
        if (kind === 'unlink') await refreshUnlink();
        const updated = kind === 'unlink' ? registration.currentView(kind)
          : await registration.refreshRejected(kind, sent.active);
        admission = { settled: Promise.resolve({ view: updated, outcome: reply.outcome, diagnostic: reply.diagnostic }) };
        return;
      }
      registration.requestActivity(kind);
      const review = asRecord(view.review);
      const repository = asRecord(review.repository);
      const reviewed = effect ? {
        project_type: typeof review.project_type === 'string' ? review.project_type : undefined,
        scm: typeof review.scm === 'string' ? review.scm : undefined,
        repository: [repository.origin, repository.path].find((value): value is string => typeof value === 'string' && !!value),
        scm_mode: typeof repository.management_mode === 'string' ? repository.management_mode : undefined,
      } : undefined;
      observer.bind(operationId, view.operation, { draftId: view.draft_id, workerId, jobId, live: true,
        effect, project, reviewed, entryPoint: kind, interactionId: reply.result?.interaction_id }, key);
      let settlement: RegistrationSettlement | undefined;
      const completion = follow(reply, view.draft_id, reply.result?.interaction_id, key, async result => {
        if (result.workerId !== workerId || result.operation?.request_id !== operationId) return;
        const updated = registration.settle(kind, sent.active, result.draft as RegistrationView | undefined,
          result.operation, method === 'registration.invoke' ? action : undefined);
        settlement = { view: updated, operation: result.operation, outcome: result.operation.outcome,
          diagnostic: updated?.diagnostic ?? result.operation.diagnostic };
        const removed = removedProject(result.operation);
        if (removed) {
          const identity = view.entries.find(row => row.id === action)?.registration_id;
          keepProjects({ repositories, projects: currentProjects.current.filter(item =>
            item.owner !== 'Project' || item.project !== removed || (!!identity && item.registration_id !== identity)) });
          await refreshProjects(undefined, true);
        } else if (registrationEffect(result.operation)) await refreshProjects();
        else if (updated && kind === 'unlink' && result.operation.outcome !== 'unverified' &&
          (['failed', 'rejected'].includes(result.operation.outcome ?? '') || registration.unlinkRefreshDeferred())) {
          await refreshUnlink();
          if (result.operation.diagnostic) setDiagnostic(result.operation.diagnostic);
        }
      });
      admission = { operationId, settled: completion?.then(() => settlement) };
    });
    return admission;
  }

  function requiresReopen(draft?: PresentedSettings) {
    if (draft?.reopen) return true;
    if (!draft?.operation_id || draft.recovery?.request_id === draft.operation_id && !draft.busy) return false;
    const attempt = observer.attempts.get(draft.operation_id);
    return attempt?.operation.outcome === 'unverified' ||
      !!(draft.busy && attempt?.operation.terminal && !live.executions.has(attempt.binding?.jobId ?? ''));
  }

  function openSettings(project: ProjectIdentity) {
    const key = projectKey(project);
    if (!currentProjects.current.some(item => projectKey(item) === key)) return;
    setSelected(project);
    const existing = drafts[key];
    if (existing && !existing.closed && !requiresReopen(existing)) return;
    return act(async () => {
      const { owner } = project;
      const reply = await managementRequest<SettingsView>('settings.open', owner === 'Project'
        ? { owner, project: project.project, language: language.current } : { owner, language: language.current });
      feedback(reply);
      if (reply.result) {
        keepView({ ...reply.result, workerId: reply.workerId }, key);
        const requestId = reply.result.recovery?.request_id;
        if (requestId && project.owner === 'Project' && methods.includes('operations.get')) {
          void observer.retainedSettings(requestId, project.project);
        }
      }
    });
  }

  function failedJob(id: string, error: unknown) {
    const failure = error && typeof error === 'object' ? error : {};
    const outcome = 'kind' in failure && failure.kind === 'cancelled' ? 'cancelled'
      : 'unsent' in failure && failure.unsent ? 'unsent' : 'unverified';
    jobFeedback(id, outcome, errorText(error));
  }

  function activeSettings(view: SettingsView) {
    return [...live.executions.values()].find(job => !job.operationKey && job.workerId === view.workerId &&
      job.draftId === view.draft_id && job.interactionId === view.interaction_id);
  }

  function edit(method: string, params: Record<string, unknown> = {}, pathInput?: {
    selection: PathSelection; path: string; isCurrent: () => boolean;
  }) {
    if (!view || view.closed || requiresReopen(view) || !selectedKey ||
        !currentProjects.current.some(item => projectKey(item) === selectedKey)) return;
    const origin = activeSettings(view);
    if (origin && view.user_action && ['settings.submit', 'settings.invoke'].includes(method)) {
      return sendContinuation(origin, method, { ...params, draft_id: view.draft_id, interaction_id: view.interaction_id });
    }
    if (view.busy || origin?.settingsCancellation || method === 'settings.cancel_action') return;
    return act(async () => {
      const effect = method === 'settings.retry_publication' ? 'publication_retry'
        : method === 'settings.apply' ? 'settings' : undefined;
      const project = selected?.owner === 'Project' ? selected.project : undefined;
      const { draft_id: draftId, workerId } = view;
      if (pathInput) {
        let current = view;
        const { selection, path, isCurrent } = pathInput;
        for (const action_id of selection.invoke_actions) {
          if (!isCurrent() || current.user_action || !current.entries.some(row =>
            row.id === action_id && row.enabled && row.kind === 'data_sheet')) return;
          const step = await managementRequest<SettingsView>('settings.invoke', { draft_id: draftId, action_id }, workerId);
          feedback(step);
          if (step.workerId !== workerId || step.result?.draft_id !== draftId || step.settled) return;
          current = step.result;
          keepView({ ...current, workerId });
          if (step.outcome !== 'success' || current.closed || current.busy) return;
        }
        if (!isCurrent()) return;
        if (method === 'settings.submit') {
          const action = current.user_action;
          if (action?.kind !== 'input' || action.protected || !action.types.includes('string') ||
              action.continuation !== method || (selection.field_id && selection.field_id !== action.setting_id)) return;
          params = { value: path };
        } else if (method === 'settings.set' && selection.field_id && !current.user_action) {
          params = { field_id: selection.field_id, value: path };
        } else return;
      }
      if (effect) {
        live.intent = observer.beginRequest({ draftId, workerId, action: method, effect, project });
      }
      const jobId = projectJobId();
      const reply = await managementRequest<SettingsView>(method, { ...params, draft_id: draftId }, workerId,
        jobId, jobUpdates(jobId, effect, project, true))
        .catch(error => {
          if (view.execution && method === 'settings.apply' && !error?.unsent) {
            setDrafts(current => current[selectedKey]?.draft_id === draftId &&
              current[selectedKey]?.workerId === workerId
              ? { ...current, [selectedKey]: { ...view, reopen: true } } : current);
          }
          failedJob(jobId, error);
          throw error;
        });
      const next = reply.result;
      const id = effect && reply.outcome === 'accepted' && reply.workerId === workerId && next?.draft_id === draftId
        ? next.operation_id : undefined;
      const intent = live.intent;
      if (intent) {
        observer.requestResponse(intent, { ...reply, diagnostic: reply.diagnostic ?? next?.diagnostic }, id);
        if (id) observer.bind(id, effect === 'publication_retry' ? effect : 'settings_apply', {
          draftId, workerId, jobId, live: true, effect, project, interactionId: next?.interaction_id,
        });
        live.intent = undefined;
      }
      feedback(reply);
      if (next && reply.workerId === workerId && next.draft_id === draftId) {
        const saved = method === 'settings.apply' && reply.outcome === 'success' &&
          next.closed && !next.diagnostic && !next.operation_id && !reply.settled;
        keepView({ ...next, workerId, saved, unchanged: method === 'settings.review' && reply.outcome === 'unchanged' }, selectedKey, view);
      }
      else if (!live.lost.has(workerId)) {
        const current = await managementRequest<SettingsView>('settings.view',
          { draft_id: draftId, language: language.current }, workerId,
          undefined, undefined, { operationId: projectOperationId(jobId) });
        if (current.workerId === workerId && current.result?.draft_id === draftId) {
          keepView({ ...current.result, workerId }, selectedKey, view);
        }
      }
      if (!reply.settled) jobFeedback(jobId, reply.outcome);
      follow(reply, draftId, next?.interaction_id, id, result => {
        if (!next || result.workerId !== workerId || reply.workerId !== workerId || next.draft_id !== draftId) return;
        const expected = { ...next, workerId };
        const settled = result.draft as SettingsView | undefined;
        if (settled && settled.draft_id === draftId && (!id || (settled.operation_id === id &&
            settled.interaction_id === next.interaction_id))) {
          keepView({ ...settled, workerId }, undefined, id ? expected : undefined);
        } else if (result.operation && result.operation.request_id === id && !live.lost.has(workerId)) {
          keepView({ ...expected, closed: true, busy: false, entries: [] }, undefined, expected);
        }
      }, next);
    });
  }

  async function localizeSettings(previous: SettingsView, locale: Appearance['language']) {
    if (!selectedKey || live.pending || activeSettings(previous)?.settingsCancellation || live.lost.has(previous.workerId)) return;
    const { result } = await managementRequest<SettingsView>('settings.view',
      { draft_id: previous.draft_id, language: locale }, previous.workerId);
    if (!result || result.draft_id !== previous.draft_id || result.interaction_id !== previous.interaction_id ||
        result.review_id !== previous.review_id || result.busy || result.language !== language.current ||
        live.lost.has(previous.workerId)) return;
    setDrafts(current => current[selectedKey] === previous
      ? { ...current, [selectedKey]: { ...result, workerId: previous.workerId } } : current);
  }

  function reorder(source: string, destination: string) {
    if (source === destination) return;
    return act(async () => {
      const captured = await managementRequest<OrderCapture>('projects.order.capture');
      const capture = captured.result;
      if (!capture) { feedback(captured); return; }
      const requested = moveProject(capture, source, destination);
      if (!requested) {
        await releaseProjectOrder(captured.workerId, capture.order_id);
        keepProjects(capture);
        setIssue(msg('project.orderChanged'));
        return;
      }
      const reply = await managementRequest<ProjectList>('projects.order.apply',
        { order_id: capture.order_id, projects: requested }, captured.workerId).finally(() =>
        releaseProjectOrder(captured.workerId, capture.order_id).catch(() => {}));
      setOutcome(reply.outcome);
      if (reply.result) {
        ++live.listRevision;
        keepProjects({ repositories: capture.repositories, ...reply.result });
      } else if (reply.diagnostic?.failure_code === 'RUNNER_CONFIG_PROJECT_ORDER_CONFLICT') {
        await refreshProjects();
        setIssue(msg('project.orderChanged'));
      } else if (reply.diagnostic) {
        setDiagnostic(reply.diagnostic);
      }
    });
  }

  function canInspect(id: string) {
    const item = observer.attempts.get(id);
    return !item || item.key === item.operation.request_id || !live.lost.has(item.workerId!);
  }
  function selectSettingsDraft(draftId: string, workerId?: number) {
    const project = projects.find(item => drafts[projectKey(item)]?.draft_id === draftId &&
      drafts[projectKey(item)]?.workerId === workerId);
    if (project) setSelected(project);
    return !!project;
  }
  function inspect(id: string) {
    if (!canInspect(id)) return;
    const active = [...live.executions.values()].find(job => job.operationKey === id);
    const item = observer.attempts.get(id)?.operation;
    if (active && item && !item.terminal) return sendContinuation(active, 'operations.get', { operation_id: item.request_id });
    return observer.inspect(id);
  }
  function cancel(id: string) {
    const item = observer.attempts.get(id)?.operation;
    if (!canInspect(id) || !item?.cancellable || item.terminal) return;
    const origin = [...live.executions.values()].find(job => job.operationKey === id);
    if (origin) return sendContinuation(origin, 'operations.cancel', { operation_id: item.request_id });
  }
  async function sendContinuation(origin: ActiveProjectJob, method: string, params: Record<string, unknown>) {
    if (origin.continuing) return;
    origin.continuing = true;
    try {
      const reply = await continueProject(origin.jobId, origin.workerId, method, params);
      if (reply && live.executions.get(origin.jobId) === origin) {
        if (method === 'settings.cancel_action' && reply.outcome === 'unverified' && origin.settingsCancellation) {
          reviseJob(origin.jobId, row => row && { ...row, detail: msg('project.cancelCleanupUnverified') });
        } else feedback(reply);
      }
    } catch (error) { setIssue(errorText(error)); }
    finally { origin.continuing = false; }
  }
  async function cancelJob(jobId: string) {
    try {
      const origin = live.executions.get(jobId);
      if (origin?.operationKey) await cancel(origin.operationKey);
      else if (origin) {
        const action = origin.settingsCancellation;
        if (action && !live.lost.has(origin.workerId)) {
          await sendContinuation(origin, action.continuation,
            { draft_id: origin.draftId, interaction_id: action.interaction_id });
        }
      }
      else await cancelQueuedProject(jobId);
    } catch (error) { setIssue(errorText(error)); }
  }
  function refreshOverview() {
    return act(async () => {
      const results = await Promise.allSettled([refreshProjects(undefined, true), (async () => {
        const reply = await managementRequest<{ operations: Operation[] }>('operations.list');
        if (!reply.result) throw new Error(diagnosticText(reply.diagnostic) || reply.outcome);
        if (!live.draining) observer.load(reply.result.operations, reply.workerId);
      })()]);
      const failed = results.find(result => result.status === 'rejected');
      if (failed) throw failed.reason;
    });
  }
  function clearFeedback() {
    setIssue(undefined);
    setDiagnostic(undefined);
    setOutcome(undefined);
  }
  return { appearance, methods, projects, repositories, selected, view, pending: pending || !!godot.busy,
    ready, godot, connectionIssue, issue, diagnostic, outcome, observer,
      registrations: registration.views, registrationRequests: registration.requests,
      registrationEntryForDraft: registration.entryForDraft,
    openRegistration, editRegistration, canRegister,
    registrationNavigation: registrationCapabilities?.navigation?.method === 'registration.navigate' &&
      methods.includes('registration.navigate') ? registrationCapabilities.navigation.kinds : undefined,
    registrationFieldEdit: registrationCapabilities?.field_edit?.method === 'registration.set' &&
      methods.includes('registration.set') ? registrationCapabilities.field_edit.kinds : undefined,
    registrationRefreshing: registration.refreshing, canRefreshRegistration,
    leaveClosedRegistrationSelector: registration.leaveClosedSelector,
    refreshRegistration: (kind: RegistrationEntryPoint) => act(() => refreshRegistration(kind)),
    registrationCurrent: (kind: RegistrationEntryPoint, view: RegistrationView) =>
      live.connected && !live.draining && !live.pending && !view.closed && !view.busy && !view.unavailable &&
      sameRegistrationInteraction(registration.currentView(kind), view),
    localizeSettings, localizeRegistration: registration.localize,
    jobs,
    settingsJobDetail: currentSettingsJob && jobs[currentSettingsJob.jobId]?.detail,
    cancelSettings: view && settingsCancellation(view, view.interaction_id) && activeSettings(view)?.settingsCancellation
      ? () => { const origin = activeSettings(view); if (origin) void cancelJob(origin.jobId); } : undefined,
    activity: currentActivity?.event, releaseDiagnostic: currentActivity?.releaseDiagnostic,
    connect, openSettings, selectSettingsDraft, scm, reopen: requiresReopen(view),
    deselect: () => setSelected(undefined), edit, reorder, cancel, inspect, canInspect, refreshOverview, clearFeedback };
}
