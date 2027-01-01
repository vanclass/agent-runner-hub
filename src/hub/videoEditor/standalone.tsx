import { useEffect, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { createRoot } from 'react-dom/client';
import '../../style.css';
import '../hub.css';
import { useHubFileDrop } from '../hubFileDrop';
import { initializeHubLanguage, t } from '../i18n';
import { VideoEditor } from './VideoEditor';
import './standalone.css';

type Config = { root: string | null; language: 'ko' | 'en'; theme: string };
const initial = (window as Window & { __VIDEO_EDITOR__?: Config | true }).__VIDEO_EDITOR__;
const hub = initial && initial !== true ? initial : undefined;
initializeHubLanguage(hub?.language ?? (navigator.language.startsWith('ko') ? 'ko' : 'en'));
document.title = t('videoEditor.title');

function EditorWindow() {
  const [config, setConfig] = useState(hub);
  const [visible, show] = useState(true);
  useEffect(() => {
    if (!hub) return;
    const stop = listen<Config>('video-restore', ({ payload }) => {
      initializeHubLanguage(payload.language);
      setConfig(payload);
      show(true);
    });
    return () => { void stop.then(fn => fn()); };
  }, []);
  const host = useRef<HTMLDivElement>(null);
  const { videoDrop } = useHubFileDrop(host, undefined);
  return <div ref={host} className="hub standalone-editor"
    data-theme={config?.theme ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'black' : 'light')}>
    <VideoEditor standalone={!config} visible={visible} onClose={() => show(false)}
      installation={config?.root ? { root: config.root, python: '' } : null} videoDrop={videoDrop} />
  </div>;
}

createRoot(document.getElementById('app')!).render(<EditorWindow />);
