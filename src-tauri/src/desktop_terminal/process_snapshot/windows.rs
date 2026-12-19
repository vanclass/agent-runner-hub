use super::{Counter, Details, Group, Inventory, Process, Processors, Sessions, Worker};

#[cfg(test)]
#[path = "windows_tests.rs"]
mod tests;
#[path = "webview.rs"]
mod webview;
use std::{
    mem::{offset_of, size_of, size_of_val, zeroed},
    os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
    sync::{atomic::Ordering, mpsc},
    time::{Duration, Instant},
};
use tauri::{Manager, Runtime, WebviewWindow};
use windows_sys::{
    Wdk::System::Threading::{NtQueryInformationProcess, ProcessBasicInformation, ProcessCommandLineInformation},
    Win32::{
        Foundation::{LocalFree, ERROR_INVALID_PARAMETER, ERROR_MORE_DATA, FILETIME, HANDLE, UNICODE_STRING},
        System::{JobObjects::*, ProcessStatus::*, SystemInformation::*, Threading::*},
        UI::Shell::CommandLineToArgvW,
    },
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
    deadline: Instant,
}

fn webview(monitor: &super::Monitor, dispatch: impl FnOnce(WebViewRequest)) -> Option<Group> {
    let flight = super::monitor::Flight::enter(&monitor.webview)?;
    let deadline = Instant::now() + Duration::from_secs(1);
    let (tx, rx) = mpsc::channel();
    dispatch(WebViewRequest { _flight: flight, tx, deadline });
    rx.recv_timeout(deadline.saturating_duration_since(Instant::now())).ok()
}

// The view inventory is dispatched first, so it is complete before the process query runs.
fn enumerate<R: Runtime>(window: &WebviewWindow<R>, request: WebViewRequest) {
    let views = webview::views(window, request.deadline);
    let _ = window.with_webview(move |view| webview::processes(view.environment(), views, request));
}

pub(super) fn discover<R: Runtime>(window: &WebviewWindow<R>, sessions: &Sessions, monitor: &super::Monitor) -> Inventory {
    let webview = webview(monitor, |request| enumerate(window, request)).unwrap_or_default();
    let manager = window.state::<std::sync::Arc<crate::external_work::ExternalWorkManager>>();
    Inventory { webview, runners: runners(sessions, window.label()), workers: Some(workers(&manager)) }
}

// Launched Workers only. A retired Worker leaves once its contained job settles.
fn workers(manager: &crate::external_work::ExternalWorkManager) -> Vec<Worker> {
    manager.processes().into_iter().map(|worker| {
        let ids = members(worker.job.raw_handle());
        let mut processes: Vec<_> = ids.iter().flatten().copied().map(Process::new).collect();
        processes.sort_by_key(|p| (p.pid != worker.root, p.pid));
        let root = processes.first().map(|p| p.pid).filter(|&pid| pid == worker.root);
        Worker { id: worker.id, state: worker.state, complete: ids.is_some(), root, processes }
    }).collect()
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
            let root = processes.first().map(|p| p.pid).filter(|&pid| pid == root && pid != 0);
            groups.push(Group {
                session: Some(id), tab, complete: !processes.is_empty(), root, processes,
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

// Process identity is the FILETIME creation time. Its Unix millisecond form identifies rows.
pub(super) fn unix_ms(identity: u64) -> Option<u64> {
    identity.checked_sub(116_444_736_000_000_000).map(|ticks| ticks / 10_000)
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
                p.path = Some(path);
            }
            if timed != 0 {
                p.created = unix_ms(ticks(created));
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

// A short purpose from known launch arguments. Free-form values, which can carry secrets, are never shown.
fn purpose(name: &str, args: &[String]) -> Option<String> {
    // Return fixed labels only. Even a plain module, script or switch value can be private.
    let name = name.to_ascii_lowercase();
    if name == "conhost.exe" || name == "openconsole.exe" {
        return Some("console host".into());
    }
    if name == "msedgewebview2.exe" {
        let value = |key: &str| args.iter().skip(1).find_map(|arg| arg.strip_prefix(key));
        return match (value("--type="), value("--utility-sub-type=")) {
            (None, _) => Some("browser".into()),
            (Some("renderer"), _) => Some("renderer".into()),
            (Some("gpu-process"), _) => Some("gpu-process".into()),
            (Some("utility"), Some("network.mojom.NetworkService")) =>
                Some("utility: network.mojom.NetworkService".into()),
            (Some("utility"), _) => Some("utility".into()),
            _ => None,
        };
    }
    if !matches!(name.as_str(), "python.exe" | "pythonw.exe") {
        return None;
    }
    let mut rest = args.iter().skip(1).map(String::as_str);
    while let Some(arg) = rest.next() {
        match arg {
            "-m" => return match rest.next()? {
                "runner" if rest.next() == Some("run") => Some("python -m runner run".into()),
                "runner" => Some("python -m runner".into()),
                "runner.agents.codex.computer_use.mcp" =>
                    Some("python -m runner.agents.codex.computer_use.mcp".into()),
                _ => None,
            },
            "-c" => return rest.next().map(|_| "python -c".into()),
            "-" => return Some("python -".into()),
            "-X" | "-W" => { rest.next()?; }
            "-I" | "-B" | "-u" | "-s" | "-S" | "-E" | "-O" | "-OO" => {}
            option if option.starts_with("-X") || option.starts_with("-W") => {}
            _ => return None,
        }
    }
    None
}

fn arguments(handle: HANDLE) -> Option<Vec<String>> {
    unsafe {
        let mut length = 0;
        NtQueryInformationProcess(handle, ProcessCommandLineInformation, std::ptr::null_mut(), 0, &mut length);
        let mut buffer = vec![0usize; (length as usize).div_ceil(size_of::<usize>())];
        let bytes = size_of_val(buffer.as_slice()) as u32;
        let status = NtQueryInformationProcess(handle, ProcessCommandLineInformation,
            buffer.as_mut_ptr().cast(), bytes, &mut length);
        if status < 0 || buffer.is_empty() {
            return None;
        }
        let line = &*buffer.as_ptr().cast::<UNICODE_STRING>();
        if line.Buffer.is_null() {
            return None;
        }
        let mut text = std::slice::from_raw_parts(line.Buffer, usize::from(line.Length) / 2).to_vec();
        text.push(0);
        let mut count = 0;
        let argv = CommandLineToArgvW(text.as_ptr(), &mut count);
        if argv.is_null() {
            return None;
        }
        let args = (0..count.max(0) as usize).map(|index| {
            let arg = *argv.add(index);
            let length = (0..).take_while(|&offset| *arg.add(offset) != 0).count();
            String::from_utf16_lossy(std::slice::from_raw_parts(arg, length))
        }).collect();
        LocalFree(argv.cast());
        Some(args)
    }
}

// Err(true) means the PID no longer identifies a running process. Err(false) leaves it unknown.
fn open(pid: u32) -> Result<(OwnedHandle, u64), bool> {
    unsafe {
        let raw = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if raw.is_null() {
            return Err(std::io::Error::last_os_error().raw_os_error() == Some(ERROR_INVALID_PARAMETER as i32));
        }
        let handle = OwnedHandle::from_raw_handle(raw);
        let (mut created, mut exit, mut kernel, mut user) = (zeroed(), zeroed(), zeroed(), zeroed());
        if GetProcessTimes(handle.as_raw_handle(), &mut created, &mut exit, &mut kernel, &mut user) == 0 {
            return Err(false);
        }
        if ticks(exit) != 0 {
            return Err(true);
        }
        Ok((handle, ticks(created)))
    }
}

// Collected only on request for a process whose creation identity is unchanged.
pub(super) fn details(pid: u32, identity: u64) -> Option<Details> {
    let (handle, created) = open(pid).ok()?;
    if created != identity {
        return None;
    }
    let h = handle.as_raw_handle();
    let mut basic: PROCESS_BASIC_INFORMATION = unsafe { zeroed() };
    let status = unsafe {
        NtQueryInformationProcess(h, ProcessBasicInformation, (&raw mut basic).cast(),
            size_of_val(&basic) as u32, std::ptr::null_mut())
    };
    let parent = (status >= 0).then_some(basic.InheritedFromUniqueProcessId as u32).filter(|&id| id != 0);
    // A parent created later reuses the PID of the process that started this one.
    let parent_running = parent.and_then(|id| match open(id) {
        Ok((_, started)) => Some(started <= created),
        Err(gone) => gone.then_some(false),
    });
    let mut process = Process::new(pid);
    read(pid, Some(&mut process));
    let purpose = process.name.as_deref().zip(arguments(h)).and_then(|(name, args)| purpose(name, &args));
    Some(Details { parent, parent_running, path: process.path, purpose })
}
