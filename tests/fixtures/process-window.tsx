import { StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { mockIPC, mockWindows } from '@tauri-apps/api/mocks';
import { ProcessManagement } from '../../src/hub/processManagement/ProcessManagement';

export function mockProcessWindow() {
  const original = window.__TAURI_INTERNALS__.invoke;
  let display: unknown;
  let changes: typeof listener;
  let listener: { onmessage: (value: unknown) => void } | undefined;
  let root: Root | undefined;
  let pinned = false;
  const host = document.body.appendChild(document.createElement('div'));
  host.style.cssText = 'position:fixed;inset:0;z-index:1000;pointer-events:none';
  Object.assign(window, { closeProcesses() {
    root?.unmount();
    root = listener = undefined;
    host.style.pointerEvents = 'none';
  } });
  mockWindows('main');
  mockIPC(async (command, args: any) => {
    if (command === 'hub_process_update') {
      display = args.display;
      listener?.onmessage(display);
    } else if (command === 'hub_process_settings') {
      changes?.onmessage(args.settings);
    } else if (command === 'hub_process_open') {
      changes = args.changes;
      if (root) return;
      root = createRoot(host);
      host.style.pointerEvents = 'auto';
      pinned = false;
      root.render(<StrictMode><ProcessManagement generation={crypto.randomUUID()} /></StrictMode>);
    } else if (command === 'hub_process_subscribe') {
      listener = args.listener;
      listener?.onmessage(display);
    } else if (command === 'hub_process_pin') {
      return pinned = args.pinned ?? pinned;
    } else return original(command, args);
  }, { shouldMockEvents: true });
}
