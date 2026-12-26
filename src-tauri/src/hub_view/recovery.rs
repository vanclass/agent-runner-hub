use crate::{desktop_terminal, hub_log, hub_window};
use std::{
    sync::{Arc, Condvar, Mutex},
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, EventTarget, Manager, Runtime};

// A transient hang or GPU restart gets a grace period. A navigation gets
// longer because attachment also waits for retained terminal bytes to parse.
const GRACE: Duration = Duration::from_secs(5);
const READY: Duration = Duration::from_secs(20);
const ATTEMPTS: usize = 2;

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub(super) enum Cause {
    GpuExit,
    Unresponsive,
    RendererExit,
    Manual,
    BrowserExit,
}

#[derive(Default, PartialEq)]
enum Phase {
    #[default]
    Running,
    Checking,
    Restoring { after: u64 },
    Failed,
    Shutdown,
}

#[derive(Default)]
struct State {
    phase: Phase,
    surface: u64,
    probe: u64,
    cause: Option<Cause>,
    rendered: Option<u64>,
    delivery: Delivery,
}

// An idle document has no deadline. A single outstanding delivery can
// expose an input-free hang that WebView2 does not report via ProcessFailed.
#[derive(Default)]
struct Delivery {
    document: u64,
    pending: std::collections::HashMap<(String, u64), Instant>,
    watching: bool,
}

#[derive(Default)]
pub struct View(Mutex<State>, Condvar);

impl View {
    pub fn preserving(&self) -> bool {
        self.0.lock().unwrap().phase != Phase::Shutdown
    }

    pub fn status(&self) -> &'static str {
        match self.0.lock().unwrap().phase {
            Phase::Checking => "checking",
            Phase::Restoring { .. } => "recovering",
            Phase::Failed => "failed",
            _ => "",
        }
    }

    pub(super) fn new_surface(&self) -> u64 {
        let mut state = self.0.lock().unwrap();
        state.surface += 1;
        state.surface
    }

    pub fn detached(&self, epoch: u64) {
        let mut state = self.0.lock().unwrap();
        if state.delivery.document == epoch {
            state.delivery.document = 0;
            state.delivery.pending.clear();
        }
    }

    pub fn acknowledge(&self, epoch: u64, id: String, sequence: u64,
        accept: impl FnOnce() -> Result<(), String>) -> Result<(), String> {
        // Stream wakes the sender on acceptance. Serialize removal with the next
        // delivery because successive control messages reuse sequence zero.
        let mut state = self.0.lock().unwrap();
        accept()?;
        if state.delivery.document == epoch {
            state.delivery.pending.remove(&(id, sequence));
            if state.phase == Phase::Checking { self.1.notify_one(); }
        }
        Ok(())
    }

    pub fn rendered(&self, epoch: u64, probe: u64) {
        let mut state = self.0.lock().unwrap();
        if epoch > state.delivery.document {
            state.delivery.document = epoch;
            state.delivery.pending.clear();
        }
        let accepted = match state.phase {
            Phase::Checking => state.probe == probe,
            Phase::Restoring { after } => probe == 0 && epoch > after,
            _ => false,
        };
        if accepted {
            state.rendered = Some(epoch);
            self.1.notify_one();
        }
    }

    pub fn shutdown<R: Runtime>(&self, app: &AppHandle<R>) -> Result<(), String> {
        let main = app.get_webview_window("main").ok_or("Hub view is unavailable")?;
        {
            let mut state = self.0.lock().unwrap();
            if matches!(state.phase, Phase::Restoring { .. } | Phase::Shutdown) {
                return Err("Hub view is changing".into());
            }
            state.phase = Phase::Shutdown;
            self.1.notify_one();
        }
        main.destroy().map_err(|error| {
            self.0.lock().unwrap().phase = Phase::Running;
            error.to_string()
        })
    }
}

pub(super) fn log<R: Runtime>(app: &AppHandle<R>, code: &str, actual: String, next: &str) {
    let store = app.state::<Arc<hub_log::Store>>();
    if let Err(error) = store.record_native(hub_log::Event {
        component: "system".into(), operation: "view-recovery".into(), runner: String::new(),
        target: "main".into(), expected: "attached and rendered".into(),
        actual, code: code.into(), next_action: next.into(),
    }) {
        eprintln!("Hub recovery log unavailable: {error}");
    }
    // A restored document may already have loaded its history.
    if matches!(code, "HUB_VIEW_RESPONSIVE" | "HUB_VIEW_RESTORED" | "HUB_VIEW_UNRESOLVED" | "HUB_VIEW_AUXILIARY_FAILED") {
        let _ = app.emit_to(EventTarget::webview_window("main"), "hub-view-log-changed", ());
    }
}

pub fn delivered<R: Runtime>(app: &AppHandle<R>, epoch: u64, id: &str, sequence: u64) {
    let view = app.state::<View>();
    let mut state = view.0.lock().unwrap();
    if !matches!(state.phase, Phase::Running | Phase::Checking) || state.delivery.document != epoch { return; }
    state.delivery.pending.insert((id.to_owned(), sequence), Instant::now() + GRACE);
    arm(app, &mut state);
}

fn arm<R: Runtime>(app: &AppHandle<R>, state: &mut State) {
    if state.phase != Phase::Running || state.delivery.pending.is_empty() || state.delivery.watching { return; }
    state.delivery.watching = true;
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || watch_delivery(&app));
}

pub fn recover<R: Runtime>(app: &AppHandle<R>) {
    request(app, None, Cause::Manual, "tray".into());
}

// Both WebView2 callbacks can describe the same browser death, in either
// order. A more severe event supersedes a probe or a pending reload.
pub(super) fn request<R: Runtime>(app: &AppHandle<R>, surface: Option<u64>, cause: Cause, detail: String) {
    if begin(app.state::<View>().inner(), surface, cause) {
        let app = app.clone();
        std::thread::spawn(move || run(&app, cause, detail));
    }
}

fn begin(view: &View, surface: Option<u64>, cause: Cause) -> bool {
    let mut state = view.0.lock().unwrap();
    if surface.is_some_and(|s| s != state.surface) { return false; }
    match state.phase {
        Phase::Shutdown => return false,
        Phase::Failed if cause != Cause::Manual => return false,
        Phase::Restoring { .. } if !matches!(cause, Cause::BrowserExit | Cause::RendererExit) => return false,
        Phase::Checking | Phase::Restoring { .. } => {
            if state.cause < Some(cause) {
                state.cause = Some(cause);
                view.1.notify_one();
            }
            return false;
        }
        _ => {}
    }
    state.probe += 1;
    state.phase = Phase::Checking;
    state.cause = Some(cause);
    state.rendered = None;
    true
}

fn watch_delivery<R: Runtime>(app: &AppHandle<R>) {
    let view = app.state::<View>();
    loop {
        let mut state = view.0.lock().unwrap();
        let Some(((id, sequence), deadline)) = state.delivery.pending.iter().min_by_key(|(_, at)| **at) else {
            state.delivery.watching = false;
            return;
        };
        if let Some(wait) = deadline.checked_duration_since(Instant::now()) {
            drop(state);
            std::thread::sleep(wait);
            continue;
        }
        let detail = format!("delivery overdue epoch {} PTY {id} sequence {sequence}", state.delivery.document);
        state.delivery.watching = false;
        if state.phase != Phase::Running { return; }
        let (epoch, surface) = (state.delivery.document, state.surface);
        drop(state);
        if desktop_terminal::document_epoch(app) == epoch {
            request(app, Some(surface), Cause::Unresponsive, detail);
        }
        return;
    }
}

impl State {
    fn responsive(&self, challenge: Instant) -> bool {
        // A working animation frame alone cannot confirm PTY or control delivery.
        self.rendered.is_some() && self.delivery.pending.values().all(|deadline| *deadline > challenge)
    }
}

fn run<R: Runtime>(app: &AppHandle<R>, cause: Cause, detail: String) {
    let view = app.state::<View>();
    hub_window::refresh(app);
    log(app, "HUB_VIEW_REQUEST", format!("{cause:?} {detail}"), "Check Hub UI");
    if cause <= Cause::Unresponsive {
        let challenge = Instant::now();
        let probe = view.0.lock().unwrap().probe;
        if let Some(main) = app.get_webview_window("main") {
            let _ = main.eval(format!("window.__HUB_RENDER__?.({probe})"));
        }
        let state = view.0.lock().unwrap();
        let (mut state, _) = view.1.wait_timeout_while(state, GRACE, |s| {
            s.phase == Phase::Checking && !s.responsive(challenge) && s.cause <= Some(Cause::Unresponsive)
        }).unwrap();
        if state.phase == Phase::Shutdown { return; }
        if state.responsive(challenge) && state.cause <= Some(Cause::Unresponsive) {
            state.phase = Phase::Running;
            arm(app, &mut state);
            drop(state);
            log(app, "HUB_VIEW_RESPONSIVE", format!("{cause:?} cleared"), "None");
            hub_window::refresh(app);
            return;
        }
    }

    let main = app.get_webview_window("main");
    let visible = main.as_ref().and_then(|w| w.is_visible().ok()).unwrap_or(true);
    drop(main);
    for index in 0..ATTEMPTS {
        let after = desktop_terminal::document_epoch(app);
        let mut state = view.0.lock().unwrap();
        if state.phase == Phase::Shutdown { return; }
        let reason = state.cause.take().unwrap_or(cause);
        let reload = index == 0 && reason < Cause::Manual;
        // Retire callbacks from the old control before initiating destruction.
        if !reload { state.surface += 1; }
        state.phase = Phase::Restoring { after };
        state.rendered = None;
        drop(state);
        hub_window::refresh(app);
        let action = if reload { "Reload" } else { "Recreate" };
        let attempt = format!("{reason:?} {action} {} after epoch {after}", index + 1);
        log(app, "HUB_VIEW_ATTEMPT", attempt.clone(), "Wait for attached workspace");
        let result = if reload {
            // The toast ready handshake belonged to the lost document.
            crate::desktop_notifications::retire(app);
            app.get_webview_window("main").ok_or_else(|| "Missing Hub window".to_string())
                .and_then(|main| main.reload().map_err(|e| e.to_string()))
        } else {
            super::rebuild(app, visible)
        };
        let state = view.0.lock().unwrap();
        let (mut state, _) = view.1.wait_timeout_while(state, READY, |s| {
            result.is_ok() && s.rendered.is_none() && s.cause < Some(Cause::RendererExit)
        }).unwrap();
        if let Some(epoch) = state.rendered.filter(|_| result.is_ok() && state.cause < Some(Cause::RendererExit)) {
            state.phase = Phase::Running;
            drop(state);
            log(app, "HUB_VIEW_RESTORED", format!("{action} rendered epoch {epoch}"), "None");
            hub_window::refresh(app);
            return;
        }
        let last = index + 1 == ATTEMPTS;
        let problem = if result.is_err() { "dispatch failed".into() }
            else if let Some(failure) = state.cause { format!("{failure:?}") }
            else { "readiness timeout".into() };
        if last { state.phase = Phase::Failed; }
        drop(state);
        log(app, if last { "HUB_VIEW_UNRESOLVED" } else { "HUB_VIEW_RETRY" },
            format!("{attempt} {problem}"), if last { "Recover Hub UI from tray" } else { "Recreate" });
    }
    hub_window::refresh(app);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_worker_for_related_failures_and_only_manual_after_exhaustion() {
        let view = View::default();
        let first = Some(view.new_surface());
        assert!(begin(&view, first, Cause::GpuExit));
        assert!(!begin(&view, first, Cause::Unresponsive));
        assert!(!begin(&view, None, Cause::Manual));
        assert!(!begin(&view, first, Cause::BrowserExit));
        assert!(!begin(&view, first, Cause::RendererExit));
        assert_eq!(view.0.lock().unwrap().cause, Some(Cause::BrowserExit));
        let next = Some(view.new_surface());
        view.0.lock().unwrap().phase = Phase::Failed;
        assert!(!begin(&view, next, Cause::BrowserExit));
        assert!(begin(&view, None, Cause::Manual));
        assert!(!begin(&view, first, Cause::BrowserExit));
        assert_eq!(view.0.lock().unwrap().cause, Some(Cause::Manual));
        view.0.lock().unwrap().phase = Phase::Shutdown;
        assert!(!begin(&view, None, Cause::Manual));
    }

    #[test]
    fn render_and_unrelated_receipts_cannot_clear_a_stalled_delivery() {
        let view = View::default();
        view.rendered(1, 0);
        let challenge = Instant::now();
        assert!(begin(&view, None, Cause::Unresponsive));
        for key in [("a", 42), ("a", 0), ("b", 1)] {
            view.0.lock().unwrap().delivery.pending.insert((key.0.into(), key.1), challenge);
        }
        view.rendered(1, 1);
        view.acknowledge(1, "b".into(), 1, || Ok(())).unwrap();
        view.acknowledge(1, "a".into(), 0, || Ok(())).unwrap();
        assert!(view.acknowledge(1, "a".into(), 42, || Err("obsolete".into())).is_err());
        assert!(!view.0.lock().unwrap().responsive(challenge));
        view.acknowledge(1, "a".into(), 42, || Ok(())).unwrap();
        assert!(view.0.lock().unwrap().responsive(challenge));
    }

    #[test]
    fn challenge_and_restoration_have_distinct_render_fences() {
        let view = View::default();
        assert!(begin(&view, Some(view.new_surface()), Cause::GpuExit));
        view.rendered(1, 0);
        assert_eq!(view.0.lock().unwrap().rendered, None);
        view.rendered(1, 1);
        assert_eq!(view.0.lock().unwrap().rendered, Some(1));
        {
            let mut state = view.0.lock().unwrap();
            state.phase = Phase::Restoring { after: 1 };
            state.rendered = None;
        }
        view.rendered(1, 0);
        view.rendered(2, 1);
        assert_eq!(view.0.lock().unwrap().rendered, None);
        view.rendered(2, 0);
        assert_eq!(view.0.lock().unwrap().rendered, Some(2));
        view.detached(1);
        assert_eq!(view.0.lock().unwrap().delivery.document, 2);
        view.detached(2);
        assert_eq!(view.0.lock().unwrap().delivery.document, 0);
    }
}
