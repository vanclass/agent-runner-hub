use anyhow::{ensure, Context, Result};
use std::{env, fs, path::{Path, PathBuf}};

const VERSION: &str = "1.25.261109001";
#[cfg(target_arch = "x86_64")]
const BINARIES: (&[u8], &[u8]) = (
    include_bytes!("../../conpty/x64/conpty.dll"),
    include_bytes!("../../conpty/x64/OpenConsole.exe"),
);
#[cfg(target_arch = "x86")]
const BINARIES: (&[u8], &[u8]) = (
    include_bytes!("../../conpty/x86/conpty.dll"),
    include_bytes!("../../conpty/x86/OpenConsole.exe"),
);
#[cfg(target_arch = "aarch64")]
const BINARIES: (&[u8], &[u8]) = (
    include_bytes!("../../conpty/arm64/conpty.dll"),
    include_bytes!("../../conpty/arm64/OpenConsole.exe"),
);
const FILES: [(&str, &[u8]); 3] = [
    ("conpty.dll", BINARIES.0),
    ("OpenConsole.exe", BINARIES.1),
    ("LICENSE", include_bytes!("../../conpty/LICENSE")),
];

pub(super) fn prepare() -> Result<PathBuf> {
    let local = PathBuf::from(env::var_os("LOCALAPPDATA").context("LOCALAPPDATA is missing")?);
    ensure!(local.is_absolute(), "LOCALAPPDATA must be an absolute path");
    let cache = local.join("AgentRunnerHub").join("conpty").join(env::consts::ARCH);
    let directory = cache.join(VERSION);
    prepare_files(&cache, &directory)
        .with_context(|| format!("prepare bundled Microsoft ConPTY {VERSION} at {}", directory.display()))?;
    Ok(directory.join("conpty.dll"))
}

fn prepare_files(cache: &Path, directory: &Path) -> Result<()> {
    // Publish the matching pair together. Other Hub processes may be starting concurrently.
    if !directory.try_exists()? {
        fs::create_dir_all(cache)?;
        let staging = tempfile::tempdir_in(cache)?;
        for (name, bytes) in FILES {
            fs::write(staging.path().join(name), bytes)?;
        }
        if let Err(error) = fs::rename(staging.path(), directory) {
            if !directory.try_exists()? {
                return Err(error.into());
            }
        }
    }
    for (name, expected) in FILES {
        let path = directory.join(name);
        let actual = fs::read(&path).with_context(|| format!("read {}", path.display()))?;
        ensure!(actual == expected, "{} differs from the bundled provider", path.display());
    }
    Ok(())
}
