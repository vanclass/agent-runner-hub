//! Authenticated location receipts and demand-only reads of registered originals.
use std::{collections::BTreeMap, io::ErrorKind, path::{Path, PathBuf}};

use super::{hex, verify, Capability, Failure, Metadata, Reply, Request, Result, Verified};
use crate::local_preview::{read_file, BoundedReadError};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

#[derive(Clone, Copy, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileCapability {
    pub retained_work_page: bool,
}
impl FileCapability {
    pub fn read(value: &Value) -> Option<Self> {
        (value["version"].as_u64() == Some(1) && value["operations"].as_array()
            .is_some_and(|operations| operations.iter().any(|op| op == "generated_images.locate")))
            .then(|| Self { retained_work_page: value["retained_work_page"] == true })
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RetainedSelector {
    pub execution_id: String,
    pub page: BTreeMap<String, String>,
}
impl RetainedSelector {
    fn validate(&self) -> Result<()> {
        let request = super::super::work::Request::History {
            reference_context_version: None,
            api_version: 1, page: self.page.clone(), cursor: String::new(),
        };
        if self.execution_id.is_empty() || self.execution_id.len() > 256
            || self.execution_id.chars().any(char::is_control)
            || request.validate().is_err() {
            return Err(Failure::failed("Invalid retained image selector"));
        }
        Ok(())
    }
}

pub struct Located { image: Metadata, path: PathBuf }

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Original {
    pub id: String,
    pub expected: Value,
    pub retained: Option<RetainedSelector>,
}

impl Original {
    pub fn confirm(self, path: &str, send: impl FnOnce(Request) -> Result<Reply>) -> Result<Metadata> {
        if let Some(selector) = &self.retained { selector.validate()?; }
        let image_id = self.expected["imageId"].as_str().filter(|id| hex(id, 32))
            .ok_or_else(unavailable)?.to_owned();
        match send(Request::Locate { image_id, expected: self.expected, retained: self.retained })? {
            Reply::File(file) if file.path.as_os_str() == std::ffi::OsStr::new(path) => Ok(file.image),
            _ => Err(unavailable()),
        }
    }
}

#[cfg(windows)]
pub fn locate_response(request: &Request, cap: &Capability, packet: &Value, state: &str, session: &str)
    -> Result<Reply> {
    let Request::Locate { image_id, expected, retained } = request else {
        return Err(Failure::failed("Unexpected generated-image response"));
    };
    if packet["phase"] != "completed" { return Err(Failure::failed("Incomplete image lookup")); }
    if state == "rejected" && packet["code"] == "GENERATED_IMAGE_FILE_UNAVAILABLE" {
        return Ok(Reply::FileUnavailable);
    }
    if state != "accepted" {
        return Err(match packet["code"].as_str() {
            Some("GENERATED_IMAGE_FILE_MISSING") => missing(),
            Some("GENERATED_IMAGE_FILE_CHANGED") => changed(),
            _ => Failure::failed("Runner rejected image lookup"),
        });
    }
    let image = Metadata::read(packet, cap)?;
    // History can supply just the page, producing execution and image ID. Its
    // authenticated lookup supplies the registration used to verify the bytes.
    if &image.image_id != image_id || ((!expected.is_null() || retained.is_none()) && json!(image) != *expected)
        || !binding_matches(&image, &packet["binding"], retained.as_ref(), session) {
        return Err(Failure::failed("Image metadata or binding did not match the requested identity"));
    }
    let path = packet["local_path"].as_str().map(Path::new).filter(|p| p.is_absolute())
        .ok_or_else(|| Failure::failed("Runner supplied an invalid local image path"))?;
    Ok(Reply::File(Located { image, path: path.into() }))
}

fn binding_matches(image: &Metadata, binding: &Value, retained: Option<&RetainedSelector>, session: &str) -> bool {
    let present = |field: &str| binding[field].as_str().is_some_and(|value| !value.is_empty());
    if image.source == "design-run.mockup" {
        return retained.is_none() && present("execution_id") && present("artifact_id");
    }
    let owner = match retained {
        Some(selector) => binding["execution_id"] == selector.execution_id && present("session_id"),
        // A saved live original can exist without a durable execution owner.
        None => binding["session_id"] == session && binding["execution_id"].is_string(),
    };
    owner && ["thread_id", "turn_id", "item_id", "app_server_instance_id"].into_iter().all(present)
        && binding["launch_generation"].as_u64().is_some()
}

pub(super) fn acquire(send: &mut impl FnMut(Request) -> Result<Reply>, id: &str, expected: Value,
    retained: Option<RetainedSelector>, current: impl Fn() -> bool) -> Result<Option<Verified>> {
    if !hex(id, 32) { return Err(Failure::failed("Invalid generated-image identity")); }
    if let Some(selector) = &retained { selector.validate()?; }
    let (image, path) = match send(Request::Locate { image_id: id.into(), expected, retained })? {
        Reply::File(Located { image, path }) => (image, path),
        // Only this explicit Runner receipt permits live compatibility reads.
        Reply::FileUnavailable => return Ok(None),
        _ => return Err(Failure::failed("Unexpected image lookup result")),
    };
    if !current() { return Err(Failure::unavailable()); }
    let bytes = read_file(&path, image.byte_length as usize).map_err(|error| match error {
        BoundedReadError::Io(error) if error.kind() == ErrorKind::NotFound => missing(),
        BoundedReadError::Io(_) => file_error("GENERATED_IMAGE_FILE_UNAVAILABLE", "Hub could not open the registered image file"),
        BoundedReadError::NotFile | BoundedReadError::Oversize => changed(),
    })?;
    verify(&image, &bytes).map_err(|_| changed())?;
    Ok(Some(Verified { image, bytes, original_path: path.into_os_string().into_string().ok() }))
}

fn file_error(code: &'static str, detail: &'static str) -> Failure {
    Failure { state: "unavailable", code: Some(code), detail }
}
fn missing() -> Failure {
    file_error("GENERATED_IMAGE_FILE_MISSING", "The registered image file is missing")
}
fn changed() -> Failure {
    file_error("GENERATED_IMAGE_FILE_CHANGED", "The registered image file changed")
}
pub(super) fn unavailable() -> Failure {
    file_error("GENERATED_IMAGE_FILE_UNAVAILABLE", "Runner has no available registered image file")
}
