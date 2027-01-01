import { invoke, isTauri } from '@tauri-apps/api/core';
import { Fragment, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type MutableRefObject, type PointerEvent, type ReactNode, type RefObject } from 'react';
import { errorText, i18n, useHubTranslation, type HubText, type MessageKey } from './i18n';
import { allocationOptions as sharedAllocationOptions, domainOptions } from './applicationChoices';
import { MenuItem, MenuPanel } from './MenuPanel';
import { RunnerBulkSettings, type SettingsSource } from './RunnerBulkSettings';
import { InstallationDialog } from './InstallationDialog';
import { PreviewHelp } from './PreviewHelp';
import { VideoEditor } from './videoEditor/VideoEditor';
import type { VideoDropDestination } from './hubFileDrop';
import { ShortcutSettings } from './ShortcutSettings';
import { NumericPreferencePopover, RetentionPopover } from './RetentionPopover';
import { NotificationPopupSettings, NotificationSoundSettings,
  type NotificationPopupSettingsProps, type NotificationSoundSettingsProps } from './NotificationSoundSettings';
import { desktopNotificationsAvailable } from './desktopNotifications';
import type { RunnerInstallation } from './runnerInstallation';
import { maxExternalRunnerCount, validExternalRunnerCount, validRunnerPageRetentionCount,
  type HubCloseBehavior, type HubLanguage } from './preferences';
import type { TerminalThemePreference } from './terminalTheme';
import type { ShortcutMap } from './shortcuts';
import { projectManagementAvailable, showProjectManagement, type ManagementDestination } from './projectManagement';
import { showWorkloadManagement } from './workloadManagement';
import { projectResultText, type ProjectAttention } from './projectManagementResults';
import './applicationMenu.css';

type Choice<T> = readonly { value: T; label: MessageKey }[];
type Theme = 'light' | 'black';
type Allocation = typeof allocationOptions[number]['value'];
type Display = typeof domainOptions[number]['value'];

export type ApplicationPreferences = {
  installation: RunnerInstallation | null; onVerified: (value: RunnerInstallation) => void;
  allocationPolicy: Allocation; onAllocationPolicy: (value: Allocation) => void;
  confirmRemoval: boolean; onConfirmRemoval: (value: boolean) => void;
  theme: Theme; onTheme: (value: Theme) => void;
  terminalTheme: TerminalThemePreference; onTerminalTheme: (value: TerminalThemePreference) => void;
  domainDisplay: Display; onDomainDisplay: (value: Display) => void;
  onLanguage: (value: HubLanguage) => void;
  closeBehavior?: HubCloseBehavior; onCloseBehavior: (value: HubCloseBehavior) => void;
  retentionDays: number; onRetentionDays: (value: number) => void;
  runnerPageRetentionCount: number; onRunnerPageRetentionCount: (value: number) => void;
  externalRunnerCount: number; onExternalRunnerCount: (value: number) => void;
  shortcuts: ShortcutMap; onShortcutsSave: (value: ShortcutMap) => HubText;
  notificationPopups: NotificationPopupSettingsProps;
  notificationSounds: NotificationSoundSettingsProps;
};

const allocationOptions = sharedAllocationOptions.map(({ value, label }) => ({
  value,
  label: value === 'reuse-same-mode' ? 'menu.reuseSameMode' : value === 'reuse-idle' ? 'menu.reuseIdle' : label,
} as const));
const groupLabels = { runner: 'menu.runner', project: 'project.menu', view: 'menu.view',
  tools: 'menu.tools', settings: 'menu.settings', help: 'menu.help' } as const;
type Group = keyof typeof groupLabels;
const groups = Object.keys(groupLabels) as Group[];
type Trigger = Group | 'compact';
type Editor = 'installation' | 'shortcuts' | 'preview' | 'video-editor' | 'bulk-settings';
type Submenu = 'allocation' | 'theme' | 'terminal-theme' | 'domain' | 'language' | 'close-behavior' | 'retention'
  | 'page-retention' | 'external-runners' | 'notification-sounds' | 'desktop-notification-settings';
const numericEditor = (id?: Submenu) => id === 'retention' || id === 'page-retention' || id === 'external-runners';
type MenuPath = {
  trigger: Trigger; group?: Group; submenu?: Submenu; focusItem?: string;
  mouse?: 'click' | 'hover'; flyout?: Submenu;
};
const themes: Choice<Theme> = [{ value: 'light', label: 'preferences.light' }, { value: 'black', label: 'preferences.black' }];
const terminalThemes: Choice<TerminalThemePreference> = [
  { value: 'follow', label: 'preferences.followAppTheme' },
  { value: 'light', label: 'preferences.light' },
  { value: 'dark', label: 'preferences.dark' },
];
const languages: Choice<HubLanguage> = [{ value: 'en', label: 'menu.english' }, { value: 'ko', label: 'menu.korean' }];
const closeBehaviors: Choice<HubCloseBehavior> = [
  { value: 'exit', label: 'preferences.exitHub' }, { value: 'tray', label: 'preferences.sendToTray' },
];

function isMouseClick(event: MouseEvent<HTMLButtonElement>) {
  const pointerType = (event.nativeEvent as globalThis.PointerEvent).pointerType;
  return event.detail > 0 && (!pointerType || pointerType === 'mouse');
}

export function ApplicationMenu({ workspace, projectStatus, videoDrop, onRestart, settingsSessions, subscribe, revision,
  ...props }: ApplicationPreferences & SettingsSource & {
  workspace: RefObject<HTMLDivElement>;
  openProcesses: () => Promise<void>;
  videoDrop: MutableRefObject<VideoDropDestination | undefined>;
  projectStatus: { active: number; attention: ProjectAttention[]; select: (identity: string) => Promise<void> };
  onRestart: (scope: import('./RunnerRestarts').RestartScope) => void;
}) {
  const { t, tr } = useHubTranslation();
  const [projectIssue, setProjectIssue] = useState<HubText>();
  const [workloadIssue, setWorkloadIssue] = useState<HubText>();
  const [path, setPath] = useState<MenuPath>();
  const [videoMounted, setVideoMounted] = useState(false);
  const [editor, setEditor] = useState<{ kind: Editor; trigger: Trigger }>();
  const root = useRef<HTMLElement>(null);
  const restore = useRef<Trigger>();
  const group = path?.group;
  const submenu = path?.submenu;
  const activeTrigger = path?.trigger;
  const activeFlyout = path?.flyout;
  const menuOpen = !!path;

  useLayoutEffect(() => {
    const element = workspace.current;
    if (!menuOpen || !element) return;
    element.inert = true;
    return () => { element.inert = false; };
  }, [workspace, menuOpen]);

  function triggerButton(trigger: Trigger) {
    return root.current?.querySelector<HTMLButtonElement>(`[data-menu-trigger="${trigger}"]`);
  }
  useLayoutEffect(() => {
    const menu = root.current;
    if (!menu || !activeTrigger || activeTrigger === 'compact') return;
    const buttons = menu.querySelectorAll<HTMLButtonElement>('[data-menu-trigger]');
    const trigger = menu.querySelector<HTMLButtonElement>(`[data-menu-trigger="${activeTrigger}"]`);
    const panel = menu.querySelector<HTMLElement>(':scope > .application-menu-panels, :scope > #application-menu-panel');
    if (!trigger || !panel) return;

    const position = () => {
      const origin = menu.getBoundingClientRect().left + menu.clientLeft;
      const rightLimit = document.documentElement.clientWidth - panel.getBoundingClientRect().width;
      const left = Math.max(0, Math.min(trigger.getBoundingClientRect().left, rightLimit));
      menu.style.setProperty('--active-menu-offset', `${left - origin}px`);
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(panel);
    buttons.forEach(button => observer.observe(button));
    window.addEventListener('resize', position);
    return () => {
      window.removeEventListener('resize', position);
      observer.disconnect();
      menu.style.removeProperty('--active-menu-offset');
    };
  }, [activeTrigger, activeFlyout, submenu]);
  function focusTrigger(trigger: Trigger) {
    const button = triggerButton(trigger);
    (button?.offsetWidth ? button : triggerButton(trigger === 'compact' ? 'runner' : 'compact'))?.focus();
  }
  useLayoutEffect(() => {
    if (!path && !editor && restore.current) {
      focusTrigger(restore.current);
      restore.current = undefined;
    }
  }, [path, editor]);

  function close() {
    restore.current = path?.trigger ?? editor?.trigger;
    setPath(undefined);
    setEditor(undefined);
  }
  function open(trigger: Trigger, mouse?: MenuPath['mouse']) {
    setProcessIssue(undefined);
    setPath({ trigger, group: trigger === 'compact' ? undefined : trigger, mouse });
  }
  function goBack() {
    if (!path) return;
    if (path.flyout) {
      root.current?.querySelector<HTMLButtonElement>(`#application-menu-panel [data-menu-item="${path.flyout}"]`)?.focus();
      setPath({ ...path, flyout: undefined });
    } else if (submenu) setPath({ ...path, submenu: undefined, focusItem: submenu });
    else if (path.trigger === 'compact' && group) setPath({ trigger: 'compact', focusItem: group });
    else close();
  }
  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (editor || event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target as HTMLElement;
    if (target.closest('dialog')) return;
    const trigger = target.dataset.menuTrigger as Trigger | undefined;
    const items = [...(target.closest('[role="menu"]')?.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]') ?? [])];
    const item = items.find(button => button === target);
    const key = event.key;
    if (path && key === 'Escape') { event.preventDefault(); event.stopPropagation(); goBack(); return; }
    if (numericEditor(submenu)) return;
    if (path && key === 'Tab') {
      focusTrigger(path.trigger);
      setPath(undefined);
      return;
    }
    if (trigger && (key === 'ArrowDown' || key === 'ArrowUp')) {
      event.preventDefault();
      open(trigger);
      return;
    }
    if (item && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key)) {
      event.preventDefault();
      const index = items.indexOf(item);
      const next = key === 'Home' ? 0 : key === 'End' ? items.length - 1
        : (index + (key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      items[next]?.focus();
      return;
    }
    if (key === 'ArrowRight' && item?.getAttribute('aria-haspopup') === 'menu') {
      event.preventDefault();
      item.click();
      return;
    }
    if (key === 'ArrowLeft' && path && (submenu || path.flyout || path.trigger === 'compact' && group)) {
      event.preventDefault();
      goBack();
      return;
    }
    const active = trigger ?? path?.trigger;
    if (!active || active === 'compact' || !['ArrowLeft', 'ArrowRight'].includes(key)) return;
    event.preventDefault();
    const next = groups[(groups.indexOf(active) + (key === 'ArrowRight' ? 1 : -1) + groups.length) % groups.length];
    if (path) open(next);
    else {
      setPath(undefined);
      focusTrigger(next);
    }
  }

  function onPanelPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (!path?.mouse || event.pointerType !== 'mouse' || event.buttons) return;
    const row = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-menu-item]');
    if (!row || row.getAttribute('aria-disabled') === 'true') return;
    const branch = row.getAttribute('aria-haspopup') === 'menu' ? row.dataset.menuItem as Submenu : undefined;
    if (path.flyout === branch) return;
    if (branch) {
      row.focus();
      setPath({ ...path, flyout: branch });
    } else goBack();
  }

  function editorItem(id: Editor, label: MessageKey, icon: ReactNode, value?: string, title?: string) {
    return <MenuItem id={id} label={t(label)} icon={icon} value={value} title={title} dialog
      onSelect={() => {
        if (id === 'video-editor' && isTauri() && navigator.userAgent.includes('Win64; x64')) {
          close();
          setProcessIssue(undefined);
          void invoke('show_video_editor', { root: location ?? null, language, theme: props.theme })
            .catch(error => setProcessIssue(errorText(error)));
          return;
        }
        if (id === 'video-editor') setVideoMounted(true);
        setEditor({ kind: id, trigger: path!.trigger });
        setPath(undefined);
      }} />;
  }
  function openBranch(event: MouseEvent<HTMLButtonElement>, id: Submenu, focusItem?: string) {
    if (!path) return;
    if (path.trigger !== 'compact' && isMouseClick(event)) {
      if (path.flyout !== id) setPath({ ...path, flyout: id });
    } else setPath({ ...path, flyout: undefined, submenu: id, focusItem });
  }

  function choiceItem<T extends string>(id: Submenu, label: MessageKey, icon: string, options: Choice<T>, value: T,
    disabled = false, title?: string) {
    return <MenuItem id={id} label={t(label)} icon={icon} submenu expanded={path?.flyout === id} disabled={disabled} title={title}
      value={t(options.find(option => option.value === value)!.label)}
      onSelect={event => openBranch(event, id, value)} />;
  }
  function choicePanel<T extends string>(label: MessageKey, options: Choice<T>, value: T, apply: (value: T) => void,
    flyout: boolean) {
    return <MenuPanel label={t(label)} focusItem={path?.focusItem} flyout={flyout}>
      {options.map(option => <MenuItem key={option.value} id={option.value} label={t(option.label)}
        checked={option.value === value} radio onSelect={() => apply(option.value)} />)}
    </MenuPanel>;
  }

  const language: HubLanguage = i18n.resolvedLanguage === 'ko' ? 'ko' : 'en';
  const [processIssue, setProcessIssue] = useState<HubText>();
  const location = props.installation?.root;
  const displayPath = location && location.length > 22 ? `…${location.slice(-21)}` : location;
  const errors = projectStatus.attention.filter(item => item.outcome !== 'required').length;
  const badgeText = [errors && t('project.errorCount', { count: errors }),
    projectStatus.active && t('project.activeCount', { count: projectStatus.active })].filter(Boolean).join(' · ');
  function openProject(destination?: ManagementDestination) {
    if (!props.installation) return;
    close();
    setProjectIssue(undefined);
    void showProjectManagement(props.installation, { language, theme: props.theme }, destination)
      .catch(error => setProjectIssue(errorText(error)));
  }
  const workloadsAvailable = !!props.installation && projectManagementAvailable();
  const workloadsTitle = projectManagementAvailable() ? undefined : t('project.nativeRequired');
  function openWorkloads() {
    if (!props.installation || !workloadsAvailable) return;
    close();
    setWorkloadIssue(undefined);
    void showWorkloadManagement(props.installation, { language, theme: props.theme })
      .catch(error => setWorkloadIssue(errorText(error)));
  }
  const entries = {
    runner: () => <>
      {editorItem('installation', 'menu.installationPath', '⌂', displayPath, location)}
      <hr role="separator" />
      {choiceItem('allocation', 'work.allocationPolicy', '⇄', allocationOptions, props.allocationPolicy,
        false, t('work.allocationHelp'))}
      {projectManagementAvailable() && <MenuItem id="external-runners" label={t('preferences.externalRunnerCount')} dialog
        value={new Intl.NumberFormat(language).format(props.externalRunnerCount)}
        onSelect={() => setPath({ ...path!, flyout: undefined, submenu: 'external-runners' })} />}
      <hr role="separator" />
      {editorItem('bulk-settings', 'bulk.menu', '☷')}
      <hr role="separator" />
      <MenuItem id="restart-standby" label={t('restart.standbyAction')} icon="↻" disabled={!props.installation}
        onSelect={() => { close(); onRestart('standby'); }} />
      <MenuItem id="restart-all" label={t('restart.action')} icon="↻" disabled={!props.installation}
        onSelect={() => { close(); onRestart('all'); }} />
    </>,
    project: () => <>
      {([
        ['project-management', 'project.title', 'management'],
        ['project-godot', 'godot.title', 'godot'],
        ['project-new', 'project.newProject', 'new'],
        ['project-link', 'project.linkProject', 'link'],
        ['project-unlink', 'project.unlinkProject', 'unlink'],
      ] as const).map(([id, label, page]) => <Fragment key={id}>
        {page === 'new' && <hr role="separator" />}
        <MenuItem id={id} label={t(label)}
          disabled={!props.installation || !projectManagementAvailable()}
          title={projectManagementAvailable() ? undefined : t('project.nativeRequired')}
          onSelect={() => openProject({ page })} />
      </Fragment>)}
      {projectStatus.attention.length > 0 && <hr role="separator" />}
      {projectStatus.attention.map(item => <MenuItem key={item.identity} id={item.identity}
        label={projectResultText(item.effect, item.project, item.outcome)}
        onSelect={() => {
          close();
          void projectStatus.select(item.identity).catch(error => setProjectIssue(errorText(error)));
        }} />)}
      {projectIssue && <p role="alert">{tr(projectIssue)}</p>}
    </>,
    tools: () => <>
      <MenuItem id="workloads" label={t('menu.workloadManagement')} disabled={!workloadsAvailable}
        title={workloadsTitle} onSelect={openWorkloads} />
      <MenuItem id="process-management" disabled={!isTauri()} label={t('processManagement.title')} onSelect={() => {
        close();
        setProcessIssue(undefined);
        void props.openProcesses().catch(error => setProcessIssue(errorText(error)));
      }} icon={
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <rect x="5" y="5" width="14" height="14" rx="2" />
          <path d="M9 9h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3M19 9h3m-3 6h3" />
        </svg>} />
      <hr role="separator" />
      {editorItem('video-editor', 'videoEditor.title', '▷')}
    </>,
    view: () => <>
      {choiceItem('domain', 'sidebar.domainDisplay', '▤', domainOptions, props.domainDisplay)}
      <hr role="separator" />
      {choiceItem('theme', 'preferences.theme', '◐', themes, props.theme)}
      {choiceItem('terminal-theme', 'preferences.terminalTheme', '▣', terminalThemes, props.terminalTheme)}
    </>,
    settings: () => <>
      {choiceItem('language', 'preferences.language', '文', languages, language)}
      {editorItem('shortcuts', 'shortcuts.title', '⌨')}
      <hr role="separator" />
      {props.closeBehavior && choiceItem('close-behavior', 'preferences.closeBehavior', '×',
        closeBehaviors, props.closeBehavior)}
      <MenuItem id="removal" label={t('tabs.confirmPreference')} checked={props.confirmRemoval}
        value={t(props.confirmRemoval ? 'menu.on' : 'menu.off')} onSelect={() => props.onConfirmRemoval(!props.confirmRemoval)} />
      <hr role="separator" />
      <MenuItem id="desktop-notification-settings" label={t('desktopNotifications.title')} submenu
        disabled={!desktopNotificationsAvailable()} expanded={path?.flyout === 'desktop-notification-settings'}
        onSelect={event => openBranch(event, 'desktop-notification-settings')} />
      <MenuItem id="notification-sounds" label={t('notificationSounds.title')} submenu expanded={path?.flyout === 'notification-sounds'}
        onSelect={event => openBranch(event, 'notification-sounds')} />
      <hr role="separator" />
      <MenuItem id="retention" label={t('hubLog.retention')} icon="◷" dialog
        value={new Intl.NumberFormat(language).format(props.retentionDays)}
        onSelect={() => setPath({ ...path!, flyout: undefined, submenu: 'retention' })} />
      <MenuItem id="page-retention" label={t('preferences.runnerPageRetentionCount')} dialog
        value={new Intl.NumberFormat(language).format(props.runnerPageRetentionCount)}
        onSelect={() => setPath({ ...path!, flyout: undefined, submenu: 'page-retention' })} />
    </>,
    help: () => editorItem('preview', 'preview.help', '?'),
  };

  function renderSubmenu(id: Submenu, flyout = false) {
    if (id === 'desktop-notification-settings') return <NotificationPopupSettings {...props.notificationPopups}
      flyout={flyout} />;
    if (id === 'notification-sounds') return <NotificationSoundSettings {...props.notificationSounds} flyout={flyout} />;
    if (id === 'retention') return <RetentionPopover value={props.retentionDays}
      onApply={value => { props.onRetentionDays(value); goBack(); }} onCancel={goBack} />;
    if (id === 'page-retention') return <NumericPreferencePopover id="runner-page-retention-count"
      value={props.runnerPageRetentionCount} label={t('preferences.runnerPageRetentionCount')}
      invalidMessage={t('preferences.invalidPageRetention')} valid={validRunnerPageRetentionCount}
      max={Number.MAX_SAFE_INTEGER} onCancel={goBack}
      onApply={value => { props.onRunnerPageRetentionCount(value); goBack(); }} />;
    if (id === 'external-runners') return <NumericPreferencePopover id="external-runners-count"
      value={props.externalRunnerCount} label={t('preferences.externalRunnerCount')}
      invalidMessage={t('preferences.invalidExternalRunnerCount', { max: maxExternalRunnerCount })}
      max={maxExternalRunnerCount} valid={validExternalRunnerCount}
      onApply={value => { props.onExternalRunnerCount(value); goBack(); }} onCancel={goBack} />;
    if (id === 'allocation') return choicePanel('work.allocationPolicy', allocationOptions, props.allocationPolicy, props.onAllocationPolicy, flyout);
    if (id === 'theme') return choicePanel('preferences.theme', themes, props.theme, props.onTheme, flyout);
    if (id === 'terminal-theme') return choicePanel('preferences.terminalTheme', terminalThemes, props.terminalTheme, props.onTerminalTheme, flyout);
    if (id === 'domain') return choicePanel('sidebar.domainDisplay', domainOptions, props.domainDisplay, props.onDomainDisplay, flyout);
    if (id === 'close-behavior' && props.closeBehavior) return choicePanel('preferences.closeBehavior',
      closeBehaviors, props.closeBehavior, props.onCloseBehavior, flyout);
    return choicePanel('preferences.language', languages, language, props.onLanguage, flyout);
  }

  function renderPanel() {
    if (submenu) return renderSubmenu(submenu);
    return <div className="application-menu-panels">
      <MenuPanel key={group ?? 'compact'} label={t(group ? groupLabels[group] : 'menu.label')}
        focusItem={path?.focusItem} onPointerMove={onPanelPointerMove}>
        {group ? entries[group]() : groups.map(id => <MenuItem key={id} id={id} label={t(groupLabels[id])} submenu
          onSelect={() => setPath({ trigger: 'compact', group: id })} />)}
      </MenuPanel>
      {path?.flyout && renderSubmenu(path.flyout, true)}
    </div>;
  }
  return <nav className="application-menu" ref={root} aria-label={t('menu.label')} onKeyDown={onKeyDown}>
    {path && <div aria-hidden="true" className="application-menu-shield" onClick={close} />}
    <div className="application-menu-triggers">
    {([...groups, 'compact'] as const).map(id => <button key={id} type="button" className="application-menu-trigger"
      data-menu-trigger={id} aria-haspopup="menu"
      aria-expanded={path?.trigger === id}
      aria-controls={path?.trigger === id ? 'application-menu-panel' : undefined}
      onPointerMove={event => {
        if (path?.mouse && path.trigger !== id && id !== 'compact' && !numericEditor(submenu)
          && event.pointerType === 'mouse' && !event.buttons) open(id, 'hover');
      }}
      onClick={event => {
        if (path?.trigger === id && path.mouse !== 'hover') close();
        else open(id, id !== 'compact' && isMouseClick(event) ? 'click' : undefined);
      }}>
      {id === 'compact' && <span aria-hidden="true">☰ </span>}{t(id === 'compact' ? 'menu.compact' : groupLabels[id])}
      {(id === 'project' || id === 'compact') && badgeText && <span className="project-status-badge"
        data-project-errors={errors} data-project-active={projectStatus.active} title={badgeText} aria-label={badgeText}
      >
        {errors > 0 && <span className="project-status-error" aria-hidden="true">{errors}</span>}
        {projectStatus.active > 0 && <span className="project-status-active" aria-hidden="true">{projectStatus.active}</span>}
      </span>}
    </button>)}
    </div>
    {path && renderPanel()}
    {workloadIssue && <p className="application-menu-panel" role="alert">{tr(workloadIssue)}</p>}
    {editor?.kind === 'bulk-settings' && <RunnerBulkSettings settingsSessions={settingsSessions}
      subscribe={subscribe} revision={revision} onClose={close} />}
    {editor?.kind === 'installation' && <InstallationDialog installation={props.installation} onVerified={props.onVerified} onClose={close} />}
    {editor?.kind === 'shortcuts' && <ShortcutSettings value={props.shortcuts} onSave={props.onShortcutsSave} onClose={close} />}
    {editor?.kind === 'preview' && <PreviewHelp onClose={close} />}
    {videoMounted && <VideoEditor visible={editor?.kind === 'video-editor'}
      installation={props.installation} videoDrop={videoDrop} onClose={close} />}
    {processIssue && <p className="application-menu-panel" role="alert">{tr(processIssue)}</p>}
  </nav>;
}
