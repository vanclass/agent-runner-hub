use super::{Failure, FailureKind, Phase, Slot, WorkerId};
use serde::Serialize;
use std::collections::BTreeMap;

#[derive(Default)]
pub(super) struct Restarts {
    sequence: u64,
    // The key moves from the original to the new slot only after Process::stop.
    current: BTreeMap<WorkerId, Target>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Receipt {
    request_id: u64,
    targets: Vec<Target>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Target {
    request_id: u64,
    worker_id: WorkerId,
    replacement_id: Option<WorkerId>,
    revision: u64,
    #[serde(flatten)]
    status: Status,
    #[serde(skip)]
    loss: Option<Failure>,
}

#[derive(Clone, Serialize)]
#[serde(tag = "state", rename_all = "snake_case")]
enum Status {
    WaitingForWork,
    WaitingForHandles,
    Restarting,
    Restarted,
    Failed { stage: &'static str, failure: Failure, cleanup: Option<String> },
    Unconfirmed { stage: &'static str, detail: &'static str },
}

impl Target {
    fn pending(&self) -> bool {
        matches!(self.status, Status::WaitingForWork | Status::WaitingForHandles | Status::Restarting)
    }

    fn set(&mut self, status: Status) {
        self.status = status;
        self.revision += 1;
    }
}

impl Restarts {
    pub(super) fn snapshot(&self) -> Vec<&Target> {
        self.current.values().collect()
    }

    pub(super) fn receipt(&self) -> Receipt {
        Receipt { request_id: self.sequence, targets: self.current.values().cloned().collect() }
    }

    pub(super) fn capture(&mut self, workers: &BTreeMap<WorkerId, Slot>) {
        self.sequence += 1;
        self.current.retain(|_, target| target.pending());
        for (&id, slot) in workers {
            if slot.lost || matches!(slot.phase, Phase::Retiring) { continue; }
            self.current.entry(id).or_insert_with(|| Target {
                request_id: self.sequence, worker_id: id, replacement_id: None, revision: 0,
                status: Status::Restarting, loss: None,
            });
        }
    }

    pub(super) fn reserved(&self, id: WorkerId) -> bool {
        self.current.get(&id).is_some_and(|t| t.worker_id == id && t.pending())
    }

    pub(super) fn waiting(&mut self, id: WorkerId, phase: &Phase) {
        if !self.reserved(id) { return; }
        let target = self.current.get_mut(&id).unwrap();
        let status = match phase {
            Phase::Assigned(_) => Status::WaitingForWork,
            Phase::Idle => Status::WaitingForHandles,
            Phase::Starting | Phase::Retiring => Status::Restarting,
        };
        if std::mem::discriminant(&target.status) != std::mem::discriminant(&status) {
            target.set(status);
        }
    }

    pub(super) fn lost(&mut self, id: WorkerId, failure: &Failure) {
        if let Some(target) = self.current.get_mut(&id).filter(|t| t.pending()) {
            target.loss.get_or_insert_with(|| failure.clone());
        }
    }

    pub(super) fn ready(&mut self, id: WorkerId) {
        if let Some(target) = self.current.get_mut(&id) {
            if target.replacement_id == Some(id) && target.pending() && target.loss.is_none() {
                target.set(Status::Restarted);
            }
        }
    }

    pub(super) fn finished(&mut self, id: WorkerId, launched: bool, failure: Option<&Failure>,
        cleanup: Option<&String>, start: Option<WorkerId>) {
        let Some(target) = self.current.get_mut(&id).filter(|t| t.pending()) else { return };
        let original = id == target.worker_id;
        let failure = failure.cloned().or_else(|| target.loss.take());
        if let Some(failure) = failure {
            let stage = match (original, launched) {
                (true, _) if cleanup.is_some() => "termination",
                (true, _) => "original",
                (false, true) => "readiness",
                (false, false) => "startup",
            };
            target.set(Status::Failed { stage, failure, cleanup: cleanup.cloned() });
        } else if let Some(error) = cleanup {
            target.set(Status::Failed { stage: "termination",
                failure: Failure::new(FailureKind::Shutdown, error.clone()), cleanup: None });
        } else if let Some(next) = start.filter(|_| original) {
            let mut target = self.current.remove(&id).unwrap();
            target.replacement_id = Some(next);
            target.set(Status::Restarting);
            self.current.insert(next, target);
        } else {
            target.set(Status::Unconfirmed { stage: "capacity", detail: "Worker retired without replacement at current capacity" });
        }
    }

    pub(super) fn interrupt(&mut self, stage: &'static str, detail: &'static str) {
        for target in self.current.values_mut().filter(|t| t.pending()) {
            target.set(Status::Unconfirmed { stage, detail });
        }
    }
}
