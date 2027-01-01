import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useHubTranslation } from '../i18n';
import { videoEditorAvailable } from './mediaService';
import './videoAssociations.css';

const feedback = {
  busy: 'videoAssociations.busy',
  registered: 'videoAssociations.registered',
  removed: 'videoAssociations.removed',
  requested: 'videoAssociations.requested',
  partial: 'videoAssociations.partial',
  failed: 'videoAssociations.failed',
  conflict: 'videoAssociations.conflict',
  unavailable: 'videoAssociations.unavailable',
  unknown: 'videoAssociations.unknown',
} as const;
type Result = Exclude<keyof typeof feedback, 'busy'>;

export function VideoAssociations() {
  const [open, show] = useState(false);
  const [tip, explain] = useState(false);
  const holder = useRef<HTMLDivElement>(null);
  const gear = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    function outside(e: PointerEvent) {
      if (!holder.current?.contains(e.target as Node)) show(false);
    }
    function escape(e: KeyboardEvent) {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      if (tip) explain(false);
      else { show(false); gear.current?.focus(); }
    }
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', escape, true);
    };
  }, [open, tip]);
  const { t } = useHubTranslation();
  const [status, setStatus] = useState<Result | 'busy'>();
  const busy = status === 'busy';

  async function run() {
    setStatus('busy');
    try {
      setStatus(await invoke<Result>('video_associations'));
    } catch {
      setStatus('unknown');
    }
  }

  if (!videoEditorAvailable()) return null;
  return <div ref={holder} className="video-settings">
    <button type="button" ref={gear} aria-expanded={open} aria-label={t('videoEditor.gear')}
      onClick={() => { explain(false); show(!open); }}>⚙</button>
    {open && <div className="video-settings-panel">
      <button disabled={busy} onClick={() => void run()}>{t('videoEditor.defaultViewer')}</button>
      <div onMouseEnter={() => explain(true)} onMouseLeave={() => explain(false)}>
        <button aria-label={t('videoEditor.defaultHelp')} onFocus={() => explain(true)}
          onBlur={() => explain(false)} onClick={() => explain(true)}>?</button>
        {tip && <aside role="tooltip">{t('videoEditor.defaultHelp')}
          <small>{t('videoEditor.supported')}　MP4, M4V, MOV, MKV, WebM</small>
        </aside>}
      </div>
      {status && status !== 'requested' && <span role="status">{t(feedback[status])}</span>}
    </div>}
  </div>;
}
