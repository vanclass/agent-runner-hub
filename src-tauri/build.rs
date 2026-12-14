use std::{
    env, fs, io,
    path::{Path, PathBuf},
};

fn main() {
    embed_notification_sounds().expect("Failed to embed notification sounds");
    // Only the Windows resource compiler needs the display name. The parent
    // Tauri CLI must keep AgentRunnerHub for the existing NSIS installation.
    #[cfg(windows)]
    if env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        let mut config = match env::var_os("TAURI_CONFIG") {
            Some(value) => serde_json::from_str::<serde_json::Value>(
                value.to_str().expect("TAURI_CONFIG must be Unicode"),
            )
            .expect("Invalid TAURI_CONFIG"),
            None => serde_json::json!({}),
        };
        config["productName"] = "Agent Runner Hub".into();
        env::set_var("TAURI_CONFIG", config.to_string());
    }
    let attributes = tauri_build::Attributes::new();
    tauri_build::try_build(attributes).expect("Tauri build failed");
}

fn embed_notification_sounds() -> io::Result<()> {
    let source = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap()).join("src");
    let directory = source.join("notification_sounds");
    let entries = match fs::read_dir(&directory) {
        Ok(entries) => {
            println!("cargo:rerun-if-changed={}", directory.display());
            Some(entries)
        }
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            println!("cargo:rerun-if-changed={}", source.display());
            None
        }
        Err(error) => return Err(error),
    };
    let mut names = Vec::new();
    for entry in entries.into_iter().flatten() {
        let entry = entry?;
        if entry.file_type()?.is_file() {
            if let Ok(name) = entry.file_name().into_string() {
                let extension = Path::new(&name).extension().and_then(|ext| ext.to_str());
                if extension.is_some_and(|ext| {
                    ext.eq_ignore_ascii_case("wav") || ext.eq_ignore_ascii_case("mp3")
                }) {
                    names.push(name);
                }
            }
        }
    }
    names.sort_unstable();
    write_sound_inventory(&directory, names)
}

fn write_sound_inventory(directory: &Path, names: Vec<String>) -> io::Result<()> {
    let mut inventory = String::from("&[\n");
    for name in names {
        let path = directory.join(&name);
        inventory.push_str(&format!(
            "    ({name:?}, include_bytes!({:?})),\n",
            path.to_str().unwrap()
        ));
    }
    inventory.push_str("]\n");
    let output = PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("notification_sounds.rs");
    fs::write(output, inventory)
}
