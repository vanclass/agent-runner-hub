use crate::desktop_terminal::installation::{self, Installation};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    fs::{self, File},
    io::{self, Write},
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

const SCHEMA_VERSION: u32 = 1;

#[derive(Clone, Copy, Deserialize, Serialize)]
pub struct Range {
    pub start: f64,
    pub end: f64,
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ExportMode {
    Fast,
    Exact,
}

#[derive(Serialize)]
#[serde(tag = "operation", rename_all = "snake_case")]
pub enum Operation<'a> {
    Status,
    Install { authorized: bool },
    Probe { source: &'a Path },
    Playback { source: &'a Path },
    Analyze {
        source: &'a Path,
        source_token: &'a str,
        capability: &'a str,
        #[serde(skip_serializing_if = "Option::is_none")]
        source_sha256: Option<&'a str>,
        cancel_path: &'a Path,
    },
    Edit {
        source: &'a Path,
        destination: &'a Path,
        ranges: &'a [Range],
        source_sha256: &'a str,
        mode: ExportMode,
        output_format: &'a str,
    },
}

impl Operation<'_> {
    fn name(&self) -> &'static str {
        match self {
            Self::Status => "status",
            Self::Install { .. } => "install",
            Self::Probe { .. } => "probe",
            Self::Playback { .. } => "playback",
            Self::Analyze { .. } => "analyze",
            Self::Edit { .. } => "edit",
        }
    }

    fn destination(&self) -> Option<&Path> {
        match self {
            Self::Edit { destination, .. } => Some(destination),
            _ => None,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct Failure {
    code: &'static str,
    pub(super) detail: String,
    pub(super) destination: Option<PathBuf>,
}

impl Failure {
    pub fn new(code: &'static str, detail: impl Into<String>) -> Self {
        Self { code, detail: detail.into(), destination: None }
    }

    fn delivery(operation: &Operation<'_>, detail: impl Into<String>) -> Self {
        Self { code: "MEDIA_RESPONSE_UNVERIFIED", detail: detail.into(),
            destination: operation.destination().map(Path::to_path_buf) }
    }
}

#[derive(Deserialize, Serialize)]
pub struct Reply {
    schema_version: u32,
    operation: String,
    pub ok: bool,
    pub result: Option<Value>,
    error: Option<Value>,
    response_error: Option<Value>,
    #[serde(default)]
    cleanup_errors: Vec<Value>,
}

#[derive(Clone)]
pub struct Service {
    installation: Installation,
    entry: PathBuf,
    readiness: Option<(String, Vec<(u64, std::time::SystemTime)>)>,
}

impl Service {
    #[cfg(test)]
    pub(super) fn fixture(root: &str) -> Self {
        Self {
            installation: Installation { root: root.into(), python: String::new(), interpreter: String::new() },
            entry: PathBuf::new(), readiness: None,
        }
    }

    pub fn resolve(location: &str) -> Result<Self, Failure> {
        let installation = installation::resolve(location)
            .map_err(|error| Failure::new(error.code, error.detail))?;
        let entry = Path::new(&installation.root).join("src/runner/media/hub_service.py");
        if !entry.is_file() {
            return Err(Failure::new("MEDIA_SERVICE_MISSING", entry.display().to_string()));
        }
        Ok(Self { installation, entry, readiness: None })
    }

    pub fn same_installation(&self, other: &Self) -> bool {
        self.installation.root == other.installation.root && self.installation.python == other.installation.python
    }

    // A change hint only. Probe and Edit always go through the Runner's full verification.
    fn stamps(&self, id: &str) -> Option<Vec<(u64, std::time::SystemTime)>> {
        if id.is_empty() || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_') {
            return None;
        }
        let media = Path::new(&self.installation.root).join("local/runtime/media");
        let tools = media.join("versions").join(id);
        [self.entry.clone(), self.entry.with_file_name("catalog.py"), self.entry.with_file_name("runtime.py"),
            PathBuf::from(&self.installation.python), media.join("active.json"),
            tools.join("ffmpeg.exe"), tools.join("ffprobe.exe")].iter().map(|path| {
                let metadata = fs::metadata(path).ok()?;
                Some((metadata.len(), metadata.modified().ok()?))
            }).collect()
    }

    pub fn reusable(&self, location: &str) -> bool {
        let root = Path::new(location);
        root.is_absolute() && root.canonicalize().is_ok_and(|path| installation::installation_path(&path) == self.installation.root)
            && self.readiness.as_ref().is_some_and(|(id, stamps)| self.stamps(id).as_ref() == Some(stamps))
    }

    pub fn check(&mut self, operation: Operation<'_>) -> Result<Reply, Failure> {
        self.readiness = None;
        let reply = self.run(operation)?;
        if reply.ok && reply.error.is_none() && reply.response_error.is_none() {
            if let Some(result) = reply.result.as_ref().filter(|r| r["status"] == "ready" && r["readiness_error"].is_null()) {
                if let Some(id) = result["runtime"]["runtime_id"].as_str() {
                    self.readiness = self.stamps(id).map(|stamps| (id.to_owned(), stamps));
                }
            }
        }
        Ok(reply)
    }

    pub fn run(&self, operation: Operation<'_>) -> Result<Reply, Failure> {
        let directory = tempfile::Builder::new().prefix("hub-video-").tempdir()
            .map_err(|error| Failure::new("MEDIA_REQUEST_FILES", error.to_string()))?;
        let outcome = self.exchange(&operation, directory.path());
        let path = directory.path().to_path_buf();
        match (outcome, directory.close()) {
            (Ok(mut reply), Err(error)) => {
                reply.cleanup_errors.push(serde_json::json!({
                    "code": "HUB_REQUEST_CLEANUP_FAILED",
                    "phase": "response",
                    "path": path,
                    "detail": error.to_string(),
                }));
                Ok(reply)
            }
            (Err(mut failure), Err(error)) => {
                failure.detail.push_str(&format!("; HUB_REQUEST_CLEANUP_FAILED ({}) {error}", path.display()));
                Err(failure)
            }
            (outcome, Ok(())) => outcome,
        }
    }

    fn exchange(&self, operation: &Operation<'_>, directory: &Path) -> Result<Reply, Failure> {
        #[derive(Serialize)]
        struct Request<'a> {
            schema_version: u32,
            #[serde(flatten)]
            operation: &'a Operation<'a>,
        }

        let input = directory.join("request.json");
        let response = directory.join("response.json");
        // Avoid a separate file write for every JSON fragment before starting the service.
        let bytes = serde_json::to_vec(&Request { schema_version: SCHEMA_VERSION, operation })
            .map_err(|error| Failure::new("MEDIA_REQUEST_FILES", error.to_string()))?;
        File::create_new(&input).and_then(|mut file| file.write_all(&bytes)).map_err(request_failure)?;

        let mut command = Command::new(&self.installation.python);
        command.args(["-I", "-B"]).arg(&self.entry)
            .arg("--request").arg(input).arg("--response").arg(&response)
            .current_dir(&self.installation.root).stdin(Stdio::null()).stdout(Stdio::null())
            .stderr(Stdio::piped()).creation_flags(0x08000000);
        installation::clean_environment(&mut command);
        let child = command.spawn().map_err(|error| Failure::new("MEDIA_PROCESS_START", error.to_string()))?;
        // The service owns its media subprocesses and deadlines. Let it settle publication and
        // release before consuming its result or deleting this invocation's request directory.
        let output = child.wait_with_output()
            .map_err(|error| Failure::delivery(operation, error.to_string()))?;
        let contents = fs::read(&response);
        read_reply(operation, output.status.code(), contents.as_deref().ok(), &output.stderr)
    }
}

fn request_failure(error: io::Error) -> Failure {
    Failure::new("MEDIA_REQUEST_FILES", error.to_string())
}

fn read_reply(operation: &Operation<'_>, exit: Option<i32>, response: Option<&[u8]>, stderr: &[u8]) -> Result<Reply, Failure> {
    let parse = |bytes: &[u8]| {
        serde_json::from_slice::<Reply>(bytes).ok().filter(|reply|
            reply.schema_version == SCHEMA_VERSION && reply.operation == operation.name()
                && (if reply.ok { reply.result.is_some() }
                    else { reply.error.is_some() || reply.response_error.is_some() }))
    };
    // Exit 2 carries the same envelope on stderr, sometimes after the export was published.
    // Prefer that envelope because it also describes the response-delivery failure.
    if exit == Some(2) {
        if let Some(reply) = stderr.rsplit(|byte| *byte == b'\n')
            .filter_map(parse).find(|reply| reply.response_error.is_some()) {
            return Ok(reply);
        }
    }
    if let Some(reply) = response.and_then(parse) {
        return Ok(reply);
    }
    Err(Failure::delivery(operation, format!("No valid {} response (process exit {exit:?}).", operation.name())))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn edit() -> Operation<'static> {
        Operation::Edit {
            source: Path::new("C:\\source.mp4"),
            destination: Path::new("C:\\edit.mp4"),
            ranges: &[],
            source_sha256: "",
            mode: ExportMode::Exact,
            output_format: "mp4",
        }
    }

    #[test]
    fn delivery_failure_preserves_published_destination() {
        let stderr = br#"{ "schema_version":1, "operation":"edit", "ok":false,
            "result": {"published":true,"output_path":"C:\\edit.mp4"},
            "error":{"code":"OPERATION_CLEANUP_FAILED","phase":"release"},
            "response_error":{"code":"RESPONSE_FAILED","phase":"response"} }"#;
        let line = serde_json::to_vec(&serde_json::from_slice::<Value>(stderr).unwrap()).unwrap();
        let reply = read_reply(&edit(), Some(2), None, &line).unwrap();
        assert!(!reply.ok);
        assert_eq!(reply.result.unwrap()["output_path"], "C:\\edit.mp4");
        assert_eq!(reply.error.unwrap()["phase"], "release");
        assert_eq!(reply.response_error.unwrap()["phase"], "response");
    }

    #[test]
    fn missing_or_mismatched_reply_leaves_publication_unverified() {
        let wrong = br#"{"schema_version":1,"operation":"probe","ok":true,"result":{}}"#;
        let failure = read_reply(&edit(), Some(2), Some(wrong), b"Python failed").err().unwrap();
        assert_eq!(failure.code, "MEDIA_RESPONSE_UNVERIFIED");
        assert_eq!(failure.destination.as_deref(), edit().destination());
    }
}
