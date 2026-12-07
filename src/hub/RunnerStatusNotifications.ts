import type { ReactNode } from 'react';
import type { HubText } from './i18n';

type Notice = {
  title?: HubText;
  text: HubText;
  status?: HubText;
  tone?: 'error' | 'previous' | 'result';
  content?: ReactNode;
  onDismiss?: () => void;
};

type Entry = Notice & { id: number; source: object; expanded: boolean };

// The terminal presentation carries this store for the lifetime of one logical tab.
export class RunnerStatusNotifications {
  private readonly incidents = new Map<object, Entry>();
  private readonly dismissed = new WeakSet<object>();
  private nextId = 0;
  private currentProgress?: HubText;

  get entries() { return [...this.incidents.values()]; }
  get progress() { return this.currentProgress; }

  setProgress(text: HubText | undefined) { this.currentProgress = text; }

  publish(source: object, notice: Notice) {
    if (this.dismissed.has(source)) return;
    const current = this.incidents.get(source);
    this.incidents.set(source, {
      ...notice, source, id: current?.id ?? this.nextId++, expanded: current?.expanded ?? false,
    });
  }

  toggle(source: object) {
    const entry = this.incidents.get(source);
    if (entry) entry.expanded = !entry.expanded;
  }

  collapse(source: object) {
    const entry = this.incidents.get(source);
    if (entry) entry.expanded = false;
  }

  remove(source: object) { this.incidents.delete(source); }

  dismiss(source: object) {
    const entry = this.incidents.get(source);
    if (!entry) return;
    this.dismissed.add(source);
    this.remove(source);
    entry.onDismiss?.();
  }
}
