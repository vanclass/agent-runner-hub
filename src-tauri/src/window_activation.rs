use std::{thread, time::{Duration, Instant}};
use windows_sys::Win32::{
    Foundation::HWND,
    UI::WindowsAndMessaging::{GetForegroundWindow, IsIconic, IsWindow, IsWindowVisible, SetForegroundWindow},
};

pub(crate) const ACTIVATION_WAIT: Duration = Duration::from_millis(1200);
const OBSERVATION_INTERVAL: Duration = Duration::from_millis(15);


pub(crate) fn wait_until_restored(target: HWND, deadline: Instant) -> Result<(), String> {
    wait_for(target, deadline, |_| unsafe { IsWindowVisible(target) != 0 && IsIconic(target) == 0 },
        "Window restoration was requested but did not complete").map(|_| ())
}

pub(crate) fn activate(target: HWND, deadline: Instant) -> Result<(), String> {
    let current = wait_for(target, deadline, |current| !current.is_null(),
        "Foreground transition did not settle before activation")?;
    if current == target {
        return Ok(());
    }
    if Instant::now() >= deadline {
        return Err("Activation deadline elapsed with a different window foreground".into());
    }
    let accepted = unsafe { SetForegroundWindow(target) };
    let failure = if accepted == 0 {
        "SetForegroundWindow returned 0"
    } else {
        "SetForegroundWindow returned nonzero without confirmed foreground activation"
    };
    wait_for(target, deadline, |current| current == target, failure).map(|_| ())
}

fn wait_for(target: HWND, deadline: Instant, ready: impl Fn(HWND) -> bool,
    failure: &str) -> Result<HWND, String> {
    loop {
        if unsafe { IsWindow(target) } == 0 {
            return Err(format!("{failure} (target window no longer exists)"));
        }
        let current = unsafe { GetForegroundWindow() };
        if ready(current) {
            return Ok(current);
        }
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            let relation = if current.is_null() { "no foreground window" }
                else if current == target { "target foreground" }
                else { "a different window still foreground" };
            return Err(format!("{failure} ({relation})"));
        }
        thread::sleep(OBSERVATION_INTERVAL.min(remaining));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_target_is_an_activation_or_restoration_failure() {
        let target = std::ptr::null_mut();
        let deadline = Instant::now();
        assert!(activate(target, deadline).unwrap_err().contains("activation"));
        assert!(wait_until_restored(target, deadline).unwrap_err().contains("restoration"));
    }
}
