//! Binary delivery and source revalidation for ordinary Agent Markdown images.
use std::{
    fs::{File, Metadata},
    hash::{DefaultHasher, Hash, Hasher},
    path::Path,
};

use super::{classify, image, preview_read_error, read_open_file, Category};

// Independent of the attachment limit. Match the generated-image encoded ceiling.
const MAX_AGENT_IMAGE_BYTES: usize = 16 * 1024 * 1024;
const REVISION_BYTES: usize = size_of::<u64>();

pub(crate) fn read(path: &str, known_revision: Option<&str>) -> Result<Vec<u8>, &'static str> {
    let format = classify(path).filter(|format| format.category == Category::Image).ok_or("unsupported")?;
    let mime = format.mime.as_deref().ok_or("unsupported")?;
    crate::local_reference::preview(path)?;

    let file = File::open(Path::new(path)).map_err(|_| "unreadable")?;
    let before = file.metadata().map_err(|_| "unreadable")?;
    if !before.is_file() { return Err("unsupported"); }
    if before.len() > MAX_AGENT_IMAGE_BYTES as u64 { return Err("oversize"); }
    let revision = revision(&file, &before);
    let known = known_revision.and_then(|value| u64::from_str_radix(value, 16).ok());
    if revision.is_some() && revision == known { return Ok(Vec::new()); }

    let bytes = read_open_file(&file, &before, MAX_AGENT_IMAGE_BYTES, REVISION_BYTES)
        .map_err(preview_read_error)?;
    let after = file.metadata().map_err(|_| "unreadable")?;
    if bytes.len() as u64 != before.len() || before.len() != after.len() ||
        revision != self::revision(&file, &after) {
        return Err("changed");
    }
    let mut bytes = image::decode(bytes, mime, MAX_AGENT_IMAGE_BYTES)?;
    // The renderer takes a view of the image portion of this one allocation.
    // Rasterized images need the original length before the revision trailer.
    if format.preview_mime.is_some() {
        bytes.extend_from_slice(&(before.len() as u32).to_le_bytes());
    }
    // Zero is reserved for filesystems without a usable revision observation.
    bytes.extend_from_slice(&revision.unwrap_or_default().to_le_bytes());
    Ok(bytes)
}

pub(crate) fn revision(file: &File, metadata: &Metadata) -> Option<u64> {
    let mut stamp = DefaultHasher::new();
    metadata.len().hash(&mut stamp);
    metadata.modified().ok()?.hash(&mut stamp);
    hash_identity(file, metadata, &mut stamp)?;
    let revision = stamp.finish();
    (revision != 0).then_some(revision)
}

#[cfg(unix)]
fn hash_identity(_: &File, metadata: &Metadata, stamp: &mut DefaultHasher) -> Option<()> {
    use std::os::unix::fs::MetadataExt;
    (metadata.dev(), metadata.ino(), metadata.ctime(), metadata.ctime_nsec()).hash(stamp);
    Some(())
}

#[cfg(windows)]
fn hash_identity(file: &File, _: &Metadata, stamp: &mut DefaultHasher) -> Option<()> {
    use std::{mem::MaybeUninit, os::windows::io::AsRawHandle};
    use windows_sys::Win32::Storage::FileSystem::{GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION};

    let mut info = MaybeUninit::<BY_HANDLE_FILE_INFORMATION>::uninit();
    if unsafe { GetFileInformationByHandle(file.as_raw_handle(), info.as_mut_ptr()) } == 0 { return None; }
    let info = unsafe { info.assume_init() };
    (info.dwVolumeSerialNumber, info.nFileIndexHigh, info.nFileIndexLow).hash(stamp);
    Some(())
}
