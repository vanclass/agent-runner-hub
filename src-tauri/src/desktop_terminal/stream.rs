use super::{control, PtyEvent, PtyProvenance, Sink};
use std::{collections::VecDeque, sync::{Arc, Mutex}};
use tauri::async_runtime::{channel, spawn, Sender};

// Include metadata in both budgets so a stream of tiny writes is bounded too.
// Four MiB holds 512 full PTY reads. Share 32 MiB across larger fleets.
const SESSION_BYTES: usize = 4 * 1024 * 1024;
const INSTANCE_BYTES: usize = 8 * SESSION_BYTES;
const CONTROL_BACKLOG: usize = 16;

struct Chunk {
    bytes: Box<[u8]>,
    sequence: u64,
    size: (u16, u16),
}

impl Chunk {
    fn cost(&self) -> usize { self.bytes.len() + std::mem::size_of::<Self>() }
}

// Compact correlation survives protocol result pruning and a lost IPC response.
// Never copy instructions, payloads or credentials into delivery history.
#[derive(serde::Serialize)]
pub(super) struct Receipt {
    ticket: String,
    operation: &'static str,
    id: u64,
    generation: u64,
    connection: u64,
    outcome: Option<String>,
}

impl Receipt {
    fn observe(&mut self, snapshot: &control::Snapshot) {
        if self.connection != snapshot.presentation_generation || self.generation != snapshot.features.generation { return; }
        let result = if self.operation == "command" {
            snapshot.results.iter().find(|r| r.id == self.id).map(|r| (&r.state, &r.phase))
        } else {
            snapshot.features.results.iter().find(|r| r.id == self.id && r.operation == self.operation)
                .map(|r| (&r.state, &r.phase))
        };
        if let Some((state, phase)) = result {
            if matches!(state.as_str(), "failure" | "rejected" | "not-sent")
                || state == "accepted" && phase.as_deref() == Some("completed") {
                self.outcome = Some(state.clone());
            }
        }
    }
}

struct Subscriber {
    epoch: u64,
    sink: Sink,
    parsed: u64,
    sent: u64,
    replay: bool,
    fence: Option<(u64, (u16, u16))>,
    control_sent: bool,
    draining: bool,
    include_admissions: bool,
    updates: VecDeque<control::Update>,
    activity: Option<control::Update>,
}

#[derive(Default)]
struct History {
    limit: usize,
    retained: usize,
    chunks: VecDeque<Chunk>,
    size: (u16, u16),
    provenance: Option<PtyProvenance>,
    high: u64,
    termination_confirmed: bool,
    exit: Option<PtyEvent>,
    receipts: VecDeque<Receipt>,
    subscriber: Option<Subscriber>,
}

impl History {
    fn confirm_termination(&mut self) {
        self.termination_confirmed = true;
        if let Some(PtyEvent::Exit { settled, termination_error, .. }) = &mut self.exit {
            *settled = true;
            *termination_error = None;
        }
    }

    fn trim(&mut self) {
        while self.retained > self.limit && self.chunks.len() > 1 {
            self.retained -= self.chunks.pop_front().unwrap().cost();
        }
    }

    fn next(&mut self, id: &str) -> Option<(u64, Sink, PtyEvent)> {
        let sub = self.subscriber.as_mut()?;
        let epoch = sub.epoch;
        let sink = sub.sink.clone();
        let pending = sub.parsed < self.high || sub.control_sent || !sub.updates.is_empty() || sub.activity.is_some();
        let event = if !sub.draining && sub.fence.is_none() && self.termination_confirmed
            && (pending || self.exit.is_none()) {
            sub.draining = true;
            PtyEvent::Draining { id: id.into() }
        } else if !sub.control_sent && (!sub.updates.is_empty() || sub.activity.is_some()) {
            sub.control_sent = true;
            let admissions = std::mem::take(&mut sub.include_admissions).then(|| serde_json::json!(self.receipts));
            let update = sub.updates.pop_front().or_else(|| sub.activity.take())?;
            PtyEvent::Control { id: id.into(), update, receipt: true, admissions }
        } else if sub.sent != sub.parsed {
            return None;
        } else if let Some((_, (cols, rows))) = sub.fence.filter(|(seq, _)| sub.parsed >= *seq) {
            sub.fence = None;
            PtyEvent::CaughtUp { id: id.into(), cols, rows }
        } else if sub.sent < self.high {
            let offset = (sub.sent + 1).saturating_sub(self.chunks.front()?.sequence);
            let chunk = self.chunks.get(offset as usize)?;
            let provenance = (sub.parsed == 0).then(|| self.provenance.clone()).flatten();
            sub.sent = chunk.sequence;
            PtyEvent::Output { id: id.into(), sequence: chunk.sequence, bytes: chunk.bytes.to_vec(),
                provenance, cols: chunk.size.0, rows: chunk.size.1 }
        } else if !sub.control_sent {
            let exit = self.exit.clone()?;
            self.subscriber = None;
            exit
        } else {
            return None;
        };
        Some((epoch, sink, event))
    }
}

// One coalesced wake and at most one outstanding output and control message.
// Neither producer calls the renderer or waits for the subscriber.
pub(super) struct Stream {
    history: Arc<Mutex<History>>,
    wake: Sender<()>,
}

impl Stream {
    pub fn new(id: String) -> Self {
        let (wake, mut pending) = channel(1);
        let history = Arc::new(Mutex::new(History { limit: SESSION_BYTES, ..Default::default() }));
        let delivery = history.clone();
        spawn(async move {
            while pending.recv().await.is_some() {
                loop {
                    let next = delivery.lock().unwrap().next(&id);
                    let Some((epoch, sink, event)) = next else { break; };
                    if sink(event).is_err() {
                        let mut state = delivery.lock().unwrap();
                        if state.subscriber.as_ref().is_some_and(|s| s.epoch == epoch) {
                            state.subscriber = None;
                        }
                    }
                }
            }
        });
        Self { history, wake }
    }

    fn signal(&self) { let _ = self.wake.try_send(()); }

    pub fn budget(&self, count: usize) {
        let mut state = self.history.lock().unwrap();
        state.limit = SESSION_BYTES.min(INSTANCE_BYTES / count);
        state.trim();
    }

    pub fn resize(&self, cols: u16, rows: u16) {
        self.history.lock().unwrap().size = (cols, rows);
    }

    pub fn high(&self) -> u64 { self.history.lock().unwrap().high }

    pub fn delivery(&self) -> (u64, Option<serde_json::Value>) {
        let state = self.history.lock().unwrap();
        let subscriber = state.subscriber.as_ref().map(|sub| serde_json::json!({
            "epoch": sub.epoch, "sent": sub.sent, "acknowledged": sub.parsed,
            "stream": state.provenance.as_ref().map(|p| &p.stream_id)
        }));
        (state.high, subscriber)
    }

    pub fn subscribe(&self, epoch: u64, sink: Sink, snapshot: impl FnOnce() -> Option<control::Snapshot>, replay: bool) {
        let mut state = self.history.lock().unwrap();
        let updates = snapshot().into_iter().map(|snapshot| control::Update::Snapshot { snapshot }).collect();
        state.subscriber = Some(Subscriber { epoch, sink, parsed: 0, sent: 0, control_sent: false, draining: false,
            replay, include_admissions: replay, fence: replay.then_some((state.high, state.size)), updates, activity: None });
        self.signal();
    }

    #[cfg(windows)]
    pub fn attached(&self, epoch: u64) -> bool {
        self.history.lock().unwrap().subscriber.as_ref()
            .is_some_and(|sub| sub.epoch == epoch && sub.fence.is_none())
    }

    pub fn detach(&self) { self.history.lock().unwrap().subscriber = None; }

    pub fn acknowledge(&self, epoch: u64, sequence: u64) -> Result<(), String> {
        let mut state = self.history.lock().unwrap();
        let sub = state.subscriber.as_mut().filter(|s| s.epoch == epoch).ok_or("Obsolete PTY attachment")?;
        if sequence == 0 && sub.control_sent {
            sub.control_sent = false;
        } else if sequence > sub.parsed && sequence == sub.sent {
            sub.parsed = sequence;
        } else {
            return Err("Unexpected PTY cursor".into());
        }
        self.signal();
        Ok(())
    }

    pub fn append(&self, bytes: Vec<u8>, provenance: Option<PtyProvenance>) {
        let mut state = self.history.lock().unwrap();
        if provenance.is_some() { state.provenance = provenance; }
        state.high += 1;
        let chunk = Chunk { bytes: bytes.into(), size: state.size, sequence: state.high };
        state.retained += chunk.cost();
        state.chunks.push_back(chunk);
        state.trim();
        self.signal();
    }

    pub fn admitted(&self, epoch: u64, ticket: String, operation: &'static str,
        admission: &control::features::Admission, snapshot: impl FnOnce() -> Option<control::Snapshot>) {
        let control::features::Admission::Submitted { id, generation } = admission else { return; };
        let mut state = self.history.lock().unwrap();
        let Some(snapshot) = snapshot() else { return; };
        let mut receipt = Receipt { ticket, operation, id: *id, generation: *generation,
            connection: snapshot.presentation_generation, outcome: None };
        receipt.observe(&snapshot);
        if state.receipts.len() == 128 { state.receipts.pop_front(); }
        state.receipts.push_back(receipt);
        // An admission can finish after the document that submitted it has gone.
        if let Some(sub) = state.subscriber.as_mut().filter(|sub| sub.epoch != epoch) {
            sub.include_admissions = true;
            if sub.updates.is_empty() {
                sub.updates.push_back(control::Update::Snapshot { snapshot });
            }
            self.signal();
        }
    }

    // Return loss synchronously to the control owner so it can retire coverage
    // before publishing any further snapshots, including attachment seeds.
    pub fn control(&self, update: control::Update) -> bool {
        let mut state = self.history.lock().unwrap();
        if let control::Update::Snapshot { snapshot } = &update {
            for receipt in state.receipts.iter_mut().filter(|r| r.outcome.is_none()) { receipt.observe(snapshot); }
        }
        let Some(sub) = state.subscriber.as_mut() else { return false; };
        // Advisory wakeups cannot displace control observations or command receipts.
        if matches!(update, control::Update::ActivityChanged { .. }) {
            sub.activity = Some(update);
            self.signal();
            return false;
        }
        if sub.updates.len() == CONTROL_BACKLOG {
            sub.updates.clear();
            sub.include_admissions = true;
            return true;
        }
        sub.updates.push_back(update);
        self.signal();
        false
    }

    pub fn failed(&self) -> bool {
        matches!(&self.history.lock().unwrap().exit,
            Some(PtyEvent::Exit { code, error, settled, .. })
                if !settled || error.is_some() || code.is_some_and(|c| c != 0))
    }

    pub fn failed_launch(&self, exit: PtyEvent) {
        let mut state = self.history.lock().unwrap();
        if state.subscriber.as_ref().is_some_and(|s| !s.replay) { return; }
        state.exit = Some(exit);
        self.signal();
    }

    pub fn confirm_termination(&self) {
        let mut state = self.history.lock().unwrap();
        state.confirm_termination();
        self.signal();
    }

    pub fn finish(&self, exit: PtyEvent) {
        let mut state = self.history.lock().unwrap();
        state.exit = Some(exit);
        // Explicit close may have settled the job while root exit was joining the reader.
        if state.termination_confirmed || matches!(state.exit, Some(PtyEvent::Exit { settled: true, .. })) {
            state.confirm_termination();
        }
        self.signal();
    }
}
