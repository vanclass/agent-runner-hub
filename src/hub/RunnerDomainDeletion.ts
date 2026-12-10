import type { RunnerNavigation } from './RunnerNavigation';
import type { RunnerPool } from './RunnerPool';
import type { RunnerSession } from './RunnerSession';

export class RunnerDomainDeletion {
  constructor(
    private readonly navigation: Pick<RunnerNavigation, 'deletableDomainTabs' | 'deleteEmptyDomain'>,
    private readonly pool: Pick<RunnerPool, 'domainTerminationBlock'>,
    private readonly sessions: Pick<ReadonlyMap<string, RunnerSession>, 'get'>,
    private readonly requestClose: (tab: string, deletingDomain: string) => Promise<boolean> | undefined,
    private readonly disposed: () => boolean,
  ) {}

  private domainDeletion(id: string) {
    const tabs = this.navigation.deletableDomainTabs(id);
    if (!tabs) return { reason: 'sidebar.domainDeleteLast' } as const;
    if (tabs.some(tab => this.sessions.get(tab)?.hasActiveWork))
      return { reason: 'sidebar.domainDeleteActive' } as const;
    const reason = this.pool.domainTerminationBlock(id);
    return reason ? { reason } : { tabs };
  }
  reason(id: string) { return this.domainDeletion(id).reason; }
  delete(id: string, confirmedTabs: readonly string[]) {
    const { tabs } = this.domainDeletion(id);
    if (this.disposed() || !tabs || tabs.some(tab => !confirmedTabs.includes(tab))) return [];
    const accepted: string[] = [];
    const settlements = tabs.flatMap(tab => {
      const settlement = this.requestClose(tab, id);
      if (!settlement) return [];
      accepted.push(tab);
      return settlement;
    });
    if (!tabs.length) this.navigation.deleteEmptyDomain(id);
    else void Promise.allSettled(settlements).then(results => {
      if (!this.disposed() && results.every(result => result.status === 'fulfilled' && result.value))
        this.navigation.deleteEmptyDomain(id);
    });
    return accepted;
  }
}
