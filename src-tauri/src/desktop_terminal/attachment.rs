use super::{control, OpenRequest, Session, Sessions, Sink};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{collections::HashMap, sync::{Arc, MutexGuard, atomic::Ordering}};

#[derive(Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Binding {
    pub tab: Option<String>,
    pub standby: Option<String>,
    #[serde(skip_deserializing)]
    pub root: Option<String>,
}

// Scoped to the app-managed registry (one Hub Instance), never the WebView profile.
#[derive(Default)]
pub(super) struct Document {
    epoch: u64,
    active: bool,
    pub shutdown: bool,
    edits: HashMap<String, (u64, String)>,
}

impl Sessions {
    fn current(&self, owner: &str, epoch: u64) -> Result<MutexGuard<'_, Document>, String> {
        let state = self.attachment.lock().unwrap();
        if owner != "main" || !state.active || state.epoch != epoch || state.shutdown {
            return Err("Obsolete Hub attachment".into());
        }
        Ok(state)
    }

    #[cfg(windows)]
    pub fn epoch(&self) -> u64 { self.attachment.lock().unwrap().epoch }

    #[cfg(windows)]
    pub fn rendered(&self, owner: &str, epoch: u64) -> Result<(), String> {
        let _document = self.current(owner, epoch)?;
        for session in self.sessions.lock().unwrap().values() {
            if session.phase() == "live" && session.binding.lock().unwrap().root.is_some()
                && !session.stream.attached(epoch) {
                return Err("Missing live Runner attachment".into());
            }
        }
        Ok(())
    }

    pub fn begin_shutdown(&self, owner: &str, epoch: u64) -> Result<(), String> {
        self.current(owner, epoch)?.shutdown = true;
        Ok(())
    }

    pub fn cancel_shutdown(&self) { self.attachment.lock().unwrap().shutdown = false; }

    pub fn discover(&self, owner: &str) -> Result<Value, String> {
        let mut state = self.attachment.lock().unwrap();
        if owner != "main" || state.shutdown { return Err("Unavailable Hub".into()); }
        state.edits.retain(|_, (_, value)| !value.is_empty());
        state.epoch += 1;
        state.active = true;
        let sessions = self.sessions.lock().unwrap();
        let inventory = sessions.iter().map(|(id, session)| {
            session.stream.detach();
            json!({ "id": id, "binding": &*session.binding.lock().unwrap(),
                "state": session.phase(), "high": session.stream.high() })
        }).collect::<Vec<_>>();
        Ok(json!({ "epoch": state.epoch, "sessions": inventory, "edits": state.edits }))
    }

    pub fn retire(&self, epoch: Option<u64>) {
        let mut state = self.attachment.lock().unwrap();
        if epoch.is_some_and(|e| e != state.epoch) { return; }
        state.active = false;
        for session in self.sessions.lock().unwrap().values() { session.stream.detach(); }
    }

    pub fn checkpoint(&self, owner: &str, epoch: u64, key: String, revision: u64, value: String) -> Result<(), String> {
        let mut state = self.current(owner, epoch)?;
        if state.edits.get(&key).is_some_and(|(r, _)| *r >= revision) { return Ok(()); }
        let used = state.edits.iter().filter(|(k, _)| **k != key)
            .map(|(k, (_, v))| k.len() + v.len()).sum::<usize>();
        if used + key.len() + value.len() > 8 * 1024 * 1024 { return Err("Hub checkpoint capacity reached".into()); }
        state.edits.insert(key, (revision, value));
        Ok(())
    }

    pub fn attached(&self, owner: &str, epoch: u64, id: &str) -> Result<Arc<Session>, String> {
        let _document = self.current(owner, epoch)?;
        self.owned(id, owner)
    }

    pub fn subscribe(&self, owner: &str, epoch: u64, id: &str, sink: Sink) -> Result<(), String> {
        let _document = self.current(owner, epoch)?;
        let session = self.owned(id, owner)?;
        session.stream.subscribe(epoch, sink, || session.control_snapshot().ok(), true);
        Ok(())
    }

    pub fn reserve(&self, owner: &str, epoch: u64, mut binding: Binding, request: &OpenRequest, sink: Sink)
        -> Result<(String, Arc<Session>), String> {
        let _document = self.current(owner, epoch)?;
        binding.root = request.runner_location.clone();
        if binding.root.is_some() && binding.tab.is_some() == binding.standby.is_some() {
            return Err("Missing Runner membership".into());
        }
        self.available(&binding)?;
        let (id, session) = self.insert(owner.into(), binding)?;
        session.stream.resize(request.cols, request.rows);
        session.stream.subscribe(epoch, sink, || None, false);
        Ok((id, session))
    }

    fn available(&self, candidate: &Binding) -> Result<(), String> {
        let mut sessions = self.sessions.lock().unwrap();
        // A restart can race the old document's final release message.
        sessions.retain(|_, session| {
            !session.releasable.load(Ordering::Acquire) || candidate.tab.is_none()
                || session.binding.lock().unwrap().tab != candidate.tab
        });
        for session in sessions.values() {
            let member = session.binding.lock().unwrap();
            if candidate.tab.is_some() && candidate.tab == member.tab ||
                candidate.standby.is_some() && candidate.standby == member.standby {
                return Err("Runner membership is already reserved".into());
            }
        }
        Ok(())
    }

    pub fn promote(&self, owner: &str, epoch: u64, id: &str, standby: String, tab: String) -> Result<(), String> {
        let _document = self.current(owner, epoch)?;
        let session = self.owned(id, owner)?;
        self.available(&Binding { tab: Some(tab.clone()), ..Default::default() })?;
        let mut binding = session.binding.lock().unwrap();
        if binding.standby.as_ref() != Some(&standby) || binding.tab.is_some() {
            return Err("Obsolete standby".into());
        }
        binding.tab = Some(tab);
        self.activity_changed();
        Ok(())
    }

    pub fn release(&self, owner: &str, epoch: u64, id: &str) -> Result<(), String> {
        let _document = self.current(owner, epoch)?;
        self.release_settled(id);
        Ok(())
    }

    pub(super) fn release_settled(&self, id: &str) {
        let mut sessions = self.sessions.lock().unwrap();
        if sessions.get(id).is_some_and(|s| s.releasable.load(Ordering::Acquire)) {
            sessions.remove(id);
            self.activity_changed();
        }
    }

    pub fn activity(&self) -> Vec<Value> {
        self.sessions.lock().unwrap().iter().map(|(id, session)| {
            let snapshot = session.control_snapshot().unwrap_or_default();
            let phase = session.phase();
            let available = phase == "live" && snapshot.state == "ready"
                && snapshot.observation_current && !snapshot.delivery_incomplete
                && snapshot.coverage.iter().any(|topic| topic == "runner.observation.changed");
            let binding = session.binding.lock().unwrap();
            let (high, subscriber) = session.stream.delivery();
            json!({ "id": id, "tab": binding.tab, "state": phase,
                "standby": binding.tab.is_none() && binding.standby.is_some(),
                "failed": session.stream.failed(), "current": available,
                "pid": session.pid.load(Ordering::Acquire), "runner": snapshot.runner_session_id, "generation": snapshot.presentation_generation,
                "high": high, "subscriber": subscriber,
                "connection": snapshot.state, "serial": snapshot.observation_serial,
                "ageMs": snapshot.observation_age_ms, "coverage": snapshot.coverage,
                "incomplete": snapshot.delivery_incomplete,
                "activity": if phase == "live" { snapshot.activity } else { control::Activity::Unknown } })
        }).collect()
    }
}

impl Session {
    pub fn record(&self, epoch: u64, ticket: Option<String>, operation: &'static str, admission: control::features::Admission)
        -> control::features::Admission {
        if let Some(ticket) = ticket.filter(|s| s.len() == 36) {
            self.stream.admitted(epoch, ticket, operation, &admission, || self.control_snapshot().ok());
        }
        admission
    }

    fn phase(&self) -> &'static str {
        if self.exit_finished.load(Ordering::Acquire) { "exited" }
        else if self.closing.load(Ordering::Acquire) { "closing" }
        else if self.started_process.load(Ordering::Acquire) { "live" }
        else { "opening" }
    }
}
