use super::{Counter, Process};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex, atomic::{AtomicBool, Ordering}},
};

// The work owns its slot even after a receiver times out.
pub(super) struct Flight(Arc<AtomicBool>);

impl Flight {
    pub(super) fn enter(flag: &Arc<AtomicBool>) -> Option<Self> {
        flag.compare_exchange(false, true, Ordering::Acquire, Ordering::Relaxed).ok()?;
        Some(Self(flag.clone()))
    }
}

impl Drop for Flight {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

#[derive(Default)]
pub(super) struct Baseline {
    processors: u32,
    counters: HashMap<u32, Counter>,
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
}

#[derive(Default)]
pub(crate) struct Monitor {
    current: Mutex<Option<(String, Baseline)>>,
    busy: Arc<AtomicBool>,
    #[cfg(windows)]
    pub(super) webview: Arc<AtomicBool>,
}

impl Monitor {
    pub(super) fn change(&self, generation: String, active: bool) {
        let mut current = self.current.lock().unwrap();
        if active {
            *current = Some((generation, Baseline::default()));
        } else if current.as_ref().is_some_and(|(id, _)| id == &generation) {
            *current = None;
        }
    }

    pub(crate) fn retire(&self) {
        *self.current.lock().unwrap() = None;
    }

    pub(super) fn begin(&self, generation: &str) -> Result<(Flight, Baseline), String> {
        let flight = Flight::enter(&self.busy).ok_or("Process sampling in progress")?;
        Ok((flight, self.replace(generation, Baseline::default())?))
    }

    pub(super) fn replace(&self, generation: &str, next: Baseline) -> Result<Baseline, String> {
        let mut current = self.current.lock().unwrap();
        let (_, previous) = current.as_mut().filter(|(id, _)| id == generation)
            .ok_or("Process monitor closed")?;
        Ok(std::mem::replace(previous, next))
    }
}
