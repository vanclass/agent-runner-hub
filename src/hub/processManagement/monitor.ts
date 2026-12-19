import { useEffect, useRef, useState } from 'react';
import { sample, type Snapshot } from './snapshot';

import { defaultProcessView } from '../preferences';

export function useProcessMonitor(generation: string) {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [error, setError] = useState(false);
  const activity = useRef<(active: boolean) => void>(() => {});
  const setIntervalMs = useRef<(value: number) => void>(() => {});

  useEffect(() => {
    let disposed = false;
    let nativeActive = true;
    let visible = false;
    let epoch = 0;
    let pending = false;
    let timer: number | undefined;
    let fresh = true;
    let interval: number = defaultProcessView.interval;
    let origin = 0;

    setIntervalMs.current = value => {
      if (value === interval || disposed) return;
      interval = value;
      origin = performance.now();
      window.clearTimeout(timer);
      if (visible && !pending) void acquire(origin + interval);
    };

    async function acquire(deadline: number) {
      const started = performance.now();
      if (started < deadline) {
        timer = window.setTimeout(() => acquire(deadline), Math.ceil(deadline - started));
        return;
      }
      origin = deadline;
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
            ? origin + (Math.floor((now - origin) / interval) + 1) * interval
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

  return { snapshot, error, activity, setIntervalMs };
}
