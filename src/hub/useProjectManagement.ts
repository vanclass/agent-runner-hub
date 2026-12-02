
import { useEffect, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { errorText, initializeHubLanguage, msg, type HubText } from './i18n';
import {
  connectProjectManagement, managementAppearanceEvent, managementRequest, projectKey, readManagementAppearance,
  subscribeProjectManagement, type Appearance, type Diagnostic, type ManagementEvent, type Operation,
  type ProjectIdentity, type SettingsView,
} from './projectManagement';

type ProjectList = { projects: ProjectIdentity[] };
type OrderCapture = ProjectList & { order_id: string };
const observationLimit = 120_000;

export function diagnosticText(diagnostic: Diagnostic | undefined) {
  if (!diagnostic) return '';
  return [diagnostic.failure_code, diagnostic.actual_result, diagnostic.recommended_next_action]
    .filter(value => value != null && value !== '').map(value => typeof value === 'string' ? value : JSON.stringify(value))
    .join('\n');
}

export function useProjectManagement() {
  const [appearance, setAppearance] = useState<Appearance>({ theme: 'light', language: 'en' });
  const [methods, setMethods] = useState<string[]>([]);
  const [projects, setProjects] = useState<ProjectIdentity[]>([]);
  const [selected, setSelected] = useState<ProjectIdentity>();
  const [drafts, setDrafts] = useState<Record<string, SettingsView>>({});
  const [operations, setOperations] = useState<Record<string, Operation>>({});
  const [pending, setPending] = useState(false);
  const [connectionIssue, setConnectionIssue] = useState<HubText>();
  const [issue, setIssue] = useState<HubText>();
  const [outcome, setOutcome] = useState<string>();
  const [activity, setActivity] = useState<Record<string, ManagementEvent>>({});
  const live = useRef<{
    connected: boolean; pending: boolean; observations: Map<string, string | undefined>;
    knownOperations: Map<string, string | undefined>; interactions: Set<string>;
    version: number; timers: Set<number>;
  }>({ connected: false, pending: false, observations: new Map(), knownOperations: new Map(),
    interactions: new Set(), version: 0, timers: new Set() }).current;

  const selectedKey = selected && projectKey(selected);
  const view = selectedKey ? drafts[selectedKey] : undefined;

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

  function keepOperations(items: Operation[]) {
    setOperations(current => {
      const next = { ...current };
      for (const item of items) next[item.request_id] = item;
      return next;
    });
  }

  async function refreshDraft(draftId: string) {
    const version = live.version;
    const reply = await managementRequest<SettingsView>('settings.view', { draft_id: draftId });
    if (version === live.version && reply.result) keepView(reply.result);
    return reply.result;
  }

  function later(run: () => void, delay: number) {
    const timer = window.setTimeout(() => { live.timers.delete(timer); run(); }, delay);
    live.timers.add(timer);
  }

  function observe(id: string, draftId?: string) {
    draftId ??= live.knownOperations.get(id);
    live.knownOperations.set(id, draftId);
    if (live.observations.has(id)) {
      if (draftId) live.observations.set(id, draftId);
      return;
    }
    live.observations.set(id, draftId);
    const deadline = Date.now() + observationLimit;
    const version = live.version;
    async function poll() {
      if (!live.connected || version !== live.version) return;
      try {
        const reply = await managementRequest<{ operation: Operation }>('operations.get', { operation_id: id });
        if (version !== live.version) return;
        const item = reply.result?.operation;
        if (!item) throw new Error(diagnosticText(reply.diagnostic) || reply.outcome);
        keepOperations([item]);
        if (!item.terminal && item.outcome !== 'unverified' && Date.now() < deadline) {
          later(() => void poll(), 500);
          return;
        }
        const draft = live.observations.get(id);
        live.observations.delete(id);
        if (draft) await refreshDraft(draft);
      } catch (error) {
        if (version !== live.version) return;
        live.observations.delete(id);
        setIssue(errorText(error));
      }
    }
    void poll();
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
        if (updated?.busy && updated.interaction_id === id && Date.now() < deadline) {
          later(() => void poll(), 500);
          return;
        }
      } catch (error) { if (version === live.version) setIssue(errorText(error)); }
      live.interactions.delete(id!);
    }
    void poll();
  }

  function receive(event: ManagementEvent) {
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
    if (!live.connected) return;
    if (event.operation_id) {
      observe(event.operation_id, event.draft_id ?? undefined);
    } else if (event.draft_id && (event.event === 'completion' || event.event === 'user_action' || event.event === 'release_result')) {
      void refreshDraft(event.draft_id).catch(error => setIssue(errorText(error)));
    }
  }

  function disconnect(reason: unknown) {
    live.connected = false;
    ++live.version;
    live.observations.clear();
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
    try {
      const supported = await connectProjectManagement();
      const [list, retained] = await Promise.all([
        managementRequest<ProjectList>('projects.list'),
        managementRequest<{ operations: Operation[] }>('operations.list'),
      ]);
      if (!list.result) throw new Error(diagnosticText(list.diagnostic) || list.outcome);
      live.connected = true;
      setMethods(supported);
      setDrafts({});
      setActivity({});
      setProjects(list.result.projects);
      if (retained.result) {
        const items = retained.result.operations;
        // List gives membership; get recovers the outcome of the same exact requests.
        setOperations({});
        keepOperations(items);
        const recovery = new Set([...live.knownOperations.keys(),
          ...items.filter(item => !item.terminal).map(item => item.request_id)]);
        for (const id of recovery) {
          live.knownOperations.set(id, undefined);
          observe(id);
        }
      } else {
        setIssue(diagnosticText(retained.diagnostic) || retained.outcome);
      }
    } catch (error) {
      disconnect(error);
    } finally {
      live.pending = false;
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
        else receive(notice.record);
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
    setOutcome(undefined);
    try { await run(); }
    catch (error) {
      setIssue(errorText(error));
      if (typeof error === 'object' && error && 'request_id' in error) setOutcome('unverified');
    } finally {
      live.pending = false;
      setPending(false);
    }
  }

  async function request<T>(method: string, params?: Record<string, unknown>) {
    const reply = await managementRequest<T>(method, params);
    setOutcome(reply.outcome);
    if (reply.diagnostic) setIssue(diagnosticText(reply.diagnostic));
    return reply.result;
  }

  function openSettings(project: ProjectIdentity) {
    const key = projectKey(project);
    setSelected(project);
    const existing = drafts[key];
    if (existing && !existing.closed) return act(async () => { await refreshDraft(existing.draft_id); });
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
      const result = await request<SettingsView>(method, { draft_id: view.draft_id, ...params });
      if (result) {
        keepView(result, selectedKey);
        if (result.operation_id && !operations[result.operation_id]?.terminal) {
          observe(result.operation_id, result.draft_id);
        }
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
      const applied = await request<ProjectList>('projects.order.apply', { order_id: capture.order_id, projects: requested });
      setProjects(applied?.projects ?? capture.projects);
    });
  }

  function inspect(id: string) { return act(async () => { observe(id); }); }
  function cancel(id: string) {
    if (!operations[id]?.cancellable || operations[id]?.terminal) return;
    return act(async () => {
      await request('operations.cancel', { operation_id: id });
      observe(id);
    });
  }
  return { appearance, methods, projects, selected, view, pending, connectionIssue, issue, outcome, operations,
    activity: view && activity[view.draft_id], connect, openSettings, edit, reorder, cancel, inspect };
}
