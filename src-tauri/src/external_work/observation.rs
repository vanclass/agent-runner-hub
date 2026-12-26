use super::{Completion, Job, JobKey, Phase, Schedule, WorkerId};
use crate::management_desktop::Failure;
use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Presentation {
    pub(crate) operation_id: String,
    pub(super) group_id: Option<String>,
}

impl Presentation {
    pub(crate) fn independent(operation_id: String) -> Self {
        Self { operation_id, group_id: None }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Observation<'a> {
    capacity: usize,
    assigned: usize,
    starting: usize,
    idle: usize,
    idle_with_leases: usize,
    retiring: usize,
    unavailable: usize,
    waiting: usize,
    jobs: Vec<JobObservation<'a>>,
    terminal: Vec<JobObservation<'a>>,
    restarts: Vec<&'a super::restart::Target>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct JobObservation<'a> {
    key: &'a JobKey,
    method: &'a str,
    presentation: Option<&'a Presentation>,
    #[serde(flatten)]
    state: JobState<'a>,
}

#[derive(Serialize)]
#[serde(tag = "state", rename_all = "snake_case", rename_all_fields = "camelCase")]
enum JobState<'a> {
    Queued,
    Assigned { worker_id: WorkerId },
    Completed,
    Cancelled,
    Failed { failure: Option<&'a Failure>, diagnostic: Option<QueryDiagnostic<'a>> },
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct QueryDiagnostic<'a> {
    code: Option<&'a str>,
    reason: Option<&'a str>,
    next_action: Option<&'a str>,
}

impl<'a> JobObservation<'a> {
    fn new(job: &'a Job, state: JobState<'a>) -> Self {
        Self { key: &job.key, method: &job.request.method, presentation: job.presentation.as_ref(), state }
    }

    fn terminal(job: &'a Job, result: &'a Result<Completion, Failure>) -> Self {
        let state = match result {
            Err(failure) if failure.is_cancelled() => JobState::Cancelled,
            Err(failure) => JobState::Failed { failure: Some(failure), diagnostic: None },
            Ok(completion) => {
                let (response, failure) = completion.terminal_evidence();
                match (failure, observed_outcome(completion).or_else(|| response["outcome"].as_str())) {
                    (None, Some("success" | "accepted" | "decision_required" | "unchanged" | "skipped" | "removed" | "already_absent")) =>
                        JobState::Completed,
                    (None, Some("cancelled")) => JobState::Cancelled,
                    _ => {
                        let diagnostic = response.get("diagnostic").map(|record| QueryDiagnostic {
                            code: record["failure_code"].as_str(),
                            reason: record["actual_result"].as_str(),
                            next_action: record["recommended_next_action"].as_str(),
                        });
                        JobState::Failed { failure, diagnostic }
                    }
                }
            }
        };
        Self::new(job, state)
    }
}

fn observed_outcome(completion: &Completion) -> Option<&str> {
    let observed = &completion.observed;
    let Some(operation) = &observed.operation else {
        return observed.interaction.as_ref().and_then(|interaction| interaction["outcome"].as_str());
    };
    if operation["result"]["failure_code"] == "reservation_cancelled" { return Some("cancelled"); }
    operation["outcome"].as_str().or_else(|| operation["result"]["status"].as_str())
}

impl Schedule {
    pub(super) fn observation<'a>(&'a self, settled: &'a [(&Job, &Result<Completion, Failure>)]) -> Observation<'a> {
        let mut observation = Observation {
            capacity: self.desired, waiting: self.queue.len(),
            restarts: self.restarts.snapshot(),
            assigned: 0, starting: 0, idle: 0, idle_with_leases: 0, retiring: 0, unavailable: 0,
            jobs: self.queue.iter().map(|job| JobObservation::new(job, JobState::Queued)).collect(),
            terminal: settled.iter().map(|(job, result)| JobObservation::terminal(job, result)).collect(),
        };
        let mut available = 0;
        for (&worker_id, slot) in &self.workers {
            match &slot.phase {
                Phase::Starting if !slot.lost => observation.starting += 1,
                Phase::Idle if !slot.lost => {
                    if slot.leases.is_empty() { observation.idle += 1; }
                    else { observation.idle_with_leases += 1; }
                }
                Phase::Assigned(job) => {
                    observation.assigned += 1;
                    observation.jobs.push(JobObservation::new(job, JobState::Assigned { worker_id }));
                }
                Phase::Retiring => observation.retiring += 1,
                _ => {}
            }
            if !slot.lost && !matches!(slot.phase, Phase::Retiring) { available += 1; }
        }
        observation.unavailable = self.desired.saturating_sub(available);
        observation
    }

    pub(super) fn subscribe(&mut self, updates: Channel<serde_json::Value>) {
        self.observer = Some(updates);
        self.publish_observation(&[]);
    }

    pub(super) fn publish_observation(&self, settled: &[(&Job, &Result<Completion, Failure>)]) {
        if let Some(observer) = &self.observer {
            if let Ok(payload) = serde_json::to_value(self.observation(settled)) {
                let _ = observer.send(payload);
            }
        }
    }
}
