use std::{ptr::null_mut, thread, time::{Duration, Instant}};
use windows_sys::Win32::{
    Foundation::HWND,
    UI::WindowsAndMessaging::{GetForegroundWindow, IsIconic, IsWindow, IsWindowVisible, SetForegroundWindow},
};

pub(crate) const ACTIVATION_WAIT: Duration = Duration::from_millis(1200);
const OBSERVATION_INTERVAL: Duration = Duration::from_millis(15);

#[derive(Debug)]
pub(crate) enum ActivationError {
    Departed,
    Failed(String),
}

impl std::fmt::Display for ActivationError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Departed => formatter.write_str("Foreground changed or the target window closed"),
            Self::Failed(cause) => formatter.write_str(cause),
        }
    }
}

pub(crate) fn foreground_id() -> isize {
    unsafe { GetForegroundWindow() as isize }
}

pub(crate) struct Foreground {
    expected: HWND,
}

impl Foreground {
    pub(crate) fn new(expected: Option<isize>) -> Self {
        Self { expected: expected.unwrap_or_else(foreground_id) as HWND }
    }

    fn observe(&mut self, target: HWND) -> Result<HWND, ActivationError> {
        if !target.is_null() && unsafe { IsWindow(target) } == 0 {
            return Err(ActivationError::Departed);
        }
        let current = unsafe { GetForegroundWindow() };
        self.observe_current(target, current)?;
        Ok(current)
    }

    fn observe_current(&mut self, target: HWND, current: HWND) -> Result<(), ActivationError> {
        if current.is_null() {
            return Ok(());
        }
        if current == target || self.expected.is_null() {
            self.expected = current;
        } else if current != self.expected {
            return Err(ActivationError::Departed);
        }
        Ok(())
    }

    pub(crate) fn confirm_origin(&mut self, deadline: Instant) -> Result<(), ActivationError> {
        self.ready(null_mut(), deadline)
    }

    pub(crate) fn ready(&mut self, target: HWND, deadline: Instant) -> Result<(), ActivationError> {
        self.settled_foreground(target, deadline).map(|_| ())
    }

    fn settled_foreground(&mut self, target: HWND, deadline: Instant) -> Result<HWND, ActivationError> {
        self.wait_for(target, deadline, |current| !current.is_null(),
            "Foreground transition did not settle before the window request")
    }

    pub(crate) fn restored(&mut self, target: HWND, deadline: Instant) -> Result<(), ActivationError> {
        self.wait_for(target, deadline, |_| unsafe { IsWindowVisible(target) != 0 && IsIconic(target) == 0 },
            "Window restoration was requested but did not complete").map(|_| ())
    }

    pub(crate) fn activate(&mut self, target: HWND, deadline: Instant) -> Result<(), ActivationError> {
        let current = self.settled_foreground(target, deadline)?;
        if current == target {
            return Ok(());
        }
        if Instant::now() >= deadline {
            return Err(ActivationError::Failed("Activation deadline elapsed with the original window foreground".into()));
        }
        let accepted = unsafe { SetForegroundWindow(target) };
        let failure = if accepted == 0 {
            "SetForegroundWindow returned 0"
        } else {
            "SetForegroundWindow returned nonzero without confirmed foreground activation"
        };
        self.wait_for(target, deadline, |current| current == target, failure).map(|_| ())
    }

    fn wait_for(&mut self, target: HWND, deadline: Instant, mut ready: impl FnMut(HWND) -> bool,
        failure: &str) -> Result<HWND, ActivationError> {
        loop {
            let current = self.observe(target)?;
            if ready(current) {
                return Ok(current);
            }
            let remaining = deadline.saturating_duration_since(Instant::now());
            if remaining.is_zero() {
                let relation = if current.is_null() { "no foreground window" }
                    else if current == target { "target foreground" }
                    else { "original window still foreground" };
                return Err(ActivationError::Failed(format!("{failure} ({relation})")));
            }
            thread::sleep(OBSERVATION_INTERVAL.min(remaining));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn transient_null_preserves_the_expected_window_and_foreign_focus_ends_the_action() {
        let original = 1 as HWND;
        let target = 2 as HWND;
        let other = 3 as HWND;
        let mut foreground = Foreground { expected: original };
        assert!(foreground.observe_current(target, null_mut()).is_ok());
        assert_eq!(foreground.expected, original);
        assert!(foreground.observe_current(target, target).is_ok());
        assert_eq!(foreground.expected, target);
        assert!(foreground.observe_current(target, null_mut()).is_ok());
        assert!(matches!(foreground.observe_current(target, other), Err(ActivationError::Departed)));
        assert!(matches!(foreground.observe_current(target, original), Err(ActivationError::Departed)));
    }

    #[test]
    fn action_started_in_a_transition_binds_the_first_non_null_window() {
        let mut foreground = Foreground { expected: null_mut() };
        let original = 1 as HWND;
        let target = 2 as HWND;
        assert!(foreground.observe_current(target, null_mut()).is_ok());
        assert!(foreground.observe_current(target, original).is_ok());
        assert_eq!(foreground.expected, original);
    }
}
