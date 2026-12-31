use super::{Instance, Ownership};
use crate::desktop_terminal::installation::installation_path;
use std::{fs, io::{self, Write}, path::Path};
use tauri::{Manager, Runtime, Window};

const FILE_NAME: &str = "runner-installation-root";

pub(crate) fn read_location(root: &Path) -> io::Result<Option<String>> {
    match fs::read_to_string(root.join(FILE_NAME)) {
        Ok(location) if !location.trim().is_empty() => Ok(Some(location)),
        Ok(_) => Err(io::Error::new(io::ErrorKind::InvalidData, "The saved Runner location is empty")),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error),
    }
}

fn save_location(root: &Path, ownership: &Ownership, location: &str, migrate: bool) -> io::Result<()> {
    if matches!(ownership, Ownership::Transient) {
        return Err(io::Error::new(io::ErrorKind::PermissionDenied,
            "Only the persistent Hub instance may save the Runner location"));
    }
    let selected = Path::new(location);
    if !selected.is_absolute() {
        return Err(io::Error::new(io::ErrorKind::InvalidInput, "The Runner location must be absolute"));
    }
    let normalized = selected.canonicalize()?;
    let mut staging = tempfile::NamedTempFile::new_in(root)?;
    staging.write_all(installation_path(&normalized).as_bytes())?;
    staging.as_file().sync_all()?;
    let destination = root.join(FILE_NAME);
    if migrate {
        staging.persist_noclobber(destination)?;
    } else {
        staging.persist(destination)?;
    }
    Ok(())
}

#[tauri::command]
pub async fn runner_location_read<R: Runtime>(window: Window<R>) -> Result<Option<String>, String> {
    if window.label() != "main" {
        return Err("Runner configuration is available only to the main window".into());
    }
    let root = window.path().app_local_data_dir().map_err(|error| error.to_string())?;
    tauri::async_runtime::spawn_blocking(move || read_location(&root)).await
        .map_err(|error| error.to_string())?.map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn runner_location_save<R: Runtime>(
    window: Window<R>, location: String, migrate: bool,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Runner configuration is available only to the main window".into());
    }
    let root = window.path().app_local_data_dir().map_err(|error| error.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let instance = window.state::<Instance>();
        save_location(&root, &instance.ownership, &location, migrate)
    }).await.map_err(|error| error.to_string())?.map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn installation_location_respects_the_instance_lease_and_migration_precedence() {
        let app_data = tempfile::tempdir().unwrap();
        let first = tempfile::tempdir().unwrap();
        let second = tempfile::tempdir().unwrap();
        let root = app_data.path();
        let persistent = Ownership::acquire(root).unwrap();
        let transient = Ownership::acquire(root).unwrap();
        let first_path = first.path().join(".");
        let second_path = second.path().to_str().unwrap();
        let first_normalized = installation_path(&first.path().canonicalize().unwrap());
        let second_normalized = installation_path(&second.path().canonicalize().unwrap());

        assert_eq!(read_location(root).unwrap(), None);
        save_location(root, &persistent, first_path.to_str().unwrap(), true).unwrap();
        assert_eq!(fs::read(root.join(FILE_NAME)).unwrap(), first_normalized.as_bytes());
        assert_eq!(save_location(root, &transient, second_path, false).unwrap_err().kind(),
            io::ErrorKind::PermissionDenied);
        assert_eq!(save_location(root, &persistent, second_path, true).unwrap_err().kind(),
            io::ErrorKind::AlreadyExists);
        assert_eq!(read_location(root).unwrap().as_deref(), Some(first_normalized.as_str()));
        save_location(root, &persistent, second_path, false).unwrap();
        assert_eq!(read_location(root).unwrap().as_deref(), Some(second_normalized.as_str()));
    }
}
