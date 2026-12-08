import { createRoot } from 'react-dom/client';
import { HubOperationPanel } from '../../src/hub/HubOperationPanel';
import { useHubOperations } from '../../src/hub/HubOperations';
import { useWorkloadManagementFeed } from '../../src/hub/WorkloadManagementPresentation';

function Panel() {
  const { rows, revise, update, dismiss, externalUsage } = useHubOperations();
  useWorkloadManagementFeed(revise, update);
  return <HubOperationPanel rows={rows} dismiss={dismiss} externalUsage={externalUsage} focusWorkspace={() => {}} />;
}

export function mountPanel() {
  const container = document.createElement('div');
  document.body.append(container);
  createRoot(container).render(<Panel />);
}
