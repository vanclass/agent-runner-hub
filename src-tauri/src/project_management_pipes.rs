
use crate::desktop_terminal::job::Job;
use std::{
    ffi::{OsStr, OsString},
    fs::File,
    io,
    mem::{size_of, size_of_val, zeroed},
    os::windows::{ffi::OsStrExt, io::{AsRawHandle, FromRawHandle, OwnedHandle}},
    process::Command,
    ptr::{null, null_mut},
    sync::Arc,
    time::Duration,
};
use windows_sys::Win32::{
    Foundation::{SetHandleInformation, HANDLE, HANDLE_FLAG_INHERIT, WAIT_OBJECT_0, WAIT_TIMEOUT},
    Security::SECURITY_ATTRIBUTES,
    System::{Pipes::CreatePipe, Threading::*},
};

pub(super) struct Child {
    process: OwnedHandle,
    job: Arc<Job>,
    pid: u32,
}

impl Child {
    pub fn wait(&self, timeout: Duration) -> io::Result<Option<u32>> {
        match unsafe { WaitForSingleObject(self.process.as_raw_handle(), timeout.as_millis() as u32) } {
            WAIT_TIMEOUT => Ok(None),
            WAIT_OBJECT_0 => {
                let mut code = 0;
                check(unsafe { GetExitCodeProcess(self.process.as_raw_handle(), &mut code) })?;
                Ok(Some(code))
            }
            _ => Err(io::Error::last_os_error()),
        }
    }

    pub fn settle_tree(&self) -> Result<(), String> {
        self.job.terminate()
    }

    // The atomic launch containment is the ownership evidence for the whole tree.
    pub fn containment(&self) -> (Arc<Job>, u32) {
        (self.job.clone(), self.pid)
    }
}

fn check(success: i32) -> io::Result<()> {
    if success != 0 { Ok(()) } else { Err(io::Error::last_os_error()) }
}

fn pipe(parent_reads: bool) -> io::Result<(File, OwnedHandle)> {
    let attributes = SECURITY_ATTRIBUTES {
        nLength: size_of::<SECURITY_ATTRIBUTES>() as u32,
        lpSecurityDescriptor: null_mut(),
        bInheritHandle: 1,
    };
    let (mut read, mut write) = (null_mut(), null_mut());
    check(unsafe { CreatePipe(&mut read, &mut write, &attributes, 0) })?;
    let (read, write) = unsafe { (OwnedHandle::from_raw_handle(read), OwnedHandle::from_raw_handle(write)) };
    let (parent, child) = if parent_reads { (read, write) } else { (write, read) };
    check(unsafe { SetHandleInformation(parent.as_raw_handle(), HANDLE_FLAG_INHERIT, 0) })?;
    Ok((File::from(parent), child))
}

struct Attributes {
    data: Vec<usize>,
}

impl Attributes {
    fn new() -> io::Result<Self> {
        let mut size = 0;
        unsafe { InitializeProcThreadAttributeList(null_mut(), 2, 0, &mut size); }
        if size == 0 { return Err(io::Error::last_os_error()); }
        let mut data = vec![0; size.div_ceil(size_of::<usize>())];
        check(unsafe { InitializeProcThreadAttributeList(data.as_mut_ptr().cast(), 2, 0, &mut size) })?;
        Ok(Self { data })
    }

    fn pointer(&mut self) -> LPPROC_THREAD_ATTRIBUTE_LIST {
        self.data.as_mut_ptr().cast()
    }

    fn set(&mut self, attribute: u32, handles: &mut [HANDLE]) -> io::Result<()> {
        check(unsafe { UpdateProcThreadAttribute(self.pointer(), 0, attribute as usize,
            handles.as_mut_ptr().cast(), size_of_val(handles), null_mut(), null_mut()) })
    }
}

impl Drop for Attributes {
    fn drop(&mut self) {
        unsafe { DeleteProcThreadAttributeList(self.pointer()); }
    }
}

// Encode argv for the Windows CRT. Every argument remains a literal argument to
// the explicit executable, including spaces, quotes and trailing backslashes.
fn quoted(value: &OsStr, output: &mut Vec<u16>) {
    const QUOTE: u16 = b'"' as u16;
    const SLASH: u16 = b'\\' as u16;
    output.push(QUOTE);
    let mut slashes = 0;
    for unit in value.encode_wide() {
        if unit == SLASH {
            slashes += 1;
        } else {
            let count = if unit == QUOTE { slashes * 2 + 1 } else { slashes };
            output.extend(std::iter::repeat_n(SLASH, count));
            output.push(unit);
            slashes = 0;
        }
    }
    output.extend(std::iter::repeat_n(SLASH, slashes * 2));
    output.push(QUOTE);
}

fn wide(value: &OsStr) -> Vec<u16> {
    value.encode_wide().chain([0]).collect()
}

fn environment(command: &Command) -> Vec<u16> {
    // A Unicode environment block is ordered by case-insensitive variable name.
    let mut values = std::env::vars_os().map(|(key, value)| {
        (key.to_string_lossy().to_uppercase(), (key, value))
    }).collect::<std::collections::BTreeMap<_, _>>();
    for (key, value) in command.get_envs() {
        let canonical = key.to_string_lossy().to_uppercase();
        if let Some(value) = value {
            values.insert(canonical, (key.to_owned(), value.to_owned()));
        } else {
            values.remove(&canonical);
        }
    }
    let mut block = Vec::new();
    for (_, (key, value)) in values {
        let mut assignment = OsString::from(key);
        assignment.push("=");
        assignment.push(value);
        block.extend(wide(&assignment));
    }
    block.push(0);
    block
}

pub(super) fn spawn(command: &Command) -> Result<(Child, File, File, File), String> {
    let spawn = || -> io::Result<_> {
        let (input, child_input) = pipe(false)?;
        let (output, child_output) = pipe(true)?;
        let (errors, child_errors) = pipe(true)?;
        let mut handles = [child_input.as_raw_handle(), child_output.as_raw_handle(), child_errors.as_raw_handle()];
        let job = Arc::new(Job::new().map_err(io::Error::other)?);
        let mut jobs = [job.raw_handle()];
        let mut attributes = Attributes::new()?;
        attributes.set(PROC_THREAD_ATTRIBUTE_HANDLE_LIST, &mut handles)?;
        // Atomic containment also covers children created before the parent can run.
        attributes.set(PROC_THREAD_ATTRIBUTE_JOB_LIST, &mut jobs)?;

        let mut startup: STARTUPINFOEXW = unsafe { zeroed() };
        startup.StartupInfo.cb = size_of::<STARTUPINFOEXW>() as u32;
        startup.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
        [startup.StartupInfo.hStdInput, startup.StartupInfo.hStdOutput, startup.StartupInfo.hStdError] = handles;
        startup.lpAttributeList = attributes.pointer();
        let mut info: PROCESS_INFORMATION = unsafe { zeroed() };
        let executable = wide(command.get_program());
        let mut args = Vec::new();
        quoted(command.get_program(), &mut args);
        for argument in command.get_args() {
            args.push(b' ' as u16);
            quoted(argument, &mut args);
        }
        args.push(0);
        let mut env = environment(command);
        let cwd = wide(command.get_current_dir().expect("explicit managed process directory").as_os_str());
        check(unsafe { CreateProcessW(executable.as_ptr(), args.as_mut_ptr(), null(), null(), 1,
            CREATE_NO_WINDOW | EXTENDED_STARTUPINFO_PRESENT | CREATE_UNICODE_ENVIRONMENT,
            env.as_mut_ptr().cast(), cwd.as_ptr(), &startup.StartupInfo, &mut info) })?;
        let (process, _thread) = unsafe {
            (OwnedHandle::from_raw_handle(info.hProcess), OwnedHandle::from_raw_handle(info.hThread))
        };
        Ok((Child { process, job, pid: info.dwProcessId }, input, output, errors))
    };
    spawn().map_err(|error| format!("Could not launch contained Runner management process: {error}"))
}
