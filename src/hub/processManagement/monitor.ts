import { useEffect, useRef, useState } from 'react';
import { sample, type Snapshot } from './snapshot';

const interval = 1000;

export function useProcessMonitor(generation: string) {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [error, setError] = useState(false);
  const activity = useRef<(active: boolean) => void>(() => {});

  useEffect(() => {
    let disposed = false;
    let nativeActive = true;
    let visible = false;
    let epoch = 0;
    let pending = false;
    let timer: number | undefined;
    let fresh = true;

    async function acquire(deadline: number) {
      const started = performance.now();
      if (started < deadline) {
        timer = window.setTimeout(() => acquire(deadline), Math.ceil(deadline - started));
        return;
      }
      const request = epoch;
      pending = true;
      try {
        const result = await sample(generation, fresh);
        if (request === epoch) {
          fresh = !result;
          if (result) {
            setSnapshot(result);
            setError(false);
          }
        }
      } catch {
        if (request === epoch) {
          fresh = true;
          setError(true);
        }
      } finally {
        pending = false;
        if (visible) {
          const now = performance.now();
          // Resume once after an old flight drains. Otherwise skip all elapsed ticks.
          const next = request === epoch
            ? deadline + (Math.floor((now - deadline) / interval) + 1) * interval
            : now;
          void acquire(next);
        }
      }
    }

    function syncVisibility() {
      const active = !disposed && nativeActive && !document.hidden;
      if (active === visible) return;
      visible = active;
      epoch++;
      fresh = true;
      window.clearTimeout(timer);
      if (visible && !pending) void acquire(performance.now());
    }

    activity.current = active => {
      nativeActive = active;
      syncVisibility();
    };
    document.addEventListener('visibilitychange', syncVisibility);
    queueMicrotask(syncVisibility);
    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', syncVisibility);
      syncVisibility();
    };
  }, [generation]);

  return { snapshot, error, activity };
}
