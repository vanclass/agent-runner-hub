use super::{Counter, Details, Inventory, Process, Processors, Sessions};
use std::{mem::zeroed, time::Instant};
use tauri::{Runtime, WebviewWindow};

pub(super) const MEMORY_KIND: &str = "resident";

pub(super) fn discover<R: Runtime>(_: &WebviewWindow<R>, _: &Sessions, _: &super::Monitor) -> Inventory {
    Inventory::default()
}

// macOS identities are PIDs, so details are not offered.
pub(super) fn unix_ms(_: u64) -> Option<u64> {
    None
}

pub(super) fn details(_: u32, _: u64) -> Option<Details> {
    None
}

pub(super) fn processors() -> u32 {
    let mut count = 0u32;
    let mut size = size_of::<u32>();
    let status = unsafe {
        libc::sysctlbyname(c"hw.logicalcpu".as_ptr(), (&raw mut count).cast(),
            &mut size, std::ptr::null_mut(), 0)
    };
    if status == 0 { count } else { 0 }
}

// PC-wide readings are not measured on macOS. They stay unavailable rather than zero.
pub(super) fn processor_times() -> Option<Processors> {
    None
}

pub(super) fn physical_memory() -> Option<(u64, u64)> {
    None
}

#[allow(deprecated)]
fn resident_bytes() -> Option<u64> {
    unsafe {
        let mut info: libc::mach_task_basic_info = zeroed();
        let mut count = libc::MACH_TASK_BASIC_INFO_COUNT;
        let status = libc::task_info(libc::mach_task_self(), libc::MACH_TASK_BASIC_INFO,
            (&raw mut info).cast(), &mut count);
        (status == libc::KERN_SUCCESS && count >= libc::MACH_TASK_BASIC_INFO_COUNT)
            .then_some(info.resident_size)
    }
}

fn seconds(value: libc::timeval) -> f64 {
    value.tv_sec as f64 + value.tv_usec as f64 / 1_000_000.0
}

pub(super) fn read(pid: u32, details: Option<&mut Process>) -> Option<Counter> {
    if pid != std::process::id() {
        return None;
    }
    if let Some(p) = details {
        p.name = std::env::current_exe().ok()
            .and_then(|path| path.file_name().map(|s| s.to_string_lossy().into_owned()));
        p.memory = resident_bytes();
    }
    unsafe {
        let mut usage = zeroed();
        (libc::getrusage(libc::RUSAGE_SELF, &mut usage) == 0).then(|| Counter {
            identity: pid.into(),
            seconds: seconds(usage.ru_utime) + seconds(usage.ru_stime),
            at: Instant::now(),
        })
    }
}
