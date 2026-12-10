import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useHubTranslation } from './i18n';
import type { SettingsEntry, Validation } from './projectManagement';

const git = 'project.scm.git.';
const mode = git + 'management_mode';
const token = 'project.git.github_token';
const owner = 'project.git.github_owner';
const textFields = new Set(['repository_name', 'root_branch', 'default_branch'].map(id => git + id));

export const entryLabel = (entry: SettingsEntry) =>
  (entry.semantic_label || entry.label).replace(/^[▸▾]\s*/, '');
export const disclosure = (entry: SettingsEntry) =>
  entry.interaction === 'disclosure' || entry.interaction === 'acquire';

export function actionableValidation(validation?: Validation) {
  return !validation || ['required_action', 'failed', 'unverified', 'cancelled'].includes(validation.state);
}

export function scalarType(entry: SettingsEntry, continuation: string, editors: string[]) {
  const field = entry.field;
  if (!field || field.protected || field.choices?.length || entry.selected != null) return;
  if (!editors.includes(entry.kind) && !textFields.has(entry.id) && field.continuation !== continuation) return;
  if (field.type === 'string' || field.type === 'number' || field.type === 'integer') return field.type;
}

type SelectId = 'project_type' | 'scm' | typeof mode;

function choiceGroup(entry: SettingsEntry): SelectId | undefined {
  if (entry.kind === 'project_type' || entry.kind === 'project_type_choice' ||
      entry.id === 'project_type' || entry.id.startsWith('type:')) return 'project_type';
  if (entry.field?.id === 'scm' || entry.kind === 'scm_choice') return 'scm';
  if (entry.id === mode || entry.parent_id === mode) return mode;
}

function quiet(entry: SettingsEntry, byId: Map<string, SettingsEntry>) {
  const parent = entry.parent_id ? byId.get(entry.parent_id) : undefined;
  const credentialState = byId.get(token)?.validation?.state;
  if (entry.id === 'git_creation_permission' &&
      credentialState !== 'failed' && credentialState !== 'unverified') return true;
  if (entry.id === 'git_organizations_limited' && parent?.id === owner && !actionableValidation(parent.validation)) return true;
  if (entry.validation?.state === 'empty' &&
      (entry.id === 'expand:tools' || entry.id === token + '/existing')) return true;
  return !!parent && textFields.has(parent.id) &&
    ['::direct', '::main', '::same', '::folder'].some(suffix => entry.id === parent.id + suffix);
}

export function useProjectPresentation(page: string, entries: SettingsEntry[]) {
  const expansion = useRef(new Map<string, Map<string, boolean>>());
  const [, render] = useState(0);
  useLayoutEffect(() => {
    let groups = expansion.current.get(page);
    if (!groups) expansion.current.set(page, groups = new Map());
    for (const entry of entries) {
      if (disclosure(entry) && !groups.has(entry.id)) groups.set(entry.id, entry.expanded === true);
    }
  }, [page, entries]);
  const byId = new Map(entries.map(row => [row.id, row]));
  const opened = (entry: SettingsEntry) => expansion.current.get(page)?.get(entry.id) ?? entry.expanded === true;
  const toggle = (entry: SettingsEntry, acquire: (id: string) => void) => {
    const open = !opened(entry);
    expansion.current.get(page)?.set(entry.id, open);
    render(value => value + 1);
    if (open && entry.interaction === 'acquire') acquire(entry.id);
  };
  const flattened = (entry: SettingsEntry) => !!choiceGroup(entry) || textFields.has(entry.id) ||
    entry.id.startsWith('expand:type:');
  function visible(entry: SettingsEntry) {
    let id = entry.parent_id;
    while (id && id !== entry.id) {
      const parent = byId.get(id);
      if (!parent) break;
      if (disclosure(parent) && !flattened(parent) && !opened(parent)) return false;
      id = parent.parent_id;
    }
    return true;
  }
  const shown = new Set<SelectId>();
  const rows = entries.flatMap<{ entry: SettingsEntry; select?: {
    group: SelectId; control?: SettingsEntry; options: SettingsEntry[]; selected?: SettingsEntry;
  } }>(entry => {
    if (!visible(entry) || quiet(entry, byId) || entry.id.startsWith('expand:type:')) return [];
    const group = choiceGroup(entry);
    if (!group) return [{ entry }];
    if (shown.has(group)) return [];
    shown.add(group);
    const members = entries.filter(row => choiceGroup(row) === group);
    const control = members.find(row => row.id === group);
    const choices = members.filter(row => row !== control);
    const selected = choices.find(row => row.selected) ??
      choices.find(row => row.choice != null && row.choice === (control?.field?.value ?? row.field?.value));
    const options = group === 'scm' ? choices.filter(row => row === selected ||
      row.enabled && ['git', 'svn'].includes(String(row.choice))) : choices;
    return [{ entry: control ?? entry, select: { group, control, options, selected } }];
  });
  return { rows, opened, toggle };
}

type Selection = NonNullable<ReturnType<typeof useProjectPresentation>['rows'][number]['select']>;

function ProjectTypeHelp({ guidance, label }: { guidance: string; label: string }) {
  const [open, setOpen] = useState(false);
  const region = useRef<HTMLSpanElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !region.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);
  return <span className="project-type-help" ref={region} onKeyDown={event => {
    if (event.key === 'Escape') setOpen(false);
  }}>
    <button type="button" aria-label={label} aria-expanded={open} aria-controls={open ? id : undefined}
      onClick={() => setOpen(value => !value)}>?</button>
    {open && <button type="button" id={id} className="project-type-help-content"
      onClick={() => setOpen(false)}>{guidance}</button>}
  </span>;
}

export function ProjectSelection({ select, disabled, invoke, set }: {
  select: Selection; disabled: boolean; invoke: (entry: SettingsEntry) => void;
  set?: (entry: SettingsEntry, value: string) => void;
}) {
  const { t } = useHubTranslation();
  const { group, control, options, selected } = select;
  const label = control ? entryLabel(control) : t(group === 'project_type' ? 'project.projectType' : 'project.reviewFields.scm');
  const guidance = selected?.description || control?.description;
  const value = selected?.id ?? '';
  return <div className="project-selection">
    <label>{label} <select value={value}
      disabled={disabled || control?.field?.editable === false || !options.some(row => row.enabled && row.id !== value)}
      onChange={event => {
        const row = options.find(row => row.id === event.target.value && row.enabled);
        if (!row) return;
        if (set && group === mode && control?.field?.continuation && typeof row.choice === 'string') set(control, row.choice);
        else invoke(row);
      }}>
      {!selected && <option disabled value="">{control?.state_text || String(control?.field?.value ?? '—')}</option>}
      {options.map(row => <option key={row.id} value={row.id} disabled={!row.enabled}>{entryLabel(row)}</option>)}
    </select></label>
    {group === 'project_type' && guidance &&
      <ProjectTypeHelp key={guidance} label={t('project.projectTypeHelp')} guidance={guidance} />}
  </div>;
}

export function ProjectDisclosure({ entry, open, disabled, toggle, acquire }: {
  entry: SettingsEntry; open: boolean; disabled: boolean; toggle: () => void; acquire: (id: string) => void;
}) {
  const { t } = useHubTranslation();
  const acquisition = entry.acquire_action_id ?? (entry.interaction === 'acquire' ? entry.id : undefined);
  return <>
    <button type="button" disabled={disabled} aria-expanded={open} onClick={toggle}>
      <span aria-hidden="true">{open ? '▾' : '▸'} </span>{entryLabel(entry)}
    </button>
    {open && acquisition && <button type="button" disabled={disabled}
      onClick={() => acquire(acquisition)}>{t('project.loadOptions')}</button>}
  </>;
}
