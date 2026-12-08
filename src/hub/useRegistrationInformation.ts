import { useRef, useState } from 'react';
import type { MessageKey } from './i18n';
import type { Diagnostic, RegistrationView, SettingsEntry } from './projectManagement';
import type { RegistrationEdit } from './useProjectRegistration';

const newInformation = 'new_project_information';
const linkInformation = 'link_existing_project_information';
const linkFolder = 'link_existing_project_folder';
const folderId = '__project_folder__';
const folderAction = '__folder_path__';
const productId = 'project.metadata.product_name';

const labels: Record<string, MessageKey> = {
  __project_id__: 'project.nameField',
  __link_project_id__: 'project.nameField',
  [productId]: 'project.productField',
  'project.metadata.company_name': 'project.organizationField',
  [folderId]: 'project.folderStep',
};

const stagedValue = (entry: SettingsEntry) => entry.id === folderAction ? folderId : entry.id;

function field(entry: SettingsEntry) {
  const id = stagedValue(entry);
  return entry.field?.id === id && entry.field.type === 'string' && !entry.field.protected &&
    (entry.kind === 'scalar' || entry.kind === 'disabled' || entry.id === folderAction) && labels[id];
}

function editable(entry: SettingsEntry) {
  return !!field(entry) && entry.enabled && !!entry.field?.editable;
}

function inputFor(view: RegistrationView, id?: string) {
  const input = view.user_action;
  if (input?.kind === 'input' && !input.protected && input.setting_id === id &&
      input.continuation === 'registration.submit' && input.types.includes('string') &&
      (input.accepted_value == null || typeof input.accepted_value === 'string')) return input;
}

type FieldIssue = { id: string; diagnostic?: Diagnostic; guidance?: string; unverified?: boolean };

export function useRegistrationInformation(view: RegistrationView, edit: RegistrationEdit, locked: boolean) {
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [issue, setIssue] = useState<FieldIssue>();
  const [advanceIssue, setAdvanceIssue] = useState(false);
  const [snapshot, setSnapshot] = useState<{ phase: string; entries: SettingsEntry[] }>();
  const [working, setWorking] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const running = useRef(false);

  const phase = view.phase ?? view.screen;
  const isInformation = phase === newInformation || phase === linkInformation;
  const isLinkedFolder = phase === linkFolder;
  const pendingId = view.user_action?.kind === 'input' ? view.user_action.setting_id : undefined;
  const pendingInline = snapshot?.phase === phase && !!inputFor(view, pendingId) &&
    snapshot.entries.some(entry => stagedValue(entry) === pendingId && field(entry));
  const source = view.screen === phase && (isInformation || isLinkedFolder) ? view.entries : [];
  const entries = snapshot?.phase === phase && (working || pendingInline) ? snapshot.entries : source;
  const fields = entries.filter(entry => !!field(entry) &&
    (entry.id !== folderAction || (isLinkedFolder && 'project_folder' in view)));
  const folder = fields.find(entry => stagedValue(entry) === folderId);
  const acceptedFolder = isLinkedFolder && folder && editable(folder) && !view.user_action
    ? view.project_folder || undefined : undefined;
  const next = isInformation ? entries.find(entry => entry.id === 'continue') : undefined;
  const hasEdits = fields.some(entry => editable(entry) && draft[stagedValue(entry)] !== undefined);
  const inline = fields.length > 0;
  const formLocked = locked || working || !!issue?.unverified;

  function change(id: string, value: string) {
    setDraft(current => ({ ...current, [id]: value }));
    setIssue(current => current?.id === id ? undefined : current);
    setAdvanceIssue(false);
  }

  function clear(id: string) {
    setDraft(current => {
      const remaining = { ...current };
      delete remaining[id];
      return remaining;
    });
    setIssue(current => current?.id === id ? undefined : current);
  }

  async function run(current: RegistrationView, method: string, params?: Record<string, unknown>, id?: string) {
    const admission = await edit(method, params, current);
    const result = await admission?.settled;
    if (result?.operation?.terminal && result.outcome === 'success' && result.view) return result.view;
    if (id && result?.outcome !== 'unsent' && result?.outcome !== 'cancelled') setIssue({
      id, diagnostic: result?.diagnostic, guidance: result?.view?.guidance,
      unverified: !result?.view || result.outcome === 'unverified' });
  }

  function start() {
    if (formLocked || running.current) return false;
    running.current = true;
    setWorking(true);
    setIssue(undefined);
    setAdvanceIssue(false);
    return true;
  }

  function finish() {
    running.current = false;
    setWorking(false);
  }

  async function continueRegistration() {
    if (!start()) return;
    setSnapshot({ phase, entries });
    let current = view;
    try {
      const staged = fields.filter(entry => draft[stagedValue(entry)] !== undefined);
      if (!staged.length && folder && acceptedFolder) staged.push(folder);
      // A rejected input still owns the interaction. Correct it before opening another field.
      const order = pendingInline
        ? [...staged.filter(entry => stagedValue(entry) === pendingId),
           ...staged.filter(entry => stagedValue(entry) !== pendingId)]
        : staged;
      for (const entry of order) {
        const id = stagedValue(entry);
        if (!inputFor(current, id)) {
          const action = current.entries.find(row => row.id === entry.id);
          if (!action || !editable(action)) { setIssue({ id }); return; }
          const opened = await run(current, 'registration.invoke', { action_id: action.id }, id);
          if (!opened) return;
          current = opened;
          if (phase === newInformation && id === folderId && (current.phase ?? current.screen) === phase &&
              !current.user_action &&
              current.entries.some(row => row.id === folderAction && row.kind === 'path_action' && row.enabled)) {
            const typed = await run(current, 'registration.invoke', { action_id: folderAction }, id);
            if (!typed) return;
            current = typed;
          }
        }
        const input = inputFor(current, id);
        if (!input || (current.phase ?? current.screen) !== phase) { setIssue({ id }); return; }
        const updated = await run(current, input.continuation, { value: draft[id] ?? acceptedFolder }, id);
        if (!updated) return;
        current = updated;
        if (isLinkedFolder && !current.project_folder) { setIssue({ id, unverified: true }); return; }
        clear(id);
        if (current.closed || (current.phase ?? current.screen) !== phase) {
          setBrowsing(false);
          return;
        }
        if (current.screen === phase) setSnapshot({ phase, entries: current.entries });
      }
      if (isInformation) {
        if (!current.user_action && current.entries.some(row => row.id === 'continue' && row.enabled)) {
          await run(current, 'registration.invoke', { action_id: 'continue' });
        } else {
          setAdvanceIssue(true);
        }
      }
    } finally {
      finish();
    }
  }

  async function browse() {
    if (!folder || !start()) return;
    try {
      const current = pendingInline ? await run(view, 'registration.back', undefined, folderId) : view;
      if (!current) return;
      if (isLinkedFolder && current.screen === linkFolder) {
        setBrowsing(value => pendingInline || !value);
        return current;
      } else if (current.screen === newInformation && current.entries.some(entry => entry.id === folderId && editable(entry))) {
        return await run(current, 'registration.invoke', { action_id: folderId }, folderId);
      }
    } finally {
      finish();
    }
  }

  async function chooseFolder(entry: SettingsEntry) {
    if (!start()) return;
    try {
      const updated = await run(view, 'registration.invoke', { action_id: entry.id });
      if (updated && (isLinkedFolder ? (updated.phase ?? updated.screen) !== linkFolder
        : updated.screen === newInformation)) {
        clear(folderId);
        setBrowsing(false);
        return updated;
      }
    } finally {
      finish();
    }
  }

  function inputValue(entry: SettingsEntry) {
    const id = stagedValue(entry);
    const scalar = id === productId ? undefined : inputFor(view, id);
    const accepted = scalar?.accepted_value ?? (isLinkedFolder ? view.project_folder : entry.field?.value);
    return draft[id] ?? (typeof accepted === 'string' ? accepted : '');
  }

  const visibleEntries = (working && inline ? entries : view.entries).filter(entry => {
    if (fields.some(row => row.id === entry.id) || (inline && entry.id === 'continue')) return false;
    if (entry.id === folderAction && phase === newInformation) return false;
    return !isLinkedFolder || !folder || browsing;
  });

  return {
    fields: fields.map(entry => ({
      id: stagedValue(entry), label: labels[stagedValue(entry)], value: inputValue(entry),
      editable: editable(entry), issue: issue?.id === stagedValue(entry) ? issue : undefined,
    })),
    projectName: draft.__project_id__ ?? draft.__link_project_id__ ?? view.project_id,
    productId, folderId, formLocked, working, browsing, pendingInline, visibleEntries,
    folderIssue: !inline && isLinkedFolder && view.screen === linkFolder,
    showContinue: inline && (!!next || isLinkedFolder),
    canContinue: !formLocked && (isLinkedFolder ? hasEdits || !!acceptedFolder
      : !!next?.enabled || hasEdits || pendingInline),
    continueLabel: next?.label, advanceIssue, change, browse, continueRegistration,
    chooseFolder: (phase === newInformation && !!view.directory && !inline) || (isLinkedFolder && browsing)
      ? chooseFolder : undefined,
  };
}
