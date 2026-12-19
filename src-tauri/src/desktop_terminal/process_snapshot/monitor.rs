use super::{Counter, Process, Processors};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};

#[cfg(windows)]
use std::sync::atomic::{AtomicBool, Ordering};

// The work owns its slot even after a receiver times out.
#[cfg(windows)]
pub(super) struct Flight(Arc<AtomicBool>);

#[cfg(windows)]
impl Flight {
    pub(super) fn enter(flag: &Arc<AtomicBool>) -> Option<Self> {
        flag.compare_exchange(false, true, Ordering::Acquire, Ordering::Relaxed).ok()?;
        Some(Self(flag.clone()))
    }
}

#[cfg(windows)]
impl Drop for Flight {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

#[derive(Default)]
pub(super) struct Baseline {
    processors: u32,
    counters: HashMap<u32, Counter>,
    system: Option<Processors>,
}

impl Baseline {
    pub(super) fn new(processors: u32) -> Self {
        Self { processors, ..Self::default() }
    }

    pub(super) fn observe(&mut self, before: &Self, process: &mut Process, sample: Option<Counter>) {
        process.cpu = None;
        let Some(end) = sample else { return };
        if self.processors == before.processors {
            process.cpu = before.counters.get(&process.pid)
                .and_then(|start| end.usage(start, self.processors));
        }
        self.counters.insert(process.pid, end);
    }

    // Uses the same continuity rules as process rates. A missing sample breaks the baseline.
    pub(super) fn observe_system(&mut self, before: &Self, sample: Option<Processors>) -> Option<f64> {
        self.system = sample;
        let (end, start) = (sample?, before.system?);
        if self.processors == 0 || self.processors != before.processors {
            return None;
        }
        end.usage(&start)
    }
}

#[derive(Default)]
pub(crate) struct Monitor {
    current: Mutex<Option<(String, Baseline)>>,
    pub(super) sampling: Arc<tauri::async_runtime::Mutex<()>>,
    #[cfg(windows)]
    pub(super) webview: Arc<AtomicBool>,
}

impl Monitor {
    pub(super) fn start(&self, generation: String) {
        *self.current.lock().unwrap() = Some((generation, Baseline::default()));
    }

    pub(crate) fn retire(&self) {
        *self.current.lock().unwrap() = None;
    }

    pub(super) fn begin(&self, generation: &str) -> Result<Baseline, String> {
        self.replace(generation, Baseline::default())
    }

    // The creation identity a PID had in the latest completed sample of this generation.
    pub(super) fn observed(&self, generation: &str, pid: u32) -> Result<Option<u64>, String> {
        let current = self.current.lock().unwrap();
        let (_, baseline) = current.as_ref().filter(|(id, _)| id == generation)
            .ok_or("Process monitor closed")?;
        Ok(baseline.counters.get(&pid).map(|counter| counter.identity))
    }

    pub(super) fn replace(&self, generation: &str, next: Baseline) -> Result<Baseline, String> {
        let mut current = self.current.lock().unwrap();
        let (_, previous) = current.as_mut().filter(|(id, _)| id == generation)
            .ok_or("Process monitor closed")?;
        Ok(std::mem::replace(previous, next))
    }
}
