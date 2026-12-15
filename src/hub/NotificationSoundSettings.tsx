
import { useEffect, useId, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { desktopDisplaysChanged, desktopNotificationsAvailable,
  type DesktopDisplay, type useDesktopNotifications } from './desktopNotifications';
import type { HubPreferences } from './preferences';
import { useHubTranslation } from './i18n';
import { transientHub } from './hubStorage';
import { MenuItem, MenuPanel } from './MenuPanel';
import { NotificationSoundSelector } from './NotificationSoundSelector';
import { openNotificationSoundFolder, type NotificationSoundPlayer } from './notificationSoundPlayback';
import {
  notificationSoundCategories, selectedNotificationSound, type NotificationCategory,
  type NotificationSound, type NotificationSoundSelections,
} from './notificationSounds';

export type NotificationPopupSettingsProps = {
  desktopNotifications: Pick<ReturnType<typeof useDesktopNotifications>, 'settings' | 'enabled' | 'setEnabled' | 'setDisplay'>;
  preferences: Pick<HubPreferences, 'desktopWorkCopyRevision' | 'desktopWorkActivateHub' | 'workCompletionUrlEnabled' | 'update'>;
  onCompletionUrlEnabled: (enabled: boolean) => void;
};

export type NotificationSoundSettingsProps = {
  preferences: Pick<HubPreferences, 'notificationSoundsEnabled' | 'update'>;
  selections: NotificationSoundSelections;
  player: NotificationSoundPlayer;
  onSave: (category: NotificationCategory, sound: NotificationSound) => void;
};

export function NotificationSoundSettings({ preferences, selections, player, onSave, flyout }: NotificationSoundSettingsProps & {
  flyout?: boolean;
}) {
  const { t } = useHubTranslation();
  const [category, setCategory] = useState<typeof notificationSoundCategories[number]>();
  const [enabled, setEnabled] = useState(preferences.notificationSoundsEnabled);
  const [folderFailed, setFolderFailed] = useState(false);

  async function openFolder() {
    setFolderFailed(false);
    try { await openNotificationSoundFolder(); }
    catch { setFolderFailed(true); }
  }

  return <>
    <MenuPanel label={t('notificationSounds.title')} flyout={flyout}>
      <MenuItem id="notification-sounds-enabled" label={t('notificationSounds.toggle')} checked={enabled}
        value={t(enabled ? 'notificationSounds.enabled' : 'notificationSounds.disabled')} onSelect={() => {
          preferences.update({ notificationSoundsEnabled: !enabled });
          setEnabled(preferences.notificationSoundsEnabled);
        }} />
      {[...new Set(notificationSoundCategories.map(item => item.group))].map(group =>
        <div key={group} role="group" aria-label={t(group)}>
          <div className="notification-menu-heading">{t(group)}</div>
          {notificationSoundCategories.filter(item => item.group === group).map(item => {
            const sound = selectedNotificationSound(selections, item.id);
            return <MenuItem key={item.id} id={item.id} label={t(item.label)} value={sound ?? t('notificationSounds.silent')}
              title={sound ?? undefined} dialog onSelect={() => setCategory(item)} />;
          })}
        </div>)}
      {!transientHub && <MenuItem id="open-sound-folder" label={t('notificationSounds.openFolder')} icon="⌂"
        onSelect={() => { void openFolder(); }} />}
      {folderFailed && <div role="status" className="notification-sound-menu-status">{t('notificationSounds.folderFailed')}</div>}
    </MenuPanel>
    {category && <NotificationSoundSelector title={t('notificationSounds.selectorTitle', {
      category: 'previous' in category ? t(category.group) + ' · ' + t(category.label) : t(category.label),
    })}
      saved={selectedNotificationSound(selections, category.id)} player={player}
      onSelect={sound => onSave(category.id, sound)} onClose={() => setCategory(undefined)} />}
  </>;
}

export function NotificationPopupSettings({ desktopNotifications, preferences, onCompletionUrlEnabled, flyout }:
  NotificationPopupSettingsProps & { flyout?: boolean }) {
  const { settings, enabled, setEnabled, setDisplay } = desktopNotifications;
  const { t } = useHubTranslation();
  const monitorLabel = useId();
  const [displays, setDisplays] = useState<DesktopDisplay[] | null>();
  const { display, displayName } = settings;
  const [copyRevision, setCopyRevision] = useState(preferences.desktopWorkCopyRevision);
  const [activateHub, setActivateHub] = useState(preferences.desktopWorkActivateHub);
  const selected = (option: DesktopDisplay) => display !== null
    && (displayName ? option.name === displayName : option.number === display);
  useEffect(() => {
    if (!desktopNotificationsAvailable()) return;
    let active = true;
    let request = 0;
    async function refresh() {
      if (!active) return;
      const id = ++request;
      const result = await invoke<DesktopDisplay[]>('desktop_notification_displays').catch(() => null);
      if (active && id === request) setDisplays(result);
    }
    const listener = listen(desktopDisplaysChanged, refresh, { target: { kind: 'WebviewWindow', label: 'main' } });
    void listener.then(refresh, refresh);
    return () => {
      active = false;
      void listener.then(stop => stop()).catch(() => {});
    };
  }, []);

  return <MenuPanel label={t('desktopNotifications.title')} flyout={flyout}>
    <MenuItem id="notification-popups" label={t('desktopNotifications.popup')} checked={enabled}
      value={t(enabled ? 'desktopNotifications.show' : 'desktopNotifications.hide')} onSelect={() => setEnabled(!enabled)} />
    <MenuItem id="work-copy-revision" label={t('desktopNotifications.copyRevision')} checked={copyRevision}
      onSelect={() => {
        preferences.update({ desktopWorkCopyRevision: !copyRevision });
        setCopyRevision(preferences.desktopWorkCopyRevision);
      }} />
    <MenuItem id="work-completion-url" label={t('completionUrl.title')} checked={preferences.workCompletionUrlEnabled}
      onSelect={() => onCompletionUrlEnabled(!preferences.workCompletionUrlEnabled)} />
    <MenuItem id="work-activate-hub" label={t('desktopNotifications.activateHub')} checked={activateHub}
      onSelect={() => {
        preferences.update({ desktopWorkActivateHub: !activateHub });
        setActivateHub(preferences.desktopWorkActivateHub);
      }} />
    <div role="group" aria-labelledby={monitorLabel}>
      <div id={monitorLabel} className="notification-menu-heading">{t('desktopNotifications.monitor')}</div>
      <MenuItem id="work-display-primary" label={t('desktopNotifications.usePrimary')} radio
        disabled={!enabled} checked={display === null} onSelect={() => setDisplay(null)} />
      {displays?.map(option => <MenuItem key={option.number} id={'work-display-' + option.number}
        label={t('desktopNotifications.display', { number: option.number }) + ' (' + option.name + ')'}
        value={option.primary ? t('desktopNotifications.primary') : undefined}
        radio disabled={!enabled} checked={selected(option)} onSelect={() => setDisplay(option)} />)}
      {displays === null && <div role="status" className="notification-sound-menu-status">{t('desktopNotifications.listFailed')}</div>}
      {displays && display !== null && !displays.some(selected)
        && <div role="status" className="notification-sound-menu-status">
          {t('desktopNotifications.missing', { display: displayName ?? t('desktopNotifications.display', { number: display }) })}
        </div>}
    </div>
  </MenuPanel>;
}
