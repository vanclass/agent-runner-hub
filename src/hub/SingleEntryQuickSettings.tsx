import { rolePresentation } from './RunnerComposer';
import { useEffect } from 'react';
import { useHubTranslation } from './i18n';
import { QuickSettings } from './QuickSettings';
import type { SingleEntry } from './singleEntry';

export function SingleEntryQuickSettings({ entry, installationRoot, onSelectRunner }: {
  entry: SingleEntry; onSelectRunner: (id: string) => void; installationRoot?: string }) {
  const { provider, runMode, execution } = entry.defaults;
  const { tr } = useHubTranslation();
  const catalog = entry.catalog;
  useEffect(() => { if (!catalog.roles) entry.prepareRoles(); });
  return <QuickSettings preconfigure catalog={catalog} installationRoot={installationRoot}
    startupFailure={detail => entry.showStartupFailure(detail)}
    roles={{ rows: catalog.roles, committed: entry.role, blocked: tr(catalog.roleStatus),
      handoff: rolePresentation(entry.role).action || undefined, handoffAvailable: entry.role?.enabled !== false,
      onHandoff: () => void entry.handoff(installationRoot, onSelectRunner),
      select: row => entry.selectRole(row.id) }}
    selection={{ provider, run_mode: runMode, account: execution?.account, modelProvider: execution?.modelProvider,
      model: { id: execution?.model, reasoning_effort: execution?.reasoning },
      service_tier: execution?.tier, root: execution?.root, target: execution?.target }}
    onChange={change => entry.selectQuickSetting(change)} />;
}
