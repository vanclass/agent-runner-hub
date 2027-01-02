use std::{fs, path::Path};
use serde::Deserialize;

#[derive(Deserialize)]
pub(crate) struct Directory {
    base: String,
    directory_id: [String; 3],
}

pub(crate) fn verify(origin: Option<&Directory>) -> Result<(), &'static str> {
    let Some(origin) = origin else { return Ok(()); };
    let path = super::local_path(&origin.base).map_err(|_| "referenceBase")?;
    let [device, file, birth] = identity(path).ok_or("referenceBase")?;
    let [d, f, b] = &origin.directory_id;
    if device == *d && file != "0" && file == *f && (b == "0" || birth == *b) {
        Ok(())
    } else {
        Err("referenceBase")
    }
}

#[cfg(windows)]
fn identity(path: &Path) -> Option<[String; 3]> {
    use std::os::windows::{fs::{MetadataExt, OpenOptionsExt}, io::AsRawHandle};
    use windows_sys::Win32::Storage::FileSystem::*;
    let handle = fs::OpenOptions::new().access_mode(FILE_READ_ATTRIBUTES)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS).open(path).ok()?;
    let metadata = handle.metadata().ok()?;
    if !metadata.is_dir() { return None; }

    // CPython stat uses the full volume serial and little-endian 128-bit file ID.
    let mut info = FILE_ID_INFO::default();
    if unsafe { GetFileInformationByHandleEx(handle.as_raw_handle(), FileIdInfo,
        (&mut info as *mut FILE_ID_INFO).cast(), std::mem::size_of_val(&info) as u32) } == 0 {
        return None;
    }
    let birth = (i128::from(metadata.creation_time()) - 116_444_736_000_000_000) * 100;
    Some([info.VolumeSerialNumber.to_string(), u128::from_le_bytes(info.FileId.Identifier).to_string(),
        birth.to_string()])
}

#[cfg(unix)]
fn identity(path: &Path) -> Option<[String; 3]> {
    use std::os::unix::fs::MetadataExt;
    let info = fs::metadata(path).ok()?;
    if !info.is_dir() { return None; }
    let birth = info.created().ok().and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |elapsed| elapsed.as_nanos());
    Some([info.dev().to_string(), info.ino().to_string(), birth.to_string()])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn python_stat_and_replacement() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("작업");
        fs::create_dir(&dir).unwrap();
        let output = std::process::Command::new(if cfg!(windows) { "python" } else { "python3" })
            .args(["-B", "-c", "import os,sys; s=os.stat(sys.argv[1]); print(s.st_dev,s.st_ino,getattr(s,'st_birthtime_ns',0))"])
            .arg(&dir).output().unwrap();
        assert!(output.status.success());
        let mut origin = Directory { base: dir.to_str().unwrap().into(),
            directory_id: String::from_utf8(output.stdout).unwrap().split_whitespace()
                .map(str::to_owned).collect::<Vec<_>>().try_into().unwrap() };
        verify(Some(&origin)).unwrap();
        let report = dir.join("result.md");
        fs::write(&report, "v1").unwrap();
        fs::write(&report, "changed").unwrap();
        verify(Some(&origin)).unwrap();
        origin.directory_id[2] = "1".into();
        assert!(verify(Some(&origin)).is_err());
        origin.directory_id[2] = "0".into();
        verify(Some(&origin)).unwrap();
        fs::rename(&dir, root.path().join("old")).unwrap();
        assert!(verify(Some(&origin)).is_err());
        fs::create_dir(&dir).unwrap();
        assert!(verify(Some(&origin)).is_err());
    }
}
