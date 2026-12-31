import { useRef } from 'react';
import { createRoot } from 'react-dom/client';
import '../../style.css';
import '../hub.css';
import { useHubFileDrop } from '../hubFileDrop';
import { initializeHubLanguage, t } from '../i18n';
import { VideoEditor } from './VideoEditor';
import './standalone.css';

initializeHubLanguage(navigator.language.startsWith('ko') ? 'ko' : 'en');
document.title = t('videoEditor.title');

function EditorWindow() {
  const host = useRef<HTMLDivElement>(null);
  const { videoDrop } = useHubFileDrop(host, undefined);
  return <div ref={host} className="hub standalone-editor"
    data-theme={matchMedia('(prefers-color-scheme: dark)').matches ? 'black' : 'light'}>
    <VideoEditor standalone visible installation={null} videoDrop={videoDrop} />
  </div>;
}

createRoot(document.getElementById('app')!).render(<EditorWindow />);
