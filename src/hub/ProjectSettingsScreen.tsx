import { useRef, useState, type MutableRefObject } from 'react';
import { useHubTranslation } from './i18n';
import { draftKey, projectKey, type ProjectIdentity } from './projectManagement';
import { ProjectActivityOverview } from './ProjectActivityOverview';
import { ProductRunActions } from './ProductRunActions';
import { projectGroups } from './ProjectInventory';
import { DiagnosticDetails, distinctDiagnostics } from './ProjectDiagnostic';
import { RepositorySettings } from './RepositorySettings';
import type { AccountRequest } from './ProjectStructure';
import { operationDiagnostic, operationPresentationDiagnostics, outcomeLabel, ProjectOperationDetails, ProjectResultSummary } from './ProjectOperationDetails';
import { ProjectSettingsView, SettingsDiagnostics, type SettingsInputMemory } from './ProjectSettingsView';
import type { useProjectManagement } from './useProjectManagement';

export function ProjectSettingsScreen({ model, active, openDetails, windowGeneration }: {
  model: ReturnType<typeof useProjectManagement>; active: boolean; openDetails: (id: string, showLog?: boolean) => void;
  windowGeneration: MutableRefObject<number>;
}) {
  const { t, tr } = useHubTranslation();
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState(new Set<string>());
  function toggle(id: string) {
    setCollapsed(previous => {
      const next = new Set(previous);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }
  const [dropTarget, setDropTarget] = useState<string>();
  const dragged = useRef<string>();
  const settingsInputs = useRef<SettingsInputMemory>(new Map());
  const accounts = useRef(new Map<string, AccountRequest>());
  const connected = model.methods.includes('projects.list');
  const canOrder = model.methods.includes('projects.order.capture') && model.methods.includes('projects.order.apply');
  const name = (item: ProjectIdentity) => item.owner === 'Workspace' ? t('project.workspace') : item.project;
  const matches = (text: string) => text.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
  const groups = projectGroups(model);
  const searching = !!query.trim();
  const visible = groups.flatMap(({ id, repo, members }) => {
    const group = repo?.structure === 'multi' ? repo : undefined;
    const items = members.filter(item => matches(name(item)) || (group && matches(group.display_name)));
    if (!items.length) return [];
    const expanded = !group || searching || !collapsed.has(group.repository_id);
    const rows = expanded ? items.map(item => ({ key: projectKey(item), group, item, expanded })) : [];
    return group ? [{ key: id, group, item: undefined, expanded }, ...rows] : rows;
  });
  const selectedKey = model.selected && projectKey(model.selected);
  const repository = groups.find(group => group.members.some(member => projectKey(member) === selectedKey))?.repo;
  const activity = model.activity;
  const canEditRepository = ['open', 'review', 'apply', 'discard'].every(action =>
    model.methods.includes('repositories.' + action));
  const project = model.selected?.owner === 'Project' ? model.selected.project : undefined;
  const shown = [model.diagnostic, model.view?.diagnostic, model.view?.component_currency?.diagnostic,
    ...(model.view?.presentation_diagnostics ?? [])];
  const activityDiagnostics = distinctDiagnostics([model.releaseDiagnostic, activity?.diagnostic], shown);
  const status = (value: string) => outcomeLabel(value, t);
  const operationId = model.view?.operation_id ?? model.view?.recovery?.request_id;
  const attempt = operationId ? model.observer.attempts.get(operationId) : undefined;
  const openLog = (id: string) => openDetails(id, true);
  const reopenSettings = model.selected && <button disabled={model.pending || !connected}
    onClick={() => void model.openSettings(model.selected!)}>{t('project.reopenSettings')}</button>;
  return <div className="management-main" hidden={!active}>
      <aside className="management-projects" aria-label={t('project.list')}>
        <input type="search" aria-label={t('project.search')} placeholder={t('project.searchPlaceholder')} value={query}
          onChange={event => setQuery(event.target.value)} />
        <ul>{visible.map(({ key, item, group, expanded }, index) => {
          const reorder = connected && canOrder && !model.pending;
          const canDrop = () => reorder && dragged.current && dragged.current !== key &&
            !(group && visible.some(row => row.key === dragged.current && row.group === group && (!item || !row.item)));
          return <li key={key} data-project-key={item && key} data-drop-target={dropTarget === key} draggable={reorder}
            onKeyDown={event => {
              if (!reorder || !event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
              const step = event.key === 'ArrowUp' ? -1 : 1;
              let next = index + step;
              while (group && visible[next]?.group === group && (!item || !visible[next].item)) next += step;
              if (visible[next]) { event.preventDefault(); void model.reorder(key, visible[next].key); }
            }}
            onDragStart={event => {
              dragged.current = key;
              event.dataTransfer.effectAllowed = 'move';
              event.dataTransfer.setData('text/plain', key);
            }}
            onDragOver={event => {
              if (!canDrop()) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = 'move';
              setDropTarget(key);
            }}
            onDragLeave={() => setDropTarget(current => current === key ? undefined : current)}
            onDragEnd={() => { dragged.current = undefined; setDropTarget(undefined); }}
            onDrop={event => {
              event.preventDefault();
              if (canDrop() && dragged.current) void model.reorder(dragged.current, key);
              dragged.current = undefined;
              setDropTarget(undefined);
            }}>
            {!item && group && <button type="button" className="repository-heading" title={group.repository_id}
              aria-expanded={expanded} aria-disabled={searching} onClick={() => !searching && toggle(group.repository_id)}>
              <strong>{group.display_name} · {t('project.multiRepository')}</strong>
              <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="m3 4.5 3 3 3-3" />
              </svg>
            </button>}
            {item && <button type="button" disabled={!connected || model.pending} title={name(item)}
              data-member={!!group}
              aria-current={model.selected && projectKey(model.selected) === key ? 'true' : undefined}
              onClick={() => void model.openSettings(item)}>
              {name(item)}
            </button>}
          </li>;
        })}</ul>
      </aside>
      <div className="management-content" aria-busy={model.pending}>
        {model.pending && <p role="status">{t('project.working')}</p>}
        {model.scm.editor && <details key={model.scm.editor.draft.draft_id}
          open={model.scm.editor.draft.repository_id
            ? repository?.repository_id === model.scm.editor.draft.repository_id
            : model.scm.editor.draft.project === project}>
          <summary>{t('project.repoSettings')} · {model.scm.editor.draft.projects.join(', ')}</summary>
          <RepositorySettings state={model.scm} disabled={!connected || model.pending} />
        </details>}
        {model.selected ? <>
          <button className="project-return" onClick={() => { model.deselect(); model.clearFeedback(); }}>
            ← {t('project.latestActivity')}
          </button>
          {project && canEditRepository && !model.scm.editor && <>
            <button type="button" disabled={!connected || model.pending}
              onClick={() => model.scm.open(project, repository?.repository_id)}>
              {t('project.repoSettings')} · {repository?.display_name ?? project}
            </button>
            {repository && model.scm.result?.repository_id === repository.repository_id &&
              <p role="status">{t('project.repoSaved')} · {model.scm.result.projects.join(', ')}</p>}
          </>}
          {model.selected.owner === 'Project' &&
            <ProductRunActions key={selectedKey} selected={model.selected}
              members={repository?.projects ?? model.projects.filter(item => projectKey(item) === selectedKey)}
              enabled={connected && !model.connectionIssue} />}
          {model.view?.saved ? <section className="management-settings" aria-label={t('project.settings')}>
            <p role="status">{t('project.settingsSaved', { target: name(model.selected) })}</p>
            {reopenSettings}
            <SettingsDiagnostics view={model.view} />
          </section> : model.reopen ? null
          : model.view ? <ProjectSettingsView key={draftKey(model.view.workerId, model.view.draft_id)}
            view={model.view} projectName={name(model.selected)} active={active} windowGeneration={windowGeneration}
            disabled={model.pending || !connected} edit={model.edit}
            methods={model.methods} accounts={accounts.current} promote={repository?.structure === 'multi'}
            inputMemory={settingsInputs.current} openLog={operationId ? () => openLog(operationId) : undefined} />
            : !model.pending && <p role="status">{t('project.settingsUnavailable')}</p>}
          {(model.reopen || (!model.view && !model.pending && !model.connectionIssue) ||
            (model.view?.closed && model.view.operation_id)) && reopenSettings}
          {attempt && (attempt.operation.terminal || attempt.operation.outcome === 'unverified') &&
            <ProjectResultSummary operation={attempt.operation} />}
          {attempt && operationId && (model.view?.recovery?.request_id === operationId ||
            !attempt.operation.terminal || operationDiagnostic(attempt.operation, attempt.events) ||
            operationPresentationDiagnostics(attempt.operation).length > 0) &&
            <details className="management-operations">
              <summary>{t('project.progress')} · {status(attempt.operation.outcome ?? attempt.operation.state)}</summary>
              <button type="button" onClick={() => openDetails(operationId)}>{t('project.diagnostics')}</button>
              <ul><ProjectOperationDetails operation={attempt.operation} events={attempt.events}
                shown={[...shown, ...activityDiagnostics]}
                disabled={!connected || !model.canInspect(operationId)}
                inspect={() => void model.inspect(operationId)} cancel={() => void model.cancel(operationId)}
                openLog={() => openLog(operationId)} /></ul>
            </details>}
          {model.cancelSettings && <button data-settings-cancel disabled={!connected} onClick={model.cancelSettings}>
            {t('project.cancelAction')}
          </button>}
          {model.settingsJobDetail && <p role="alert">{tr(model.settingsJobDetail)}</p>}
          {activity && <div className="management-activity" role="status">
            {activity.requirement && <p>{activity.requirement.message as string || t('project.actionRequired')}</p>}
            {activity.message || activity.label || (activity.outcome && status(activity.outcome))}
            {activity.next_action && <p>{activity.next_action}</p>}
          </div>}
          {activityDiagnostics.map((diagnostic, index) =>
            <DiagnosticDetails key={activity?.interaction_id + ':' + index} diagnostic={diagnostic}
              openLog={activity?.operation_id ? () => openLog(activity.operation_id!) : undefined} />)}
        </> : active && <ProjectActivityOverview model={model} openDetails={openDetails} />}
      </div>
    </div>;
}
