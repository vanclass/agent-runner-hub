use super::{Counter, Group, Inventory, Process, Processors, Sessions};

#[cfg(test)]
#[path = "windows_tests.rs"]
mod tests;
use std::{
    mem::{offset_of, size_of, size_of_val, zeroed},
    os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
    sync::{atomic::Ordering, mpsc},
    time::{Duration, Instant},
};
use tauri::{Runtime, WebviewWindow};
use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Environment8;
use windows::core::Interface;
use windows_sys::Win32::{
    Foundation::{ERROR_MORE_DATA, FILETIME, HANDLE},
    System::{JobObjects::*, ProcessStatus::*, SystemInformation::*, Threading::*},
};

fn members(job: HANDLE) -> Option<Vec<u32>> {
    let offset = offset_of!(JOBOBJECT_BASIC_PROCESS_ID_LIST, ProcessIdList);
    let mut capacity = 16;
    // Allow growth between the size hint and the next query without waiting for stability.
    for _ in 0..3 {
        let mut storage = vec![0usize; offset / size_of::<usize>() + capacity];
        let bytes = size_of_val(storage.as_slice()).try_into().ok()?;
        let ptr = storage.as_mut_ptr().cast::<JOBOBJECT_BASIC_PROCESS_ID_LIST>();
        let ok = unsafe {
            QueryInformationJobObject(job, JobObjectBasicProcessIdList, ptr.cast(), bytes,
                std::ptr::null_mut())
        };
        if ok == 0 && std::io::Error::last_os_error().raw_os_error() != Some(ERROR_MORE_DATA as i32) {
            return None;
        }
        let assigned = unsafe { (*ptr).NumberOfAssignedProcesses } as usize;
        let returned = unsafe { (*ptr).NumberOfProcessIdsInList } as usize;
        if ok != 0 && returned == assigned {
            return storage.get(offset / size_of::<usize>()..)?.get(..returned)?.iter()
                .map(|&pid| u32::try_from(pid).ok().filter(|id| *id != 0)).collect();
        }
        capacity = assigned.max(capacity * 2);
    }
    None
}

pub(super) const MEMORY_KIND: &str = "privateWorkingSet";

struct WebViewRequest {
    _flight: super::monitor::Flight,
    tx: mpsc::Sender<Group>,
}

fn webview(monitor: &super::Monitor, dispatch: impl FnOnce(WebViewRequest)) -> Option<Group> {
    let flight = super::monitor::Flight::enter(&monitor.webview)?;
    let (tx, rx) = mpsc::channel();
    dispatch(WebViewRequest { _flight: flight, tx });
    rx.recv_timeout(Duration::from_secs(1)).ok()
}

fn enumerate<R: Runtime>(window: &WebviewWindow<R>, request: WebViewRequest) {
    let _ = window.with_webview(move |view| unsafe {
        let request = request;
        let Ok(env) = view.environment().cast::<ICoreWebView2Environment8>() else { return };
        let Ok(infos) = env.GetProcessInfos() else { return };
        let mut count = 0;
        if infos.Count(&mut count).is_err() {
            return;
        }
        let mut group = Group { complete: count > 0, ..Group::default() };
        for index in 0..count {
            let mut pid = 0;
            if infos.GetValueAtIndex(index).and_then(|info| info.ProcessId(&mut pid)).is_ok() && pid > 0 {
                group.processes.push(Process::new(pid as u32));
            } else {
                group.complete = false;
            }
        }
        let _ = request.tx.send(group);
    });
}

pub(super) fn discover<R: Runtime>(window: &WebviewWindow<R>, sessions: &Sessions, monitor: &super::Monitor) -> Inventory {
    let webview = webview(monitor, |request| enumerate(window, request)).unwrap_or_default();
    Inventory { webview, runners: runners(sessions, window.label()) }
}

fn runners(sessions: &Sessions, owner: &str) -> Option<Vec<Group>> {
    sessions.sessions.lock().ok().map(|registry| {
        registry.iter().filter(|(_, s)| s.owner == owner)
            .map(|(id, session)| (id.clone(), session.clone())).collect::<Vec<_>>()
    }).map(|entries| {
        let mut groups = Vec::new();
        for (id, session) in entries {
            let tab = {
                let Ok(binding) = session.binding.lock() else { continue };
                if binding.root.is_none() || (binding.tab.is_none() && binding.standby.is_none()) {
                    continue;
                }
                binding.tab.clone()
            };
            let job = session.job.try_lock().ok().and_then(|guard| guard.clone());
            let ids = job.and_then(|job| members(job.raw_handle()));
            if ids.as_ref().is_some_and(Vec::is_empty) && session.exit_finished.load(Ordering::Acquire) {
                continue;
            }
            let mut processes: Vec<_> = ids.iter().flatten().copied().map(Process::new).collect();
            let root = session.pid.load(Ordering::Acquire) as u32;
            processes.sort_by_key(|p| (p.pid != root, p.pid));
            groups.push(Group {
                session: Some(id), tab, complete: !processes.is_empty(), processes,
            });
        }
        groups.sort_by(|a, b| a.session.cmp(&b.session));
        groups
    })
}

pub(super) fn processors() -> u32 {
    unsafe { GetActiveProcessorCount(ALL_PROCESSOR_GROUPS) }
}

fn ticks(time: FILETIME) -> u64 {
    (u64::from(time.dwHighDateTime) << 32) | u64::from(time.dwLowDateTime)
}

// Kernel time includes idle time, so kernel plus user covers every logical processor.
// GetSystemTimes reports only the calling thread's processor group, so several groups are unavailable.
pub(super) fn processor_times() -> Option<Processors> {
    unsafe {
        if GetActiveProcessorGroupCount() != 1 {
            return None;
        }
        let (mut idle, mut kernel, mut user) = (zeroed(), zeroed(), zeroed());
        (GetSystemTimes(&mut idle, &mut kernel, &mut user) != 0).then(|| Processors {
            idle: ticks(idle),
            total: ticks(kernel) + ticks(user),
        })
    }
}

// Capacity is usable physical memory. Used memory is everything that is not available.
fn physical(ok: bool, status: &MEMORYSTATUSEX) -> Option<(u64, u64)> {
    let total = status.ullTotalPhys;
    (ok && total > 0 && status.ullAvailPhys <= total).then(|| (total, total - status.ullAvailPhys))
}

pub(super) fn physical_memory() -> Option<(u64, u64)> {
    unsafe {
        let mut status: MEMORYSTATUSEX = zeroed();
        status.dwLength = size_of_val(&status) as u32;
        let ok = GlobalMemoryStatusEx(&mut status) != 0;
        physical(ok, &status)
    }
}

fn private_bytes(ok: bool, counters: &PROCESS_MEMORY_COUNTERS_EX2) -> Option<u64> {
    let end = offset_of!(PROCESS_MEMORY_COUNTERS_EX2, PrivateWorkingSetSize) + size_of::<usize>();
    let value = counters.PrivateWorkingSetSize;
    (ok && (counters.cb as usize) >= end && value != usize::MAX).then_some(value as u64)
}

pub(super) fn read(pid: u32, details: Option<&mut Process>) -> Option<Counter> {
    unsafe {
        let raw = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if raw.is_null() {
            return None;
        }
        let handle = OwnedHandle::from_raw_handle(raw);
        let h = handle.as_raw_handle();
        let mut created = zeroed();
        let mut exit = zeroed();
        let mut kernel = zeroed();
        let mut user = zeroed();
        let timed = GetProcessTimes(h, &mut created, &mut exit, &mut kernel, &mut user);
        let at = Instant::now();
        if let Some(p) = details {
            let mut path = [0u16; 1024];
            let mut length = path.len() as u32;
            if QueryFullProcessImageNameW(h, 0, path.as_mut_ptr(), &mut length) != 0 {
                let path = String::from_utf16_lossy(&path[..length as usize]);
                p.name = std::path::Path::new(&path).file_name().map(|s| s.to_string_lossy().into_owned());
            }
            // Probe the API itself. A legacy provider can leave the extension untouched.
            let mut counters = PROCESS_MEMORY_COUNTERS_EX2 {
                PrivateWorkingSetSize: usize::MAX,
                ..zeroed()
            };
            let size = size_of_val(&counters) as u32;
            let ok = GetProcessMemoryInfo(h, (&raw mut counters).cast(), size) != 0;
            p.memory = private_bytes(ok, &counters);
        }
        (timed != 0 && ticks(exit) == 0).then(|| Counter {
            identity: ticks(created),
            seconds: (ticks(kernel) + ticks(user)) as f64 / 10_000_000.0,
            at,
        })
    }
}
