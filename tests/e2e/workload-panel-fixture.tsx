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
  container.className = 'hub shell-body';
  const main = document.querySelector<HTMLElement>('.workload-management')!;
  const appearance = () => { container.dataset.theme = main.dataset.theme; };
  appearance();
  new MutationObserver(appearance).observe(main, { attributes: true, attributeFilter: ['data-theme'] });
  container.style.cssText = 'position:fixed;right:0;top:0;height:100%;width:0;overflow:visible;z-index:10';
  document.body.append(container);
  createRoot(container).render(<Panel />);
}
