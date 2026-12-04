import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../style.css';
import { Hub } from './Hub';
import { DesktopNotificationStack } from './DesktopNotificationStack';
import { toastWindow } from './desktopNotifications';
import { initializeHubLanguage } from './i18n';
import { ProjectManagement } from './ProjectManagementWindow';
import { managementWindow } from './projectManagement';
import { WorkloadManagement } from './WorkloadManagementWindow';
import { workloadWindow } from './workloadManagement';

const app = document.querySelector<HTMLElement>('#app');
if (!app) throw new Error('Web App requires an #app element.');

const root = createRoot(app);
const route = new URLSearchParams(location.search);
const toast = route.has(toastWindow);
const project = route.has(managementWindow);
const workload = route.has(workloadWindow);
if (toast || project || workload) initializeHubLanguage('en');
root.render(<StrictMode>{toast ? <DesktopNotificationStack /> : project ? <ProjectManagement />
  : workload ? <WorkloadManagement /> : <Hub />}</StrictMode>);
import.meta.hot?.dispose(() => root.unmount());
