use portable_pty::CommandBuilder;
use std::{os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle}, time::{Duration, Instant}};
use windows_sys::Win32::System::JobObjects::*;

pub struct Job(OwnedHandle);

impl Job {
    pub fn new() -> Result<Self, String> {
        let handle = unsafe { CreateJobObjectW(std::ptr::null(), std::ptr::null()) };
        if handle.is_null() { return Err(std::io::Error::last_os_error().to_string()); }
        let job = Self(unsafe { OwnedHandle::from_raw_handle(handle) });
        let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = unsafe { std::mem::zeroed() };
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        let result = unsafe { SetInformationJobObject(handle, JobObjectExtendedLimitInformation,
            &limits as *const _ as *const _, std::mem::size_of_val(&limits) as u32) };
        if result == 0 { return Err(std::io::Error::last_os_error().to_string()); }
        Ok(job)
    }

    pub fn configure(&self, command: &mut CommandBuilder) {
        // Session retains this non-inheritable handle through spawn and all child execution.
        unsafe { command.set_windows_job(self.0.as_raw_handle() as usize); }
    }

    pub fn raw_handle(&self) -> windows_sys::Win32::Foundation::HANDLE {
        self.0.as_raw_handle()
    }

    pub fn terminate(&self) -> Result<(), String> {
        if matches!(self.active(), Ok(0)) { return Ok(()); }
        self.terminate_active()
    }

    pub(crate) fn active(&self) -> Result<u32, String> {
        let mut state: JOBOBJECT_BASIC_ACCOUNTING_INFORMATION = unsafe { std::mem::zeroed() };
        let result = unsafe { QueryInformationJobObject(self.raw_handle(), JobObjectBasicAccountingInformation,
            &mut state as *mut _ as *mut _, std::mem::size_of_val(&state) as u32, std::ptr::null_mut()) };
        if result == 0 { return Err(format!("Runner job query failed: {}", std::io::Error::last_os_error())); }
        Ok(state.ActiveProcesses)
    }

    fn terminate_active(&self) -> Result<(), String> {
        if unsafe { TerminateJobObject(self.raw_handle(), 1) } == 0 {
            let failure = format!("Runner job termination failed: {}", std::io::Error::last_os_error());
            return match self.active() {
                Ok(0) => Ok(()),
                Ok(count) => Err(format!("{failure}, {count} active")),
                Err(query) => Err(format!("{failure}, {query}")),
            };
        }
        let deadline = Instant::now() + Duration::from_secs(10);
        loop {
            if self.active()? == 0 { return Ok(()); }
            if Instant::now() >= deadline { return Err("Timed out waiting for the owned Runner job to empty".into()); }
            std::thread::sleep(Duration::from_millis(10));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows_sys::Win32::{Foundation::DuplicateHandle, System::Threading::GetCurrentProcess};

    const JOB_OBJECT_QUERY: u32 = 0x0004;

    fn restricted(full: &Job, rights: u32) -> Job {
        let mut restricted = std::ptr::null_mut();
        assert_ne!(unsafe { DuplicateHandle(GetCurrentProcess(), full.0.as_raw_handle(),
            GetCurrentProcess(), &mut restricted, rights, 0, 0) }, 0);
        Job(unsafe { OwnedHandle::from_raw_handle(restricted) })
    }

    #[test]
    fn empty_job_reconciles_denied_termination_but_missing_evidence_does_not() {
        let full = Job::new().unwrap();
        let query = restricted(&full, JOB_OBJECT_QUERY);
        query.terminate().unwrap();
        query.terminate_active().unwrap();
        let error = restricted(&full, 0).terminate().unwrap_err();
        assert!(error.contains("job termination failed") && error.contains("job query failed"));
        full.terminate().unwrap();
    }

    #[test]
    fn denied_termination_retains_live_job_until_retry() {
        use std::os::windows::process::CommandExt;
        use windows_sys::Win32::System::Threading::{CREATE_NO_WINDOW, CREATE_SUSPENDED};
        let full = Job::new().unwrap();
        let mut child = std::process::Command::new(std::env::current_exe().unwrap())
            .creation_flags(CREATE_SUSPENDED | CREATE_NO_WINDOW).spawn().unwrap();
        if unsafe { AssignProcessToJobObject(full.raw_handle(), child.as_raw_handle()) } == 0 {
            let error = std::io::Error::last_os_error();
            child.kill().unwrap();
            child.wait().unwrap();
            panic!("fixture job assignment failed: {error}");
        }
        let query = restricted(&full, JOB_OBJECT_QUERY);
        assert!(query.terminate().unwrap_err().contains("1 active"));
        full.terminate().unwrap();
        child.wait().unwrap();
        query.terminate().unwrap();
    }
}
