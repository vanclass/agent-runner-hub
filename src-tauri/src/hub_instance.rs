use std::{
    fs::{self, File, OpenOptions, TryLockError},
    io,
    path::Path,
};

pub(crate) mod installation_location;

pub enum Ownership {
    Persistent { _lease: File },
    Transient,
}

impl Ownership {
    pub fn acquire(root: &Path) -> io::Result<Self> {
        fs::create_dir_all(root)?;
        // Keep the lock file in place. Replacing it could create two independent locks.
        let lease = OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(root.join("hub-instance.lock"))?;
        match lease.try_lock() {
            Ok(()) => Ok(Self::Persistent { _lease: lease }),
            Err(TryLockError::WouldBlock) => Ok(Self::Transient),
            Err(TryLockError::Error(error)) => Err(error),
        }
    }
}

pub struct Instance {
    ownership: Ownership,
    #[cfg(windows)]
    scratch: Option<tempfile::TempDir>,
}

impl Instance {
    pub fn new(root: &Path) -> io::Result<Self> {
        let ownership = Ownership::acquire(root)?;
        #[cfg(windows)]
        let scratch = if matches!(ownership, Ownership::Transient) {
            let scratch = tempfile::Builder::new().prefix("agent-runner-hub-").tempdir()?;
            // WebView2 gives the environment override precedence over its builder path.
            // This is Windows-only and runs before the first webview is created.
            std::env::set_var("WEBVIEW2_USER_DATA_FOLDER", scratch.path().join("webview2"));
            Some(scratch)
        } else {
            None
        };
        Ok(Self {
            ownership,
            #[cfg(windows)]
            scratch,
        })
    }

    pub fn is_transient(&self) -> bool {
        matches!(self.ownership, Ownership::Transient)
    }

    #[cfg(windows)]
    pub fn scratch_path(&self) -> Option<&Path> {
        self.scratch.as_ref().map(tempfile::TempDir::path)
    }

    pub fn webview<'a, R: tauri::Runtime, M: tauri::Manager<R>>(
        &self,
        builder: tauri::WebviewWindowBuilder<'a, R, M>,
    ) -> tauri::WebviewWindowBuilder<'a, R, M> {
        let builder = builder.general_autofill_enabled(false);
        if !self.is_transient() {
            return builder;
        }
        let builder = builder.incognito(true).initialization_script(
            "Object.defineProperty(window, '__HUB_TRANSIENT__', { value: true });"
        );
        #[cfg(windows)]
        let builder = builder.data_directory(self.scratch.as_ref().unwrap().path().join("webview2"));
        builder
    }

    pub fn title(&self, base: &str, language: &str) -> String {
        if !self.is_transient() {
            return base.to_owned();
        }
        let suffix = if language == "ko" { "임시 인스턴스" } else { "Transient Instance" };
        format!("{base} — {suffix}")
    }
}

#[tauri::command]
pub fn hub_instance_language<R: tauri::Runtime>(
    window: tauri::Window<R>,
    instance: tauri::State<'_, Instance>,
    language: String,
) -> Result<(), String> {
    if window.label() != "main" || !matches!(language.as_str(), "en" | "ko") {
        return Err("Invalid Hub instance language request".into());
    }
    if instance.is_transient() {
        window.set_title(&instance.title("AgentRunnerHub", &language)).map_err(|e| e.to_string())?;
    }
    Ok(())
}
