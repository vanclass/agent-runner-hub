use super::{Protocol, Snapshot, Update, run, work};
use super::references::{ReferenceAdmission, ReferenceRequest};
use super::generated_images::{self, Images};
use portable_pty::CommandBuilder;
use std::{io, os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
    sync::{Arc, Mutex, atomic::{AtomicBool, Ordering}, mpsc}, thread, time::{Duration, Instant}};
use windows_sys::Win32::{Foundation::*, Security::{SECURITY_ATTRIBUTES, Cryptography::*},
    Storage::FileSystem::{ReadFile, WriteFile}, System::Pipes::*};

fn error() -> String { format!("Runner control I/O failed ({})", io::Error::last_os_error().raw_os_error().unwrap_or(0)) }
enum Request { Observe, Command(String, Option<String>), Reference(ReferenceRequest), Image(generated_images::Request, super::ImageCompletion),
    Feature(super::features::Request),
    Presentation(super::presentation::Request, u64, super::presentation::Completion),
    Geometry(super::geometry::Request, u64, super::presentation::Completion) }
type Admission = mpsc::Sender<Result<u64, String>>;
type QueuedRequest = (Request, u64, Admission);
type Published = (Snapshot, Option<Instant>);
struct SubmitError { detail: String, unknown: bool }
impl From<&str> for SubmitError {
    fn from(detail: &str) -> Self { Self { detail: detail.into(), unknown: false } }
}
pub(crate) fn random_hex<const N: usize>() -> Result<String, String> {
    let mut bytes = [0u8; N];
    if unsafe { BCryptGenRandom(std::ptr::null_mut(), bytes.as_mut_ptr(), bytes.len() as u32,
        BCRYPT_USE_SYSTEM_PREFERRED_RNG) } != 0 { return Err("Secure Runner identity generation failed".into()); }
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}
fn pipe(parent_reads: bool) -> Result<(OwnedHandle, OwnedHandle), String> {
    let mut read = std::ptr::null_mut();
    let mut write = std::ptr::null_mut();
    let security = SECURITY_ATTRIBUTES { nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
        lpSecurityDescriptor: std::ptr::null_mut(), bInheritHandle: 1 };
    if unsafe { CreatePipe(&mut read, &mut write, &security, 65536) } == 0 { return Err(error()); }
    let read = unsafe { OwnedHandle::from_raw_handle(read) };
    let write = unsafe { OwnedHandle::from_raw_handle(write) };
    let (parent, child) = if parent_reads { (read, write) } else { (write, read) };
    if unsafe { SetHandleInformation(parent.as_raw_handle(), HANDLE_FLAG_INHERIT, 0) } == 0 { return Err(error()); }
    if !parent_reads {
        let mode = PIPE_NOWAIT;
        if unsafe { SetNamedPipeHandleState(parent.as_raw_handle(), &mode, std::ptr::null(), std::ptr::null()) } == 0 {
            return Err(error());
        }
    }
    Ok((parent, child))
}

pub struct Launch {
    read: OwnedHandle, write: OwnedHandle, children: Vec<OwnedHandle>, session: String, key: String,
    runner_root: Option<String>,
}
impl Launch {
    pub fn new(command: &mut CommandBuilder) -> Result<Self, String> {
        let (write, input) = pipe(false)?;
        let (read, output) = pipe(true)?;
        let session = random_hex::<16>()?;
        let key = random_hex::<32>()?;
        command.args(["--session-id", &session, "--local-control-input", &format!("{}", input.as_raw_handle() as usize),
            "--local-control-output", &format!("{}", output.as_raw_handle() as usize)]);
        command.env("AGENT_RUNNER_LOCAL_CONTROL_KEY", &key);
        unsafe { command.set_windows_inherited_handles(vec![input.as_raw_handle() as usize, output.as_raw_handle() as usize]); }
        let runner_root = command.get_cwd().map(|path| path.to_string_lossy().into_owned());
        Ok(Self { read, write, children: vec![input, output], session, key, runner_root })
    }
    pub fn bind_with_updates(mut self, pid: u32, clipboard: bool,
        notify: impl Fn(Update) -> bool + Send + 'static) -> Arc<Client> {
        // Release redundant child endpoints immediately after CreateProcessW, before any hello wait.
        self.children.clear();
        let state = Arc::new(Mutex::new((Snapshot::default(), None)));
        let stopped = Arc::new(AtomicBool::new(false));
        let (send, receive) = mpsc::sync_channel::<QueuedRequest>(32);
        let worker_state = state.clone();
        let worker_stop = stopped.clone();
        let images = Arc::<Images>::default();
        let worker_images = images.clone();
        let worker = thread::spawn(move || {
            let mut protocol = Protocol::new(pid, self.session);
            protocol.images = worker_images;
            protocol.snapshot.features.runner_root = self.runner_root;
            let send_snapshot = |protocol: &mut Protocol| {
                protocol.snapshot.delivery_serial += 1;
                let mut snapshot = publish(&worker_state, protocol);
                snapshot.clipboard_staging = clipboard && snapshot.state == "ready"
                    && snapshot.references.capability.is_some();
                notify(Update::Snapshot { snapshot })
            };
            let snapshot = |protocol: &mut Protocol| {
                if send_snapshot(protocol) {
                    protocol.delivery_lost();
                    send_snapshot(protocol);
                }
            };
            let result = serve(&self.read, &self.write, &mut protocol, &self.key, receive, &worker_stop, &snapshot, &notify);
            protocol.disconnect(result.err().as_deref().unwrap_or("Runner control closed"));
            snapshot(&mut protocol);
            // The key is retained only by this native worker for authenticated requests.
            unsafe { self.key.as_bytes_mut().fill(0); }
        });
        Arc::new(Client { state, stopped, send, images, worker: Mutex::new(Some(worker)) })
    }
}

pub struct Client {
    state: Arc<Mutex<Published>>, stopped: Arc<AtomicBool>, send: mpsc::SyncSender<QueuedRequest>,
    worker: Mutex<Option<thread::JoinHandle<()>>>,
    images: Arc<Images>,
}
impl Client {
    pub fn observe(&self) -> Result<(), String> {
        self.submit(Request::Observe).map(|_| ()).map_err(|error| error.detail)
    }
    pub fn snapshot(&self) -> Snapshot {
        let (mut snapshot, observed_at) = self.state.lock().unwrap().clone();
        snapshot.observation_age_ms = observed_at.map(|time| time.elapsed().as_millis() as u64);
        snapshot
    }
    fn ready(&self) -> bool { self.state.lock().unwrap().0.state == "ready" }
    pub fn presentation(&self, request: super::presentation::Request, generation: u64) -> Result<serde_json::Value, String> {
        self.direct("Presentation", "coverage", super::COMPLETION_TIMEOUT + super::DELIVERY_GRACE,
            |send| Request::Presentation(request, generation, send))
    }
    pub fn geometry(&self, request: super::geometry::Request, generation: u64) -> Result<serde_json::Value, String> {
        self.direct("Terminal geometry", "outcome", super::geometry::LEASE,
            |send| Request::Geometry(request, generation, send))
    }
    fn direct(&self, operation: &str, evidence: &str, wait: Duration,
        request: impl FnOnce(super::presentation::Completion) -> Request)
        -> Result<serde_json::Value, String> {
        if self.stopped.load(Ordering::Acquire) || !self.ready() {
            return Err(format!("{operation} control is unavailable"));
        }
        let deadline = Instant::now() + wait;
        let (send, receive) = mpsc::channel();
        let (admitted, admission) = mpsc::channel();
        let generation = self.state.lock().unwrap().0.presentation_generation;
        self.send.try_send((request(send), generation, admitted))
            .map_err(|_| format!("{operation} request queue unavailable"))?;
        admission.recv_timeout(deadline.saturating_duration_since(Instant::now()))
            .map_err(|_| format!("{operation} admission unavailable; {evidence} is unverified"))??;
        receive.recv_timeout(deadline.saturating_duration_since(Instant::now()))
            .map_err(|_| format!("{operation} response unavailable; {evidence} is unverified"))?
    }
    fn image_alive(&self) -> bool { !self.stopped.load(Ordering::Acquire) && self.ready() }
    fn image_reply(&self, request: generated_images::Request) -> Result<generated_images::Reply, generated_images::Failure> {
        let (send, receive) = mpsc::channel();
        self.submit(Request::Image(request, send)).map_err(|_| generated_images::Failure::unavailable())?;
        receive.recv_timeout(super::COMPLETION_TIMEOUT + super::DELIVERY_GRACE)
            .unwrap_or_else(|_| Err(generated_images::Failure::unavailable()))
    }
    pub fn images_inventory(&self, page: Option<generated_images::Page>)
        -> Result<generated_images::Collection, generated_images::Failure> {
        let snapshot = self.snapshot();
        self.images.inventory(page, |request| self.image_reply(request), || {
            let state = self.state.lock().unwrap();
            !self.stopped.load(Ordering::Acquire) && state.0.state == "ready"
                && state.0.presentation_generation == snapshot.presentation_generation
                && state.0.subscription == snapshot.subscription && !state.0.delivery_incomplete
        })
    }
    pub fn confirm_original(&self, original: generated_images::Original, path: &str)
        -> Result<generated_images::Metadata, generated_images::Failure> {
        let generation = self.state.lock().unwrap().0.presentation_generation;
        let image = original.confirm(path, |request| self.image_reply(request))?;
        if !self.image_alive() || self.state.lock().unwrap().0.presentation_generation != generation {
            return Err(generated_images::Failure::unavailable());
        }
        Ok(image)
    }
    pub fn images_list(&self) -> Result<generated_images::Inventory, generated_images::Failure> {
        self.images.list(|request| self.image_reply(request), || self.image_alive())
    }
    #[cfg(test)]
    pub fn image_read(&self, id: &str) -> Result<generated_images::Verified, generated_images::Failure> {
        self.acquire_image(id, None)
    }
    pub fn acquire_image(&self, id: &str, retained: Option<(generated_images::RetainedSelector, serde_json::Value)>)
        -> Result<generated_images::Verified, generated_images::Failure> {
        let (generation, files) = {
            let state = self.state.lock().unwrap();
            (state.0.presentation_generation, state.0.generated_image_files)
        };
        self.images.acquire(id, files, retained, |request| self.image_reply(request), || {
            self.image_alive() && self.state.lock().unwrap().0.presentation_generation == generation
        })
    }
    pub fn command(&self, command: String, ticket: Option<String>, connection_generation: Option<u64>) -> Result<super::features::Admission, String> {
        let snapshot = self.snapshot();
        let generation = snapshot.features.generation;
        if connection_generation.is_some_and(|expected| expected != snapshot.presentation_generation) {
            return Ok(super::features::Admission::NotSent { detail: "Runner control destination changed before delivery".into() });
        }
        Ok(match self.submit_at(Request::Command(command, ticket.filter(|s| s.len() == 36)), snapshot.presentation_generation) {
            Ok(id) => super::features::Admission::Submitted { id, generation },
            Err(error) if error.unknown => super::features::Admission::OutcomeUnknown { detail: error.detail },
            Err(error) => super::features::Admission::NotSent { detail: error.detail },
        })
    }
    pub fn reference(&self, request: ReferenceRequest) -> ReferenceAdmission {
        if let Err(detail) = request.validate() { return ReferenceAdmission::Failure { detail: detail.into() }; }
        if self.state.lock().unwrap().0.references.capability.is_none() {
            return ReferenceAdmission::Failure { detail: "This Runner offers only the manual /files flow".into() };
        }
        match self.submit(Request::Reference(request)) {
            Ok(id) => ReferenceAdmission::Admitted { id },
            Err(error) if error.unknown => ReferenceAdmission::Unknown { detail: error.detail },
            Err(error) => ReferenceAdmission::Failure { detail: error.detail },
        }
    }
    pub fn feature(&self, request: super::features::Request) -> super::features::Admission {
        use super::features::Admission;
        if let Err(detail) = request.validate() { return Admission::NotSent { detail: detail.into() }; }
        let snapshot = self.snapshot();
        if !snapshot.features.supports(&request) {
            return Admission::NotSent { detail: "Unsupported native feature".into() };
        }
        match self.submit(Request::Feature(request)) {
            Ok(id) => Admission::Submitted { id, generation: snapshot.features.generation },
            Err(error) if error.unknown => Admission::OutcomeUnknown { detail: error.detail },
            Err(error) => Admission::NotSent { detail: error.detail },
        }
    }
    fn submit(&self, request: Request) -> Result<u64, SubmitError> {
        let generation = self.state.lock().unwrap().0.presentation_generation;
        self.submit_at(request, generation)
    }
    fn submit_at(&self, request: Request, generation: u64) -> Result<u64, SubmitError> {
        if self.stopped.load(Ordering::Acquire) || !self.ready() {
            return Err("Runner control is disconnected or still connecting".into());
        }
        let (admitted, admission) = mpsc::channel();
        let image = matches!(request, Request::Image(..));
        self.send.try_send((request, generation, admitted)).map_err(|_| "Runner control request queue is unavailable")?;
        // The next chunk depends on the preceding reply. Wake the existing
        // worker on submission without shortening the idle polling interval.
        if image {
            if let Some(worker) = self.worker.lock().unwrap().as_ref() { worker.thread().unpark(); }
        }
        admission.recv().map_err(|_| SubmitError { unknown: true,
            detail: "Control admission outcome unknown; do not repeat registration".into() })?
            .map_err(|detail| SubmitError { detail, unknown: false })
    }
    pub fn close(&self) {
        self.stopped.store(true, Ordering::Release);
        self.images.clear();
        if let Some(worker) = self.worker.lock().unwrap().take() { let _ = worker.join(); }
    }
}
impl Drop for Client { fn drop(&mut self) { self.close(); } }

fn publish(state: &Mutex<Published>, protocol: &Protocol) -> Snapshot {
    let published = (protocol.snapshot.clone(), protocol.observed_at);
    let snapshot = published.0.clone();
    *state.lock().unwrap() = published;
    snapshot
}

fn serve(read: &OwnedHandle, write: &OwnedHandle, protocol: &mut Protocol, key: &str,
    receive: mpsc::Receiver<QueuedRequest>, stopped: &AtomicBool,
    snapshot: &impl Fn(&mut Protocol), notify: &impl Fn(Update) -> bool) -> Result<(), String> {
    let mut incoming = Vec::<u8>::new();
    let mut outgoing = Vec::<u8>::new();
    let mut deferred = std::collections::VecDeque::new();
    while !stopped.load(Ordering::Acquire) {
        let mut available = 0;
        if unsafe { PeekNamedPipe(read.as_raw_handle(), std::ptr::null_mut(), 0,
            std::ptr::null_mut(), &mut available, std::ptr::null_mut()) } == 0 {
            return Err("Runner control pipe disconnected".into());
        }
        if available > 0 {
            // A full image reply spans about 44 KiB. Drain the available frame
            // in one pass instead of sleeping between fragments already in the pipe.
            let start = incoming.len();
            let length = available.min(super::FRAME_BYTES as u32);
            incoming.resize(start + length as usize, 0);
            let mut count = 0;
            if unsafe { ReadFile(read.as_raw_handle(), incoming[start..].as_mut_ptr(), length,
                &mut count, std::ptr::null_mut()) } == 0 || count == 0 { return Err("Runner control read failed".into()); }
            incoming.truncate(start + count as usize);
            while let Some(end) = incoming.iter().position(|b| *b == b'\n') {
                if end >= super::FRAME_BYTES { return Err("Runner control frame exceeded v1 limit".into()); }
                let packet: serde_json::Value = serde_json::from_slice(&incoming[..end]).map_err(|error|
                    format!("Malformed Runner control response: expected JSON at line {}, column {} ({:?})",
                        error.line(), error.column(), error.classify()))?;
                incoming.drain(..=end);
                if protocol.connection.is_none() {
                    protocol.hello(&packet)?;
                    outgoing.extend(protocol.request(None, key)?);
                } else if packet["event"] == "hello" {
                    protocol.successor_hello(&packet)?;
                    snapshot(protocol);
                } else if packet["event"] == "presentation.activity_changed" {
                    if let Some(update) = protocol.activity_changed(&packet) { notify(update); }
                } else if packet["event"] == "notification" {
                    let serial = protocol.snapshot.observation_serial;
                    let current = protocol.snapshot.observation_current;
                    let subscription = protocol.snapshot.subscription;
                    let event = protocol.notification(packet)?;
                    if protocol.snapshot.observation_serial != serial || protocol.snapshot.subscription != subscription
                        || current != protocol.snapshot.observation_current {
                        snapshot(protocol);
                    }
                    if let Some(notification) = event {
                        if notify(Update::Notification { notification }) {
                            protocol.delivery_lost();
                            snapshot(protocol);
                        }
                    }
                } else {
                    let quiet = packet["request_id"].as_u64().and_then(|id| protocol.pending.get(&id))
                        .is_some_and(|p| matches!(p.kind, super::RequestKind::Image | super::RequestKind::Presentation | super::RequestKind::Geometry));
                    protocol.response(packet)?;
                    if !quiet { snapshot(protocol); }
                }
            }
            if incoming.len() > super::FRAME_BYTES { return Err("Runner control frame exceeded v1 limit".into()); }
        }
        if protocol.snapshot.state == "ready" && (!protocol.recovering_direct() || protocol.adopting_direct()) {
            deferred.extend(receive.try_iter());
            while !deferred.is_empty() {
                let index = if protocol.recovering_direct() {
                    if !protocol.adopting_direct() { break; }
                    let Some(index) = deferred.iter().position(|(request, _, _)|
                        matches!(request, Request::Feature(super::features::Request::Interaction(_)))) else { break; };
                    index
                } else { 0 };
                if matches!(&deferred[index].0, Request::Feature(request) if request.recovery_mutation().is_some())
                    && protocol.has_unsettled_requests() { break; }
                let (request, generation, admitted) = deferred.remove(index).unwrap();
                if generation != protocol.snapshot.presentation_generation && matches!(&request,
                    Request::Command(..) | Request::Reference(_) | Request::Feature(super::features::Request::Work(work::Request::Submit { .. })
                        | super::features::Request::Language(_) | super::features::Request::Brief(_) | super::features::Request::Run(run::Request::Invoke { .. }))) {
                    let _ = admitted.send(Err("Runner control destination changed before delivery".into()));
                    continue;
                }
                if matches!(request, Request::Observe) {
                    if let Some(id) = protocol.pending_observation() {
                        let _ = admitted.send(Ok(id));
                        continue;
                    }
                }
                let quiet = matches!(request, Request::Image(..) | Request::Presentation(..) | Request::Geometry(..));
                let result = match request {
                    Request::Observe => protocol.request(None, key),
                    Request::Command(command, ticket) => protocol.command_request(command, ticket, key),
                    Request::Reference(request) => protocol.reference_request(request, key),
                    Request::Image(request, completion) => protocol.image_request(request, completion, key),
                    Request::Feature(request) => protocol.feature_request(request, key),
                    Request::Presentation(request, generation, completion) =>
                        protocol.presentation_request(request, generation, completion, key),
                    Request::Geometry(request, generation, completion) =>
                        protocol.geometry_request(request, generation, completion, key),
                };
                let receipt = result.map(|bytes| {
                    outgoing.extend(bytes);
                    if !quiet { snapshot(protocol); }
                    protocol.next
                }).map_err(str::to_owned);
                let _ = admitted.send(receipt);
            }
        }
        if stopped.load(Ordering::Acquire) { break; }
        if let Some(bytes) = protocol.follow_up(key, Instant::now())? {
            outgoing.extend(bytes);
            snapshot(protocol);
        }
        if !outgoing.is_empty() {
            let mut count = 0;
            let result = unsafe { WriteFile(write.as_raw_handle(), outgoing.as_ptr(), outgoing.len().min(4096) as u32,
                &mut count, std::ptr::null_mut()) };
            if result == 0 && unsafe { GetLastError() } != ERROR_NO_DATA { return Err("Runner control write failed".into()); }
            outgoing.drain(..count as usize);
            protocol.written_bytes += count as u64;
        }
        protocol.expire_presentations();
        if protocol.expire_completion() { snapshot(protocol); }
        thread::park_timeout(Duration::from_millis(10));
    }
    Ok(())
}
