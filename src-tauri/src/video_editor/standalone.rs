use super::service::Failure;
use crate::{desktop_terminal::job::Job, hub_instance::installation_location::read_location};
use std::{
    ffi::OsString, fs::{self, File, OpenOptions}, io,
    os::windows::fs::{MetadataExt, OpenOptionsExt},
    path::{Component, Path, PathBuf, Prefix},
    sync::Mutex, time::{Duration, Instant},
};
use tauri::{Builder, Context, Manager, WebviewWindowBuilder, Wry};
use windows_sys::Win32::{
    Storage::FileSystem::{GetDriveTypeW, FILE_ATTRIBUTE_REPARSE_POINT},
    System::{JobObjects::AssignProcessToJobObject, Threading::GetCurrentProcess},
};

pub(crate) struct Launch {
    pub location: Option<String>,
    pub path: Mutex<Option<PathBuf>>,
}

// A malformed dedicated invocation must never fall through to ordinary Hub startup.
pub(crate) fn selection(args: impl Iterator<Item = OsString>) -> Option<PathBuf> {
    let args: Vec<_> = args.collect();
    if !args.iter().any(|arg| arg == "--video-editor") { return None; }
    Some(match args.as_slice() {
        [flag, path] if flag == "--video-editor" && path != flag => PathBuf::from(path),
        _ => PathBuf::new(),
    })
}

pub(super) fn local_file(path: &Path) -> Result<PathBuf, Failure> {
    let invalid = || Failure::new("SOURCE_INVALID", "Select one regular video file on a local drive.");
    let text = path.to_str().ok_or_else(invalid)?;
    if text.is_empty() || text.starts_with(['\\', '/']) || text.ends_with(['\\', '/', '.', ' '])
        || path.file_name().is_none() {
        return Err(invalid());
    }
    if !path.is_absolute() && text.contains(':') { return Err(invalid()); }
    let absolute = std::path::absolute(path).map_err(|_| invalid())?;
    let Some(Component::Prefix(prefix)) = absolute.components().next() else { return Err(invalid()) };
    let Prefix::Disk(letter) = prefix.kind() else { return Err(invalid()) };
    let drive = [letter as u16, 58, 92, 0];
    // DRIVE_REMOVABLE, DRIVE_FIXED, DRIVE_CDROM or DRIVE_RAMDISK.
    if !matches!(unsafe { GetDriveTypeW(drive.as_ptr()) }, 2 | 3 | 5 | 6) { return Err(invalid()); }
    let mut current = PathBuf::new();
    for component in absolute.components() {
        current.push(component);
        if let Component::Normal(part) = component {
            let part = part.to_str().ok_or_else(invalid)?;
            let base = part.split('.').next().unwrap().trim_end().to_ascii_uppercase();
            if part.contains(':') || matches!(base.as_str(), "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$")
                || (base.starts_with("COM") || base.starts_with("LPT")) && base.chars().count() == 4
                    && base.ends_with(['0','1','2','3','4','5','6','7','8','9','¹','²','³']) {
                return Err(invalid());
            }
            let meta = current.symlink_metadata().map_err(|e| Failure::new("SOURCE_INVALID", e.to_string()))?;
            if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 { return Err(invalid()); }
        }
    }
    Ok(absolute)
}

struct Scratch {
    directory: PathBuf,
    lease: File,
}

impl Scratch {
    fn create(root: &Path) -> io::Result<Self> {
        let parent = root.join("video-editor-sessions");
        fs::create_dir_all(&parent)?;
        // Only reclaim our private sessions whose exclusive owner handle has gone away.
        for item in fs::read_dir(&parent)?.flatten() {
            if !item.file_name().to_string_lossy().starts_with("editor-")
                || !item.metadata().is_ok_and(|m| m.is_dir() && m.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT == 0) {
                continue;
            }
            let directory = item.path();
            if let Ok(lease) = OpenOptions::new().read(true).share_mode(0).open(directory.join("owner.lock")) {
                Self { directory, lease }.clean();
            }
        }
        let directory = tempfile::Builder::new().prefix("editor-").tempdir_in(parent)?;
        let lease = OpenOptions::new().write(true).create_new(true).share_mode(0).open(directory.path().join("owner.lock"))?;
        Ok(Self { directory: directory.keep(), lease })
    }

    fn clean(self) {
        let work = self.directory.join("work");
        if work.exists() && fs::remove_dir_all(work).is_err() { return; }
        drop(self.lease);
        if fs::remove_file(self.directory.join("owner.lock")).is_ok() {
            let _ = fs::remove_dir(self.directory);
        }
    }
}

pub(crate) fn run(builder: Builder<Wry>, mut context: Context<Wry>, path: PathBuf) {
    let job = Job::new().expect("Cannot create Video Editor job");
    // Join before any media or browser child can start. Windows closes the last
    // non-inheritable job handle on process loss, including TerminateProcess.
    if unsafe { AssignProcessToJobObject(job.raw_handle(), GetCurrentProcess()) } == 0 {
        panic!("Cannot contain Video Editor children: {}", io::Error::last_os_error());
    }
    // Closing this handle explicitly would terminate the editor itself.
    let job = std::mem::ManuallyDrop::new(job);
    let config = context.config().app.windows.iter().find(|w| w.label == "main").unwrap().clone();
    for window in &mut context.config_mut().app.windows { window.create = false; }
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    let app = builder.plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![super::video_editor, super::associations::video_associations])
        .setup(move |app| {
            let root = app.path().app_local_data_dir()?;
            let scratch = Scratch::create(&root)?;
            let work = scratch.directory.join("work");
            fs::create_dir(&work)?;
            let profile = work.join("webview2");
            fs::create_dir(&profile)?;
            tx.send(scratch)?;
            std::env::set_var("TEMP", &work);
            std::env::set_var("TMP", &work);
            std::env::set_var("WEBVIEW2_USER_DATA_FOLDER", &profile);
            std::env::remove_var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS");
            app.manage(Launch { location: read_location(&root).ok().flatten(), path: Mutex::new(Some(path)) });
            let window = WebviewWindowBuilder::from_config(app, &config)?
                .title("Video Editor").disable_drag_drop_handler()
                .data_directory(profile).incognito(true)
                .additional_browser_args("--autoplay-policy=no-user-gesture-required")
                .initialization_script("window.__VIDEO_EDITOR__ = true; window.__HUB_WEBVIEW2_FILE_DROP__ = true;")
                .build()?;
            crate::file_drop_windows::install(&window, config.use_https_scheme)?;
            Ok(())
        }).build(context).expect("Cannot start Video Editor");
    let code = app.run_return(|app, event| {
        if matches!(event, tauri::RunEvent::Exit) { super::shutdown(app); }
    });
    if let Ok(scratch) = rx.try_recv() {
        let start = Instant::now();
        while matches!(job.active(), Ok(n) if n > 1) && start.elapsed() < Duration::from_secs(10) {
            std::thread::sleep(Duration::from_millis(50));
        }
        if matches!(job.active(), Ok(1)) { scratch.clean(); }
    }
    if code != 0 { std::process::exit(code); }
}
