use super::{Menu, MenuItem, OPEN, EXIT, RECOVER};
use crate::{desktop_terminal, hub_view::View};
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{menu::PredefinedMenuItem, AppHandle, Manager, Runtime};

pub struct Status<R: Runtime> {
    pub menu: Menu<R>,
    ko: AtomicBool,
    open: MenuItem<R>,
    recover: MenuItem<R>,
    exit: MenuItem<R>,
    rows: [MenuItem<R>; 3],
}

impl<R: Runtime> Status<R> {
    pub fn new(app: &AppHandle<R>) -> tauri::Result<Self> {
        let item = |id, text, enabled| MenuItem::with_id(app, id, text, enabled, None::<&str>);
        let open = item(OPEN, "Open Hub", true)?;
        let recover = item(RECOVER, "Recover Hub UI", true)?;
        let exit = item(EXIT, "Exit", true)?;
        let rows = [
            item("hub-ui", "AgentRunnerHub", false)?,
            item("hub-visible", "Visible Runners  0", false)?,
            item("hub-standby", "Standby  0", false)?,
        ];
        let separator = PredefinedMenuItem::separator(app)?;
        let menu = Menu::with_items(app, &[&open, &recover, &exit, &separator, &rows[0], &rows[1], &rows[2]])?;
        Ok(Self { menu, ko: AtomicBool::new(false), open, recover, exit, rows })
    }

    pub fn language(&self, ko: bool) -> tauri::Result<()> {
        self.open.set_text(if ko { "허브 열기" } else { "Open Hub" })?;
        self.recover.set_text(if ko { "허브 화면 복구" } else { "Recover Hub UI" })?;
        self.exit.set_text(if ko { "종료" } else { "Exit" })?;
        self.ko.store(ko, Ordering::Relaxed);
        Ok(())
    }
}

// One bounded wakeup for a burst of native membership or control changes.
// No timer runs while idle and the protocol reader never waits for Windows.
pub(super) fn watch<R: Runtime>(app: &AppHandle<R>) {
    let changes = desktop_terminal::watch_activity(app);
    let app = app.clone();
    std::thread::spawn(move || {
        let status = app.state::<Status<R>>();
        let mut previous = [String::new(), String::new(), String::new()];
        while changes.recv().is_ok() {
            std::thread::sleep(std::time::Duration::from_millis(100));
            let _ = changes.try_recv();
            if !app.state::<View>().preserving() { break; }
            let ko = status.ko.load(Ordering::Relaxed);
            let activity = desktop_terminal::session_activity(&app);
            let ui = match (app.state::<View>().status(), ko) {
                ("checking", true) => "허브 응답 확인 중",
                ("checking", false) => "Checking Hub UI",
                ("recovering", true) => "허브 화면 복구 중",
                ("recovering", false) => "Recovering Hub UI",
                ("failed", true) => "복구 실패 · 허브 화면 복구를 다시 선택하세요",
                ("failed", false) => "Recovery failed · Try Recover Hub UI again",
                _ => "AgentRunnerHub",
            };
            let lines = [ui.to_string(), counts(&activity, false, ko), counts(&activity, true, ko)];
            for (i, line) in lines.into_iter().enumerate() {
                if line != previous[i] && status.rows[i].set_text(&line).is_ok() {
                    previous[i] = line;
                }
            }
        }
    });
}

fn counts(rows: &[serde_json::Value], standby: bool, ko: bool) -> String {
    let group = match (standby, ko) {
        (true, true) => "예비 Runner",
        (false, true) => "탭 Runner",
        (true, false) => "Standby",
        (false, false) => "Visible Runners",
    };
    let labels = if ko {
        ["확인 필요", "실패", "실행 중", "일시 중단", "혼합", "유휴", "알 수 없음"]
    } else {
        ["Attention", "Failed", "Running", "Suspended", "Mixed", "Idle", "Unknown"]
    };
    let mut totals = [0usize; 7];
    for row in rows {
        if !(if standby { row["standby"] == true } else { row["tab"].is_string() }) { continue; }
        let index = match row["activity"].as_str() {
            _ if row["failed"] == true => 1,
            Some("attention") => 0,
            Some("running") => 2,
            Some("suspended") => 3,
            Some("mixed") => 4,
            Some("idle") => 5,
            _ => 6,
        };
        totals[index] += 1;
    }
    let mut text = format!("{group}  {}", totals.iter().sum::<usize>());
    for (label, count) in labels.into_iter().zip(totals) {
        if count > 0 { text.push_str(&format!("   ·   {label} {count}")); }
    }
    text
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn counts_sessions_once_and_separates_standby() {
        let mut rows: Vec<_> = ["attention", "idle", "mixed", "suspended", "running", "unknown"]
            .map(|activity| json!({"tab": activity, "activity": activity})).into();
        rows.push(json!({"tab": "lost", "activity": "unknown", "failed": true}));
        rows.push(json!({"standby": true, "activity": "unknown"}));
        assert_eq!(counts(&rows, true, false), "Standby  1   ·   Unknown 1");
        assert_eq!(counts(&rows, false, false), "Visible Runners  7   ·   Attention 1   ·   Failed 1   ·   Running 1   ·   Suspended 1   ·   Mixed 1   ·   Idle 1   ·   Unknown 1");
        assert_eq!(counts(&rows, true, true), "예비 Runner  1   ·   알 수 없음 1");
    }
}
