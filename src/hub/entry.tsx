import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../style.css';
import { attachHub } from './hubAttachment';
import { Hub } from './Hub';
import { DesktopNotificationStack } from './DesktopNotificationStack';
import { toastWindow } from './desktopNotifications';
import { initializeHubLanguage } from './i18n';
import { ProcessManagement } from './processManagement/ProcessManagement';
import { ProjectManagement } from './ProjectManagementWindow';
import { managementWindow } from './projectManagement';
import { WorkloadManagement } from './WorkloadManagementWindow';
import { workloadWindow } from './workloadManagement';

const app = document.querySelector<HTMLElement>('#app');
if (!app) throw new Error('Web App requires an #app element.');

const root = createRoot(app);
const route = new URLSearchParams(location.search);
const generation = route.get('process-management');
const toast = route.has(toastWindow);
const project = route.has(managementWindow);
const workload = route.has(workloadWindow);
if (generation || toast || project || workload) initializeHubLanguage('en');
const render = () => root.render(<StrictMode>{generation ? <ProcessManagement generation={generation} />
  : toast ? <DesktopNotificationStack /> : project ? <ProjectManagement />
  : workload ? <WorkloadManagement /> : <Hub />}</StrictMode>);
if (generation || toast || project || workload) render();
else void attachHub().then(render, reason => { app.textContent = String(reason); });
import.meta.hot?.dispose(() => root.unmount());
