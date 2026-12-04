
import { useEffect, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { errorText, initializeHubLanguage, msg, type HubText } from './i18n';
import { useProjectRegistration, type RegistrationEntryPoint } from './useProjectRegistration';
import {
  connectProjectManagement, managementAppearanceEvent, managementRequest, projectKey, readManagementAppearance,
  subscribeProjectManagement, type Appearance, type Diagnostic, type ManagementEvent, type ManagementResponse, type Operation,
  type ProjectIdentity, type SettingsView,
} from './projectManagement';
import { ProjectOperationObservation } from './ProjectOperationObservation';
import type { ProjectEffect } from './projectManagementResults';
import { diagnosticText } from './ProjectDiagnostic';

type ProjectList = { projects: ProjectIdentity[] };
type OrderCapture = ProjectList & { order_id: string };
type SettingsRename = { from: string; to: string; draftId: string };
const observationLimit = 120_000;

function settingsRename(item: Operation, draftId: string): SettingsRename | undefined {
  const result = item.result;
  if (result && typeof result === 'object' && !Array.isArray(result) && item.project &&
      result.renamed_from === item.project && typeof result.project_identity === 'string') {
    return { from: item.project, to: result.project_identity, draftId };
  }
  const rename = item.evidence?.filter(event => event.boundary === 'identity_rename_completed').at(-1)?.payload;
  if (rename && typeof rename === 'object' && !Array.isArray(rename) && item.project &&
      typeof rename.identity === 'string') return { from: item.project, to: rename.identity, draftId };
}

export function useProjectManagement() {
  const registration = useProjectRegistration();
  const [appearance, setAppearance] = useState<Appearance>({ theme: 'light', language: 'en' });
  const [methods, setMethods] = useState<string[]>([]);
  const [projects, setProjects] = useState<ProjectIdentity[]>([]);
  const [selected, setSelected] = useState<ProjectIdentity>();
  const [drafts, setDrafts] = useState<Record<string, SettingsView>>({});
  const [, redraw] = useState(0);
  const settle = useRef<(item: Operation, draft?: string) => Promise<void>>();
  const [observer] = useState(() => new ProjectOperationObservation(() => redraw(value => value + 1),
    (item, draft) => settle.current!(item, draft), error => setIssue(errorText(error))));
  const [pending, setPending] = useState(false);
  const [connectionIssue, setConnectionIssue] = useState<HubText>();
  const [issue, setIssue] = useState<HubText>();
  const [diagnostic, setDiagnostic] = useState<Diagnostic>();
  const [outcome, setOutcome] = useState<string>();
  const [activity, setActivity] = useState<Record<string, ManagementEvent>>({});
  const live = useRef<{
    connected: boolean; pending: boolean; interactions: Set<string>;
    version: number; listRevision: number; timers: Set<number>;
    registrationOperations: Map<string, number>;
    intent?: ReturnType<ProjectOperationObservation['beginRequest']>;
  }>({ connected: false, pending: false,
    interactions: new Set(), version: 0, listRevision: 0, timers: new Set(),
    registrationOperations: new Map() }).current;

  const selectedKey = selected && projectKey(selected);
  const view = selectedKey ? drafts[selectedKey] : undefined;

  function keepProjects(items: ProjectIdentity[], rename?: SettingsRename) {
    const renamed = rename && items.find(item => item.owner === 'Project' && item.project === rename.to);
    setProjects(items);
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
    if (rename && renamed?.owner === 'Project') setDrafts(current => {
      const oldKey = projectKey({ ...renamed, project: rename.from });
      if (current[oldKey]?.draft_id !== rename.draftId) return current;
      const nextKey = projectKey(renamed);
      if (oldKey === nextKey || current[nextKey]) return current;
      const next = { ...current, [nextKey]: current[oldKey] };
      delete next[oldKey];
      return next;
    });
  }

  async function refreshProjects(rename?: SettingsRename) {
    const revision = ++live.listRevision;
    const version = live.version;
    const reply = await managementRequest<ProjectList>('projects.list');
    if (version !== live.version || revision !== live.listRevision) return;
    if (!reply.result) throw new Error(diagnosticText(reply.diagnostic) || reply.outcome);
    keepProjects(reply.result.projects, rename);
  }

  function keepView(result: SettingsView, key?: string) {
    setDrafts(current => {
      const target = key ?? Object.keys(current).find(item => current[item].draft_id === result.draft_id);
      if (!target) return current;
      const next = { ...current };
      if (result.closed && !result.diagnostic && !result.operation_id) delete next[target];
      else next[target] = result;
      return next;
    });
  }

  async function refreshDraft(draftId: string) {
    const version = live.version;
    const reply = await managementRequest<SettingsView>('settings.view', { draft_id: draftId });
    if (version === live.version && reply.result) keepView(reply.result);
    return reply.result;
  }

  settle.current = async (item, draftId) => {
    if (!live.connected) return;
    if (item.draft_id && live.registrationOperations.get(item.request_id) === live.version) {
      const updated = await registration.settle(item);
      if (!updated) return;
      if (updated.closed && updated.result != null) await refreshProjects();
    } else if (draftId && (item.operation === 'settings_apply' || item.operation === 'publication_retry')) {
      const version = live.version;
      await refreshDraft(draftId);
      if (version === live.version && item.operation === 'settings_apply') {
        await refreshProjects(settingsRename(item, draftId));
      }
    }
  };

  function later(run: () => void, delay: number) {
    const timer = window.setTimeout(() => { live.timers.delete(timer); run(); }, delay);
    live.timers.add(timer);
  }

  function observeInteraction(view: SettingsView) {
    const id = view.interaction_id;
    if (!id || live.interactions.has(id)) return;
    live.interactions.add(id);
    const version = live.version;
    const deadline = Date.now() + observationLimit;
    async function poll() {
      if (!live.connected || version !== live.version) return;
      try {
        const updated = await refreshDraft(view.draft_id);
        if (updated?.busy && !updated.operation_id && updated.interaction_id === id && Date.now() < deadline) {
          later(() => void poll(), 500);
          return;
        }
      } catch (error) { if (version === live.version) setIssue(errorText(error)); }
      live.interactions.delete(id!);
    }
    void poll();
  }

  function receive(event: ManagementEvent) {
    if (!live.connected) return;
    const registrationEvent = !!registration.entryForDraft(event.draft_id);
    if (event.operation_id) observer.receive(event, registrationEvent, live.intent);
    if (registrationEvent) return;
    if (event.draft_id) {
      if (event.event === 'completion' || event.event === 'guidance' || event.event === 'user_action'
        || event.event === 'progress') {
        const id = event.draft_id;
        setActivity(current => {
          const previous = current[id];
          if (previous?.interaction_id === event.interaction_id &&
            (previous.event === 'completion' || (previous.event === 'user_action' && event.event === 'progress'))) return current;
          return { ...current, [id]: event };
        });
      }
    }
    if (!event.operation_id && event.draft_id &&
      (event.event === 'completion' || event.event === 'user_action' || event.event === 'release_result')) {
      void refreshDraft(event.draft_id).catch(error => setIssue(errorText(error)));
    }
  }

  function disconnect(reason: unknown) {
    live.connected = false;
    ++live.version;
    registration.disconnect();
    observer.disconnect({ failure_code: 'PROJECT_MANAGEMENT_CONNECTION_LOST' });
    live.interactions.clear();
    for (const timer of live.timers) window.clearTimeout(timer);
    live.timers.clear();
    setMethods([]);
    setConnectionIssue(errorText(reason));
  }

  async function connect() {
    if (live.pending) return;
    live.pending = true;
    setPending(true);
    setIssue(undefined);
    setConnectionIssue(undefined);
    const version = live.version;
    try {
      const supported = await connectProjectManagement();
      const [list, retained] = await Promise.all([
        managementRequest<ProjectList>('projects.list'),
        managementRequest<{ operations: Operation[] }>('operations.list'),
      ]);
      if (version !== live.version) return;
      if (!list.result) throw new Error(diagnosticText(list.diagnostic) || list.outcome);
      live.connected = true;
      setMethods(supported);
      setDrafts({});
      setActivity({});
      keepProjects(list.result.projects);
      if (retained.result) {
        observer.load(retained.result.operations);
      } else {
        setIssue(diagnosticText(retained.diagnostic) || retained.outcome);
      }
    } catch (error) {
      disconnect(error);
    } finally {
      live.pending = false;
      live.intent = undefined;
      setPending(false);
    }
  }

  useEffect(() => {
    let disposed = false;
    const applyAppearance = (value: Appearance) => {
      if (disposed || !value) return;
      initializeHubLanguage(value.language);
      setAppearance(value);
    };
    const subscriptions = [
      listen<Appearance>(managementAppearanceEvent, event => applyAppearance(event.payload)),
      subscribeProjectManagement(notice => {
        if (disposed) return;
        if (notice.kind === 'failure') disconnect(notice.failure);
        else if (notice.kind === 'drained') {
          live.connected = false;
          observer.drain();
        } else receive(notice.record);
      }),
    ];
    void Promise.all(subscriptions).then(async () => {
      const value = await readManagementAppearance();
      applyAppearance(value);
      if (!disposed) await connect();
    }).catch(error => { if (!disposed) disconnect(error); });
    return () => {
      disposed = true;
      for (const subscription of subscriptions) void subscription.then(stop => stop(), () => {});
      for (const timer of live.timers) window.clearTimeout(timer);
      live.timers.clear();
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
      setIssue(errorText(error));
      if (live.intent) observer.requestFailed(live.intent, error);
      else if (typeof error === 'object' && error && 'request_id' in error) setOutcome('unverified');
    } finally {
      live.pending = false;
      live.intent = undefined;
      setPending(false);
    }
  }

  async function request<T>(method: string, params?: Record<string, unknown>,
    observeReply?: (reply: ManagementResponse<T>) => void) {
    const version = live.version;
    const reply = await managementRequest<T>(method, params);
    observeReply?.(reply);
    if (version !== live.version) return;
    setOutcome(reply.outcome);
    setDiagnostic(reply.diagnostic);
    return reply.result;
  }

  function openRegistration(kind: RegistrationEntryPoint) {
    if (registration.views[kind] && !registration.views[kind]?.closed) return;
    return act(async () => {
      const version = live.version;
      const reply = await registration.open(kind);
      if (version !== live.version) return;
      setOutcome(reply.outcome);
      setDiagnostic(reply.diagnostic);
    });
  }

  async function editRegistration(kind: RegistrationEntryPoint, method: string, params?: Record<string, unknown>) {
    const view = registration.views[kind];
    if (!view || view.busy || view.closed || view.unavailable) return;
    let acceptedId: string | undefined;
    await act(async () => {
      const action = params?.action_id;
      const executes = method === 'registration.invoke' && view.entries.some(row =>
        row.id === action && row.enabled && (view.selection_executes ||
          (view.kind === 'new' ? ['start', 'retry', 'recheck', 'continue_fallback'] : ['link', 'retry'])
            .some(id => id === action)));
      const review = view.review && typeof view.review === 'object' && !Array.isArray(view.review) ? view.review : {};
      const effect: ProjectEffect | undefined = !executes ? undefined : view.kind === 'new' ? 'create'
        : view.kind === 'unlink' ? 'unlink' : review.operation === 'reconnect' ? 'reconnect' : 'link';
      const project = view.kind === 'unlink' && typeof action === 'string' ? action : view.project_id;
      if (effect && typeof action === 'string') {
        live.intent = observer.beginRequest({ draftId: view.draft_id, action, effect, project });
      }
      const version = live.version;
      await registration.send(kind, method, params, (response, id) => {
        if (version === live.version) {
          setOutcome(response.outcome);
          setDiagnostic(response.diagnostic);
        }
        if (live.intent) observer.requestResponse(live.intent, response, id);
        live.intent = undefined;
        if (id) {
          if (version === live.version) acceptedId = id;
          live.registrationOperations.set(id, version);
          observer.bind(id, view.kind, { draftId: view.draft_id, live: true, effect, project, entryPoint: kind });
        }
      });
    });
    return acceptedId;
  }

  function openSettings(project: ProjectIdentity) {
    const key = projectKey(project);
    setSelected(project);
    const existing = drafts[key];
    if (existing && !existing.closed) return;
    return act(async () => {
      const { owner } = project;
      const result = await request<SettingsView>('settings.open', owner === 'Project'
        ? { owner, project: project.project } : { owner });
      if (result) keepView(result, key);
    });
  }

  function edit(method: string, params: Record<string, unknown> = {}) {
    if (!view || view.closed || !selectedKey) return;
    return act(async () => {
      const apply = method === 'settings.apply' || method === 'settings.retry_publication';
      const project = selected?.owner === 'Project' ? selected.project : undefined;
      if (apply) {
        live.intent = observer.beginRequest({ draftId: view.draft_id, action: method, effect: 'settings', project });
      }
      const result = await request<SettingsView>(method, { draft_id: view.draft_id, ...params }, reply => {
        const intent = live.intent;
        if (!intent) return;
        const next = reply.result;
        const id = next?.draft_id === intent.draftId && next.operation_id !== view.operation_id
          ? next.operation_id : undefined;
        observer.requestResponse(intent, { ...reply, diagnostic: reply.diagnostic ?? next?.diagnostic }, id);
        if (id) observer.bind(id, method === 'settings.retry_publication' ? 'publication_retry' : 'settings_apply', {
          draftId: intent.draftId, live: true, effect: 'settings', project,
        });
        live.intent = undefined;
      });
      if (result) {
        keepView(result, selectedKey);
        // A quick action can emit completion before its response is written.
        if (result.busy && !result.operation_id) observeInteraction(result);
      } else {
        await refreshDraft(view.draft_id);
      }
    });
  }

  function reorder(source: string, destination: string) {
    if (source === destination) return;
    return act(async () => {
      const capture = await request<OrderCapture>('projects.order.capture');
      if (!capture) return;
      const from = capture.projects.findIndex(item => projectKey(item) === source);
      const to = capture.projects.findIndex(item => projectKey(item) === destination);
      if (from < 0 || to < 0) { setProjects(capture.projects); setIssue(msg('project.orderChanged')); return; }
      const requested = capture.projects.slice();
      const [moved] = requested.splice(from, 1);
      requested.splice(to, 0, moved);
      const version = live.version;
      const reply = await managementRequest<ProjectList>('projects.order.apply',
        { order_id: capture.order_id, projects: requested });
      if (version !== live.version) return;
      setOutcome(reply.outcome);
      if (reply.result) {
        ++live.listRevision;
        keepProjects(reply.result.projects);
      } else if (reply.diagnostic?.failure_code === 'RUNNER_CONFIG_PROJECT_ORDER_CONFLICT') {
        await refreshProjects();
        setIssue(msg('project.orderChanged'));
      } else if (reply.diagnostic) {
        setDiagnostic(reply.diagnostic);
      }
    });
  }

  function canInspect(id: string) {
    const version = live.registrationOperations.get(id);
    return version === undefined || version === live.version;
  }
  function selectSettingsDraft(draftId: string) {
    const project = projects.find(item => drafts[projectKey(item)]?.draft_id === draftId);
    if (project) setSelected(project);
    return !!project;
  }
  function inspect(id: string) {
    if (canInspect(id)) return observer.inspect(id);
  }
  function cancel(id: string) {
    const item = observer.attempts.get(id)?.operation;
    if (!canInspect(id) || !item?.cancellable || item.terminal) return;
    return act(async () => {
      await request('operations.cancel', { operation_id: id });
      await observer.inspect(id);
    });
  }
  function refreshOverview() {
    return act(async () => {
      const version = live.version;
      const reply = await managementRequest<{ operations: Operation[] }>('operations.list');
      if (version !== live.version) return;
      if (!reply.result) throw new Error(diagnosticText(reply.diagnostic) || reply.outcome);
      observer.load(reply.result.operations);
    });
  }
  function clearFeedback() {
    setIssue(undefined);
    setDiagnostic(undefined);
    setOutcome(undefined);
  }
  return { appearance, methods, projects, selected, view, pending, connectionIssue, issue, diagnostic, outcome, observer,
    registrations: registration.views, registrationEntryForDraft: registration.entryForDraft,
    registrationUncertain: registration.uncertain, openRegistration, editRegistration,
    activity: view && activity[view.draft_id], connect, openSettings, selectSettingsDraft,
    deselect: () => setSelected(undefined), edit, reorder, cancel, inspect, canInspect, refreshOverview, clearFeedback };
}
