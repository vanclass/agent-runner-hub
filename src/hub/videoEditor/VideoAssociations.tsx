import { useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { HubDialog } from '../HubDialog';
import { useHubTranslation } from '../i18n';
import { videoEditorAvailable } from './mediaService';
import './videoAssociations.css';

export const associationsAvailable = () => videoEditorAvailable() && navigator.userAgent.includes('Win64; x64');

const actions = ['register', 'settings', 'unregister'] as const;
const labels = {
  register: 'videoAssociations.register',
  settings: 'videoAssociations.settings',
  unregister: 'videoAssociations.unregister',
} as const;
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

export function VideoAssociations({ onClose }: { onClose: () => void }) {
  const { t } = useHubTranslation();
  const [status, setStatus] = useState<Result | 'busy'>();
  const busy = status === 'busy';

  async function run(action: typeof actions[number]) {
    setStatus('busy');
    try {
      setStatus(await invoke<Result>('video_associations', { action }));
    } catch {
      setStatus('unknown');
    }
  }

  return <HubDialog className="video-associations" title={t('videoAssociations.title')}
    description={t('videoAssociations.help')} dismissible={!busy} onClose={onClose}>
    <div className="association-actions">
      {actions.map(action => <button type="button" key={action} aria-disabled={busy}
        onClick={() => { if (!busy) void run(action); }}>{t(labels[action])}</button>)}
    </div>
    <p role="status" data-result={status}>{status && t(feedback[status])}</p>
  </HubDialog>;
}
