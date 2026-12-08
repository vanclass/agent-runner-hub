
use super::*;
use crate::project_management::ProjectManagementProcess;

const PROTOCOL: &str = "runner.project-management.v1";

fn python(script: &str) -> Command {
    let root = std::env::var("HUB_RUNNER_ACCEPTANCE_ROOT").expect("fixture requires an installed Runner");
    let verified = installation::resolve(&root).unwrap();
    let mut command = Command::new(verified.python);
    command.args(["-B", "-c", script]).current_dir(verified.root);
    installation::clean_environment(&mut command);
    command
}

#[test]
#[ignore = "Requires managed Python at HUB_RUNNER_ACCEPTANCE_ROOT"]
fn correlated_pipes_drain_stderr_and_settle_on_eof() {
    let command = python(r#"
import json,sys
def emit(**record):
    print(json.dumps(dict(protocol='runner.project-management.v1', **record)), flush=True)
sys.stderr.write('x' * 131072 + '\n{"type":"ready"}\n')
sys.stderr.flush()
emit(type='ready', methods=['echo'])
requests = [json.loads(sys.stdin.readline()) for _ in range(2)]
for number, request in enumerate(reversed(requests)):
    emit(type='event', event='progress', operation_id='operation', interaction_id='interaction', sequence=number)
    emit(type='response', id=request['id'], outcome='success', result=request['params'])
sys.stdin.read()
emit(type='event', event='completion', operation_id='operation', interaction_id='interaction')
"#);
    let (events, observed) = mpsc::channel();
    let process = Process::start(&command, PROTOCOL, move |event| { let _ = events.send(event); }).unwrap();
    assert_eq!(process.connection.methods().unwrap(), ["echo"]);
    thread::scope(|scope| {
        let first = scope.spawn(|| process.connection.request("echo".into(), json!({"value": "first"})).unwrap());
        let second = scope.spawn(|| process.connection.request("echo".into(), json!({"value": "second"})).unwrap());
        assert_eq!(first.join().unwrap()["result"]["value"], "first");
        assert_eq!(second.join().unwrap()["result"]["value"], "second");
    });
    process.stop().unwrap();
    let records: Vec<_> = observed.try_iter().filter_map(|event| match event {
        Notice::Event { record } => Some(record),
        Notice::Failure { failure } => panic!("unexpected failure: {failure:?}"),
        Notice::Drained => None,
    }).collect();
    assert_eq!(records.len(), 3);
    assert_eq!(records[0]["sequence"], 0);
    assert_eq!(records[1]["sequence"], 1);
    assert_eq!(records[2]["event"], "completion");
}

#[test]
#[ignore = "Requires managed Python at HUB_RUNNER_ACCEPTANCE_ROOT"]
fn rejects_invalid_handshake_and_correlates_unexpected_exit() {
    let command = python("print('{\"protocol\":\"wrong\",\"type\":\"ready\",\"methods\":[]}')");
    let process = Process::start(&command, PROTOCOL, |_| {}).unwrap();
    let failure = process.connection.methods().unwrap_err();
    assert!(failure.detail.contains(PROTOCOL));
    process.stop().unwrap();

    let command = python(r#"
import sys
print('{"protocol":"runner.project-management.v1","type":"ready","methods":["effect"]}', flush=True)
sys.stdin.readline()
sys.stderr.write('fixture exit')
sys.exit(7)
"#);
    let process = Process::start(&command, PROTOCOL, |_| {}).unwrap();
    process.connection.methods().unwrap();
    let failure = process.connection.request("effect".into(), json!({})).unwrap_err();
    assert!(matches!(failure.kind, FailureKind::ProcessExit));
    assert_eq!(failure.request_id.as_deref(), Some("1"));
    assert!(failure.detail.contains("status 7 (12 stderr bytes)"), "{failure:?}");
    process.stop().unwrap();
}

#[test]
fn missing_executable_is_a_startup_failure() {
    let mut command = Command::new(r"C:\does-not-exist\hub-management-fixture.exe");
    command.current_dir(std::env::current_dir().unwrap());
    let Err(failure) = Process::start(&command, PROTOCOL, |_| {}) else { panic!("unexpected process") };
    assert!(matches!(failure.kind, FailureKind::Startup));
}

#[test]
#[ignore = "Requires managed Python at HUB_RUNNER_ACCEPTANCE_ROOT"]
fn unified_management_preserves_event_domain_and_rejects_crossed_response() {
    let command = python(r#"
import json,sys
def emit(**record):
    print(json.dumps(dict(protocol='runner.management.v1', **record)), flush=True)
emit(type='ready', methods=['workload.sample', 'project.sample'])
request = json.loads(sys.stdin.readline())
emit(type='event', event='sample', domain='workload')
emit(type='response', id=request['id'], outcome='success', domain='workload')
request = json.loads(sys.stdin.readline())
emit(type='event', event='sample', domain='project')
emit(type='response', id=request['id'], outcome='success', domain='workload')
sys.stdin.read()
"#);
    let (events, observed) = mpsc::channel();
    let process = Process::start(&command, UNIFIED_PROTOCOL, move |event| { let _ = events.send(event); }).unwrap();
    process.connection.methods().unwrap();
    assert_eq!(process.connection.request("workload.sample".into(), json!({})).unwrap()["domain"], "workload");
    let failure = process.connection.request("project.sample".into(), json!({})).unwrap_err();
    assert!(matches!(failure.kind, FailureKind::Transport));
    assert_eq!(failure.request_id.as_deref(), Some("2"));
    assert!(!failure.was_unsent());
    process.stop().unwrap();
    let domains: Vec<_> = observed.try_iter().filter_map(|event| match event {
        Notice::Event { record } => Some(record["domain"].clone()), _ => None,
    }).collect();
    assert_eq!(domains, [json!("workload"), json!("project")]);
}

#[test]
#[ignore = "Requires the installed Runner at HUB_RUNNER_ACCEPTANCE_ROOT"]
fn installed_runner_reports_owner_qualified_projects() {
    let root = std::env::var("HUB_RUNNER_ACCEPTANCE_ROOT").unwrap();
    let owner = ProjectManagementProcess::default();
    let (_, methods) = owner.connect(root, |_| {}).unwrap();
    assert!(methods.iter().any(|method| method == "projects.list"));
    let (_, process) = owner.process.lock().unwrap().take().unwrap();
    let response = process.connection.request("projects.list".into(), json!({})).unwrap();
    assert_eq!(response["outcome"], "success");
    let projects = response["result"]["projects"].as_array().unwrap();
    assert!(projects.iter().any(|item| item["owner"] == "Workspace"));
    assert!(projects.iter().all(|item| item["owner"] == "Workspace"
        || item["owner"] == "Project" && item["project"].is_string()));
    process.stop().unwrap();
}

#[test]
#[ignore = "Requires managed Python at HUB_RUNNER_ACCEPTANCE_ROOT"]
fn explicit_shutdown_releases_the_exact_owned_child() {
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    use windows_sys::Win32::{Foundation::WAIT_OBJECT_0, System::Threading::{OpenProcess, WaitForSingleObject, PROCESS_SYNCHRONIZE}};
    let command = python(r#"
import json,subprocess,sys
print('{"protocol":"runner.project-management.v1","type":"ready","methods":["child"]}', flush=True)
request = json.loads(sys.stdin.readline())
child = subprocess.Popen([sys._base_executable, '-B', '-c', 'import time; time.sleep(60)'])
print(json.dumps(dict(protocol='runner.project-management.v1', type='response',
    id=request['id'], outcome='success', result=dict(pid=child.pid))), flush=True)
sys.stdin.read()
"#);
    let process = Process::start(&command, PROTOCOL, |_| {}).unwrap();
    process.connection.methods().unwrap();
    let response = process.connection.request("child".into(), json!({})).unwrap();
    let pid = response["result"]["pid"].as_u64().unwrap() as u32;
    let handle = unsafe { OpenProcess(PROCESS_SYNCHRONIZE, 0, pid) };
    assert!(!handle.is_null());
    let handle = unsafe { OwnedHandle::from_raw_handle(handle) };
    process.stop().unwrap();
    assert_eq!(unsafe { WaitForSingleObject(handle.as_raw_handle(), 2_000) }, WAIT_OBJECT_0);
}
