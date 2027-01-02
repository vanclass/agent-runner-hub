import { mockProcessWindow } from './process-window';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { mockIPC, mockWindows } from '@tauri-apps/api/mocks';
import { Hub } from '../../src/hub/Hub';
import type { RunnerView } from '../../src/hub/model';
import '../../src/style.css';

// Shell-only fixture: simulated verification, with no process or native picker acceptance.
// Specs that opt in let event listeners (for example Product Run requests) register without
// native delivery. The callback bridge also advertises event capability to feature checks.
const events = (window as Window & { hubFixtureEvents?: boolean }).hubFixtureEvents === true;
Object.assign(window, { isTauri: true, __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
  __TAURI_INTERNALS__: {
  metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
  ...(events ? { transformCallback: () => 0 } : {}),
  invoke: async (command: string, args?: { action?: { kind?: string } }) => {
    if (command === 'video_editor' && args?.action?.kind === 'exports') return { jobs: [], revision: 0 };
    if (command === 'plugin:event|listen' || command === 'plugin:event|unlisten') return 0;
    if (command === 'hub_process_update') return;
    if (command === 'runner_location_read') return '/fixture/install';
    if (command === 'runner_resolve') return { root: '/fixture/install', python: '/fixture/python' };
    throw new Error('Shell fixture has no native process');
  },
} });

if (new URLSearchParams(location.search).has('process')) mockProcessWindow();

if (new URLSearchParams(location.search).has('drag')) {
  const invoke = window.__TAURI_INTERNALS__.invoke;
  mockWindows('main');
  mockIPC(invoke, { shouldMockEvents: true });
}

const runners: readonly RunnerView[] = Object.freeze([
  Object.freeze({ id: 'second', projectId: 'project-b', sessionId: 'session-b', createdOrder: 2,
    name: 'A very long Runner name that must remain intact when truncated in the sidebar', status: 'running' as const }),
  Object.freeze({ id: 'first', projectId: 'project-a', sessionId: 'session-a', createdOrder: 1,
    name: 'Plan the desktop shell', status: 'idle' as const }),
  Object.freeze({ id: 'third', projectId: 'project-c', sessionId: 'session-c', createdOrder: 3,
    name: 'Review the changes', status: 'attention' as const }),
  ...Array.from({ length: 20 }, (_, index): RunnerView => Object.freeze({ id: `extra-${index}`,
    projectId: `project-${index}`, sessionId: `session-${index}`, createdOrder: index + 4,
    name: `Additional Runner ${index + 1}`, status: 'disconnected' })),
]);
createRoot(document.getElementById('app')!).render(<StrictMode><Hub initialRunners={runners} /></StrictMode>);
