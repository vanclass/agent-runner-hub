import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../style.css';
import { Hub } from './Hub';
import { DesktopWorkToastStack } from './DesktopWorkToastStack';
import { toastWindow } from './desktopWorkToasts';
import { initializeHubLanguage } from './i18n';

const app = document.querySelector<HTMLElement>('#app');
if (!app) throw new Error('Web App requires an #app element.');

const root = createRoot(app);
const toast = new URLSearchParams(location.search).has(toastWindow);
if (toast) initializeHubLanguage('en');
root.render(<StrictMode>{toast ? <DesktopWorkToastStack /> : <Hub />}</StrictMode>);
import.meta.hot?.dispose(() => root.unmount());
