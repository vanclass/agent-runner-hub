use super::asset::EXTENSIONS;
use serde::{Deserialize, Serialize};
use std::{io, ptr};
use tauri::{Runtime, WebviewWindow};
use windows_sys::Win32::UI::Shell::{ShellExecuteW, SHChangeNotify, SHCNE_ASSOCCHANGED, SHCNF_IDLIST};
use winreg::{enums::*, transaction::Transaction, RegKey, HKCU, HKLM};

const APP: &str = "AgentRunnerHub Video Editor";
const REGISTERED: &str = r"Software\RegisteredApplications";
const PRODUCT: &str = r"Software\AgentRunnerHub.VideoEditor";
const CAPS: &str = r"Software\AgentRunnerHub.VideoEditor\Capabilities";
const OWNER: &str = "AgentRunnerHub.VideoEditor.Executable";
const DESCRIPTION: &str = "Open and edit local videos in an independent Video Editor window.";

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Action { Register, Unregister, Settings }

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Outcome { Registered, Removed, Partial, Failed, Conflict, Requested, Unavailable }

#[tauri::command]
pub(crate) async fn video_associations<R: Runtime>(
    window: WebviewWindow<R>, action: Action,
) -> Result<Outcome, String> {
    if window.label() != "main" {
        return Err("Expected Hub settings".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let target = match action {
            Action::Settings => return settings(),
            Action::Unregister => None,
            Action::Register => match std::env::current_exe().ok().and_then(|p| p.into_os_string().into_string().ok()) {
                Some(path) => Some(path),
                None => return Outcome::Failed,
            },
        };
        let result = update(HKCU, target.as_deref());
        if matches!(result, Outcome::Registered | Outcome::Removed | Outcome::Partial) {
            unsafe { SHChangeNotify(SHCNE_ASSOCCHANGED as i32, SHCNF_IDLIST, ptr::null(), ptr::null()) };
        }
        result
    }).await.map_err(|e| e.to_string())
}

fn settings() -> Outcome {
    let linked = HKCU.open_subkey(REGISTERED).and_then(|k| k.get_value::<String, _>(APP))
        .is_ok_and(|v| v == CAPS) && HKCU.open_subkey(PRODUCT)
        .and_then(|k| k.get_value::<String, _>(OWNER)).is_ok();
    let specific = HKLM.open_subkey(r"Software\Microsoft\Windows NT\CurrentVersion").is_ok_and(|key| {
        let build = key.get_value::<String, _>("CurrentBuildNumber").unwrap_or_default().parse().unwrap_or(0u32);
        let revision = key.get_value::<u32, _>("UBR").unwrap_or_default();
        build >= 22631 || (build == 22621 && revision >= 1555) || (build == 22000 && revision >= 1817)
    });
    let general = "ms-settings:defaultapps";
    let open = |uri: &str| {
        let wide: Vec<_> = uri.encode_utf16().chain([0]).collect();
        unsafe { ShellExecuteW(ptr::null_mut(), ptr::null(), wide.as_ptr(), ptr::null(), ptr::null(), 1) as isize > 32 }
    };
    if (linked && specific && open(&format!("{general}?registeredAppUser={}", APP.replace(' ', "%20"))))
        || open(general) { Outcome::Requested } else { Outcome::Unavailable }
}

fn optional<T>(value: io::Result<T>) -> io::Result<Option<T>> {
    match value {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        other => other.map(Some),
    }
}

fn conflict() -> io::Error {
    io::Error::new(io::ErrorKind::AlreadyExists, "Conflicting registration")
}

// Each format and its shared OpenWith value commit together. The path marker
// proves which previous command and icons we may replace after relocation.
struct Group<'a> {
    user: &'a RegKey,
    tx: Transaction,
    target: Option<&'a str>,
    previous: Option<String>,
}

impl<'a> Group<'a> {
    fn begin(user: &'a RegKey, path: &str, target: Option<&'a str>) -> io::Result<Self> {
        let tx = Transaction::new()?;
        let previous = if let Some(key) = optional(user.open_subkey_transacted(path, &tx))? {
            let owner = optional(key.get_value::<String, _>(OWNER))?;
            let info = key.query_info()?;
            if target.is_some() && owner.is_none() && (info.values != 0 || info.sub_keys != 0) {
                return Err(conflict());
            }
            owner
        } else { None };
        Ok(Self { user, tx, target, previous })
    }

    fn value(&self, path: &str, name: &str, render: impl Fn(&str) -> String) -> io::Result<()> {
        let key = optional(self.user.open_subkey_transacted(path, &self.tx))?;
        let current = match key {
            Some(k) => optional(k.get_raw_value(name))?,
            None => None,
        };
        if let Some(value) = &current {
            let old = self.previous.as_deref().ok_or_else(conflict)?;
            let expected = render(old);
            if value.vtype != REG_SZ || value.bytes.as_ref() != winreg::types::ToRegValue::to_reg_value(&expected).bytes.as_ref() {
                return Err(conflict());
            }
        }
        if let Some(target) = self.target {
            let (k, _) = self.user.create_subkey_transacted(path, &self.tx)?;
            k.set_value(name, &render(target))?;
        } else if current.is_some() {
            self.user.open_subkey_transacted_with_flags(path, &self.tx, KEY_SET_VALUE)?.delete_value(name)?;
        }
        Ok(())
    }

    fn fixed(&self, path: &str, name: &str, value: &str) -> io::Result<()> {
        self.value(path, name, |_| value.to_owned())
    }

    fn identity(&self, path: &str) -> io::Result<()> {
        self.fixed(path, "ApplicationName", APP)?;
        self.fixed(path, "ApplicationDescription", DESCRIPTION)?;
        self.value(path, "ApplicationIcon", icon)
    }

    fn finish(self, root: &str, children: &[&str]) -> io::Result<()> {
        self.value(root, OWNER, str::to_owned)?;
        if self.target.is_none() && self.previous.is_some() {
            for path in children.iter().map(|child| format!(r"{root}\{child}")).chain([root.to_owned()]) {
                if let Some(key) = optional(self.user.open_subkey_transacted(&path, &self.tx))? {
                    let info = key.query_info()?;
                    if info.values == 0 && info.sub_keys == 0 {
                        self.user.delete_subkey_transacted(&path, &self.tx)?;
                    }
                }
            }
        }
        self.tx.commit()
    }
}

fn icon(exe: &str) -> String { format!("\"{exe}\",0") }

fn command(exe: &str) -> String {
    format!("\"{exe}\" --video-editor \"%1\"")
}

fn prog_id(ext: &str) -> String { format!("AgentRunnerHub.VideoEditor.{ext}") }

fn format_registration(user: &RegKey, ext: &str, target: Option<&str>) -> io::Result<()> {
    let id = prog_id(ext);
    let path = format!(r"Software\Classes\{id}");
    let group = Group::begin(user, &path, target)?;
    group.fixed(&path, "", &format!("{APP} ({})", ext.to_ascii_uppercase()))?;
    group.identity(&format!(r"{path}\Application"))?;
    group.value(&format!(r"{path}\DefaultIcon"), "", icon)?;
    group.fixed(&format!(r"{path}\shell"), "", "open")?;
    group.fixed(&format!(r"{path}\shell\open"), "MultiSelectModel", "Document")?;
    group.value(&format!(r"{path}\shell\open\command"), "", command)?;
    group.fixed(&format!(r"Software\Classes\.{ext}\OpenWithProgids"), &id, "")?;
    group.finish(&path, &[r"shell\open\command", r"shell\open", "shell", "DefaultIcon", "Application"])
}

fn capabilities(user: &RegKey, target: Option<&str>) -> io::Result<()> {
    let group = Group::begin(user, PRODUCT, target)?;
    group.identity(CAPS)?;
    for ext in EXTENSIONS {
        group.fixed(&format!(r"{CAPS}\FileAssociations"), &format!(".{ext}"), &prog_id(ext))?;
    }
    group.fixed(REGISTERED, APP, CAPS)?;
    group.finish(PRODUCT, &[r"Capabilities\FileAssociations", "Capabilities"])
}

fn update(user: &RegKey, target: Option<&str>) -> Outcome {
    let mut completed = 0;
    let mut failed = Outcome::Failed;
    for ext in EXTENSIONS {
        match format_registration(user, ext, target) {
            Ok(()) => completed += 1,
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => failed = Outcome::Conflict,
            Err(_) => {}
        }
    }
    if completed == EXTENSIONS.len() || target.is_none() {
        match capabilities(user, target) {
            Ok(()) => completed += 1,
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => failed = Outcome::Conflict,
            Err(_) => {}
        }
    }
    if completed == 0 { failed }
    else if completed <= EXTENSIONS.len() { Outcome::Partial }
    else if target.is_some() { Outcome::Registered }
    else { Outcome::Removed }
}

#[cfg(test)]
mod tests;
