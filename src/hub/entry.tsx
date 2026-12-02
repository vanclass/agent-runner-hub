import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../style.css';
import { Hub } from './Hub';
import { DesktopWorkToastStack } from './DesktopWorkToastStack';
import { toastWindow } from './desktopWorkToasts';
import { initializeHubLanguage } from './i18n';
import { ProjectManagement } from './ProjectManagementWindow';
import { managementWindow } from './projectManagement';

const app = document.querySelector<HTMLElement>('#app');
if (!app) throw new Error('Web App requires an #app element.');

const root = createRoot(app);
const route = new URLSearchParams(location.search);
const toast = route.has(toastWindow);
const project = route.has(managementWindow);
if (toast || project) initializeHubLanguage('en');
root.render(<StrictMode>{toast ? <DesktopWorkToastStack /> : project ? <ProjectManagement /> : <Hub />}</StrictMode>);
import.meta.hot?.dispose(() => root.unmount());
