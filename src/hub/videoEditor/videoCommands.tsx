import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { HubContextMenu, type ContextMenuAnchor, type ContextMenuItem } from '../HubContextMenu';
import { HubModal } from '../HubModal';
import { useHubTranslation } from '../i18n';
import { ExportStatus } from './ExportStatus';
import { AnalysisStatus, type SelectedVideo } from './inspection';
import { playbackRates, type useEditedPlayer } from './player';
import type { Capability, ExportMode, VideoMedia } from './mediaService';
import type { ExportPlan } from './exportPlan';
import { duration, timeLabel } from './timeline';
import './commands.css';

export function SaveIcon() {
  return <svg width="16" height="16" aria-hidden="true" viewBox="0 0 20 20" fill="none"
    stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M10 2v11m-5-5 5 5 5-5M2 13v5h16v-5" />
  </svg>;
}

type Display = { stretch: boolean; timeline: boolean };
type Menu = ContextMenuAnchor & { saveOnly?: boolean };

function display(kind: 'display' | 'stretch' | 'timeline' | 'pin', enabled?: boolean) {
  return invoke<Display & { pin: boolean }>('video_editor', { id: '', action: { kind, enabled } });
}

export function useVideoCommands({ player, source, media, mode, changeMode, fullscreen, toggleFullscreen,
  playable, whole, selected, requestExport, disabled, visible, retry, tools }: {
  player: ReturnType<typeof useEditedPlayer>;
  media: VideoMedia;
  source: SelectedVideo;
  mode: ExportMode;
  changeMode: (mode: ExportMode) => void;
  fullscreen: boolean;
  toggleFullscreen: () => void;
  playable: boolean;
  whole: ExportPlan;
  selected: ExportPlan;
  requestExport: (plan: ExportPlan) => void;
  disabled: boolean;
  visible: boolean;
  retry: (key: Capability) => void;
  tools: React.ReactNode;
}) {
  const { t } = useHubTranslation();
  const [menu, show] = useState<Menu>();
  const [info, inspect] = useState(false);
  const [pin, setPin] = useState(false);
  const [prefs, setPrefs] = useState<Display>({ stretch: false, timeline: false });
  const [notice, notify] = useState<string>();
  const task = useRef(false);
  const invalid = t('videoEditor.commandFailed');
  useEffect(() => {
    if (!visible) { show(undefined); inspect(false); return; }
    let disposed = false;
    void display('display').then(value => { if (value && !disposed) {
      setPrefs({ timeline: value.timeline, stretch: value.stretch });
      setPin(!!value.pin);
    } }, () => notify(invalid));
    return () => { disposed = true; };
  }, [visible]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => notify(undefined), 3500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  async function run(operation: () => Promise<void>) {
    if (task.current) return;
    task.current = true;
    try { await operation(); }
    catch { notify(invalid); }
    finally { task.current = false; }
  }
  function capture(save: boolean) {
    const video = player.elementProps.ref.current;
    if (!video || !playable || video.readyState < 2 || video.seeking) { notify(invalid); return; }
    void run(async () => {
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const stamp = timeLabel(video.currentTime).replace(/[:.]/g, '-');
      canvas.getContext('2d')!.drawImage(video, 0, 0);
      if (save) await media.frame(source.assetKey, stamp, canvas.toDataURL('image/png').split(',')[1]);
      else {
        const image = new Promise<Blob>((resolve, reject) =>
          canvas.toBlob(blob => blob ? resolve(blob) : reject(), 'image/png'));
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': image })]);
      }
    });
  }

  const check = (active: boolean) => active ? '✓' : ' ';
  const reason = (plan: ExportPlan) => {
    if (disabled) return t('videoEditor.waitingForOperation');
    if (plan.output) return;
    if (plan.error) return t(`videoEditor.${plan.error}`);
    if (!plan.requested.length) return t('videoEditor.invalidRange');
    const state = source.probe.capabilities?.[mode === 'fast' ? 'fast' : 'frames'];
    if (state === 'pending') return t(mode === 'fast' ? 'videoEditor.preparingEdits' : 'videoEditor.preparingFrames');
    return t('videoEditor.blocked');
  };
  const exact = (!source.probe.capabilities || source.probe.capabilities.frames === 'ready') && !!source.probe.metadata.sha256 && !source.probe.timing;
  function restriction(plan: ExportPlan) {
    const detail = reason(plan);
    return detail && detail + (mode === 'fast' && exact && plan.requested.length && !disabled
      ? ' ' + t('videoEditor.alternative') : '');
  }
  function save(plan: ExportPlan) {
    const message = restriction(plan);
    if (message) notify(message);
    else requestExport(plan);
  }
  const output = (plan: ExportPlan, label: string, secondaryText: string) => ({
    id: plan.target, label, secondaryText, disabled: !!restriction(plan), disabledReason: restriction(plan),
    select: () => save(plan),
  });
  const saveGroup: ContextMenuItem[] = [
    { id: 'mode', label: t('videoEditor.exportMode'), disabled,
      disabledReason: disabled ? t('videoEditor.waitingForOperation') : undefined,
      children: (['fast', 'exact'] as const).map(value => ({
      id: value, label: t(`videoEditor.${value}`), icon: check(mode === value), select: () => changeMode(value),
    })) },
    output(whole, t('videoEditor.whole'), 'Ctrl+S'),
    output(selected, t('videoEditor.selection'), 'Ctrl+Shift+S'),
  ];
  function choices(key: keyof Display, labels: string[]) {
    return labels.map((label, index) => ({
      id: key + index, label, icon: check(prefs[key] === !!index),
      select: () => void run(async () => {
        await display(key, !!index);
        setPrefs(current => ({ ...current, [key]: !!index }));
      }),
    }));
  }
  const unavailable = { disabled: !playable, disabledReason: playable ? undefined : t('videoEditor.playbackOnly') };
  const groups: ContextMenuItem[][] = [
    [
      { id: 'play', label: t(player.playing ? 'videoEditor.pause' : 'videoEditor.play'), secondaryText: 'Space',
        ...unavailable, select: () => void player.toggle() },
      { id: 'loop', label: t('videoEditor.loop'), icon: check(player.loop), select: () => player.setLoop(!player.loop) },
      { id: 'speed', label: t('videoEditor.speed'), ...unavailable, children: playbackRates(player.speed).map(rate => ({
        id: String(rate), label: rate + '×', icon: check(player.speed === rate), select: () => player.adjustSpeed(rate),
      })) },
    ],
    [
      { id: 'fullscreen', label: t(fullscreen ? 'videoEditor.exitFullscreen' : 'videoEditor.fullscreen'),
        secondaryText: 'Enter', select: toggleFullscreen },
      { id: 'aspect', label: t('videoEditor.aspect'),
        children: choices('stretch', [t('videoEditor.contain'), t('videoEditor.stretch')]) },
      { id: 'bottom', label: t('videoEditor.bottom'),
        children: choices('timeline', [t('videoEditor.seekOnly'), t('videoEditor.withTimeline')]) },
      { id: 'pin', label: t('videoEditor.pin'), icon: check(pin),
        select: () => void run(async () => { await display('pin', !pin); setPin(!pin); }) },
    ],
    [
      { id: 'copy', label: t('videoEditor.copyFrame'), ...unavailable, secondaryText: 'Ctrl+C', select: () => capture(false) },
      { id: 'frame', label: t('videoEditor.saveFrame'), ...unavailable, select: () => capture(true) },
    ],
    saveGroup,
    [
      { id: 'location', label: t('videoEditor.location'), select: () => void run(() => media.reveal(source.assetKey)) },
      { id: 'info', label: t('videoEditor.info'), select: () => inspect(true) },
    ],
  ];
  const video = player.elementProps.ref.current;
  const stream = source.probe.metadata.streams?.find(s => s.kind === 'video');
  const bar = <div className="video-editor-tools">
    {fullscreen && <span className="video-name">{source.name}</span>}
    <ExportStatus />
    <button type="button" aria-label={t('videoEditor.saveMenu')} aria-haspopup="menu"
      onClick={e => {
        const box = e.currentTarget.getBoundingClientRect();
        show({ x: box.left, y: box.bottom, invoker: e.currentTarget, saveOnly: true });
      }}><SaveIcon /></button>
    {tools}
  </div>;
  const popup = <>
    {menu && <HubContextMenu groups={menu.saveOnly ? [saveGroup] : groups}
      label={t(menu.saveOnly ? 'videoEditor.saveMenu' : 'videoEditor.title')} anchor={menu}
      modal={menu.invoker.closest('dialog')} onDismiss={() => show(undefined)} />}
    {notice && <div role="status" className="video-notice">{notice}</div>}
    {info && <HubModal className="hub-dialog video-info" aria-label={t('videoEditor.info')}
      onDismiss={() => inspect(false)} initialFocus={d => d.querySelector('button')?.focus()}>
      <button type="button" className="settings-close" aria-label={t('menu.close')} onClick={() => inspect(false)}>×</button>
      <h2>{t('videoEditor.info')}</h2>
      <p>{t('videoEditor.picture')}　{video?.videoWidth} × {video?.videoHeight}</p>
      <p>FPS　{stream?.frame_rate ?? '—'}</p>
      <p>{t('videoEditor.codec')}　{stream?.codec ?? '—'}</p>
      <p>{t('videoEditor.sourceDuration', { duration: timeLabel(duration(source.probe.source_range)) })}</p>
      <p>{t('videoEditor.edited')}　{timeLabel(player.total)}</p>
      <p>{t('videoEditor.fast')}　{source.probe.fast?.formats.map(f => f.format.toUpperCase()).join(', ') || '—'}</p>
      <p>{t('videoEditor.exact')}　{exact ? 'MP4' : '—'}</p>
      <AnalysisStatus source={source} retry={retry} />
    </HubModal>}
  </>;
  return { bar, popup, prefs, save, capture, open: !!menu || info, show };
}
