import { QuickSettings } from './QuickSettings';
import type { SingleEntry } from './singleEntry';

export function SingleEntryQuickSettings({ entry, installationRoot }: { entry: SingleEntry; installationRoot?: string }) {
  const { provider, runMode, execution } = entry.defaults;
  return <QuickSettings preconfigure catalog={entry.catalog} installationRoot={installationRoot}
    selection={{ provider, run_mode: runMode, account: execution?.account, modelProvider: execution?.modelProvider,
      model: { id: execution?.model, reasoning_effort: execution?.reasoning },
      service_tier: execution?.tier, root: execution?.root, target: execution?.target }}
    onChange={change => entry.selectQuickSetting(change)} />;
}
