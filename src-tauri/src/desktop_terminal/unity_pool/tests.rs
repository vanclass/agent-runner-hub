use super::*;
use std::fs;

#[test]
fn require_matching_status_shape_and_exact_value() {
    let success = br#"{"ok":true,"sandbox_count":"9007199254740993"}"#;
    assert_eq!(response(Some(0), success, None).unwrap(), "9007199254740993");
    assert_eq!(response(Some(0), success, Some("3")), Err(Failure::Unconfirmed));
    for code in [None, Some(1), Some(2), Some(9)] {
        assert!(response(code, success, None).is_err());
    }
    for raw in ["", "{", "null", r#"{"ok":true}"#, r#"{"ok":true,"sandbox_count":3}"#,
        r#"{"ok":false,"sandbox_count":"3"}"#, r#"{"ok":true,"sandbox_count":"0"}"#,
        r#"{"ok":true,"sandbox_count":"1.5"}"#, r#"{"ok":true,"sandbox_count":"3","code":"X"}"#,
        r#"{"ok":true,"sandbox_count":"3"}{}"#, r#"{"ok":true,"sandbox_count":"3","sandbox_count":"3"}"#] {
        assert!(response(Some(0), raw.as_bytes(), None).is_err(), "{raw}");
        assert_eq!(response(Some(0), raw.as_bytes(), Some("3")), Err(Failure::Unconfirmed));
    }
}

#[test]
fn only_machine_codes_identify_failures() {
    for (code, expected) in [
        ("POOL_INVALID", Failure::Invalid), ("PROFILE_CUTOVER", Failure::Legacy),
        ("PERMISSION_DENIED", Failure::Permission), ("STORAGE_FAILURE", Failure::Storage),
        ("PROFILE_UNAVAILABLE", Failure::ProfileUnavailable), ("PATH_UNSAFE", Failure::UnsafePath),
        ("POOL_CHANGED", Failure::Changed), ("UPDATE_UNCONFIRMED", Failure::Unconfirmed),
        ("NEW_ERROR", Failure::Unknown),
    ] {
        let raw = format!(r#"{{"ok":false,"code":"{code}","remedy":"INVALID_INPUT"}}"#);
        assert_eq!(response(Some(1), raw.as_bytes(), None), Err(expected));
        assert_eq!(response(Some(2), raw.as_bytes(), None), Err(Failure::Unknown));
    }
    let invalid = br#"{"ok":false,"code":"INVALID_INPUT"}"#;
    assert_eq!(response(Some(2), invalid, None), Err(Failure::Input));
    assert_eq!(response(Some(1), invalid, None), Err(Failure::Unknown));
    assert_eq!(response(Some(2), b"", None), Err(Failure::Unsupported));
}

#[test]
fn missing_interpreter_and_invalid_arguments_fail_closed() {
    let verified = Installation { root: String::new(), python: String::new(),
        interpreter: r"C:\does-not-exist\hub-unity-test.exe".into() };
    for value in ["", "0", "-1", "--help", "1 2", "1.5", "3\n"] {
        assert_eq!(request(&verified, Some(value)), Err(Failure::Input));
    }
    assert_eq!(request(&verified, None), Err(Failure::Unknown));
}

#[test]
#[ignore = "Requires managed Python at HUB_RUNNER_ACCEPTANCE_ROOT"]
fn incompatible_installation() {
    let installed = installation::resolve(&std::env::var("HUB_RUNNER_ACCEPTANCE_ROOT").unwrap()).unwrap();
    let fixture = tempfile::tempdir().unwrap();
    let root = fixture.path();
    let mut setup = Command::new(&installed.interpreter);
    installation::clean_environment(&mut setup);
    assert!(setup.current_dir(root).stdin(Stdio::null()).creation_flags(CREATE_NO_WINDOW)
        .args(["-I", "-B", "-m", "venv", "--without-pip", "local/runtime/python-env"])
        .status().unwrap().success());
    let package = root.join("src/runner");
    fs::create_dir_all(&package).unwrap();
    fs::write(root.join("local/runtime/python-env/Lib/site-packages/fixture.pth"),
        "../../../../../src\n").unwrap();
    fs::write(package.join("__init__.py"), "").unwrap();
    fs::write(package.join("__main__.py"), r#"
import argparse, sys
if 'set' in sys.argv:
    print('{"ok": true, "sandbox_count": "3"}', file=sys.stderr)
    print('malformed')
else:
    parser = argparse.ArgumentParser()
    parser.add_subparsers().add_parser('run')
    parser.parse_args()
"#).unwrap();
    let verified = installation::resolve(root.to_str().unwrap()).unwrap();
    assert_eq!(request(&verified, None), Err(Failure::Unsupported));
    assert_eq!(request(&verified, Some("3")), Err(Failure::Unconfirmed));
}

fn standalone(verified: &Installation, args: &[&str]) -> serde_json::Value {
    let mut command = Command::new(&verified.python);
    installation::clean_environment(&mut command);
    let output = command.current_dir(&verified.root).creation_flags(CREATE_NO_WINDOW)
        .stdin(Stdio::null()).args(["-I", "-B", "-m", "runner", "unity-sandbox-count"])
        .args(args).output().unwrap();
    assert!(output.status.success(), "{output:?}");
    serde_json::from_slice(&output.stdout).unwrap()
}

#[test]
#[ignore = "Requires installed Runner at HUB_RUNNER_ACCEPTANCE_ROOT"]
fn registered_command_round_trip() {
    let installed = installation::resolve(&std::env::var("HUB_RUNNER_ACCEPTANCE_ROOT").unwrap()).unwrap();
    let fixture = tempfile::Builder::new().prefix("hub unity ").tempdir().unwrap();
    let root = fixture.path();
    let mut setup = Command::new(&installed.interpreter);
    installation::clean_environment(&mut setup);
    let output = setup.current_dir(root).stdin(Stdio::null()).creation_flags(CREATE_NO_WINDOW)
        .args(["-I", "-B", "-c", r#"
import shutil, sys, venv
from pathlib import Path
source = Path(sys.argv[1])
for name in ('src/runner', 'src/codex_runner', 'src/workspace_telegram',
             'src/workspace_report', 'resources/browser_control', 'resources/localization'):
    shutil.copytree(source/name, name, ignore=shutil.ignore_patterns('__pycache__'))
venv.EnvBuilder().create('local/runtime/python-env')
import _winapi
Path('isolated').mkdir()
_winapi.CreateJunction(str(Path('isolated').absolute()), str(Path('linked').absolute()))
"#]).arg(&installed.root).output().unwrap();
    assert!(output.status.success(), "{output:?}");
    let packages = root.join("local/runtime/python-env/Lib/site-packages");
    // The copied package becomes importable only after known folders are isolated.
    fs::write(packages.join("fixture.pth"), "import hub_fixture\n").unwrap();
    fs::write(packages.join("hub_fixture.py"), r#"
import ctypes, sys
from pathlib import Path
root = Path(__file__).resolve().parents[5]
def folder(hwnd, code, token, flags, buffer):
    if (root / 'missing-profile').exists():
        return 1
    buffer.value = str(root / ('linked' if (root / 'unsafe').exists() else 'isolated'))
    return 0
ctypes.windll.shell32.SHGetFolderPathW = folder
if 'unity-sandbox-count' in sys.argv:
    if ctypes.windll.kernel32.GetConsoleWindow() or sys.stdin.read(1):
        raise RuntimeError('Expected a hidden, non-interactive process')

# Inject contention at staging or deny the confirmation read after publication.
pool = root / 'isolated/UnityTestPerformance/local/pool.json'
staged = False
def fault(event, args):
    global staged
    if event != 'open' or not isinstance(args[0], str):
        return
    path = Path(args[0])
    if path.parent != pool.parent:
        return
    if path.name.startswith('.pool.json.'):
        staged = True
        if (root / 'compete').exists():
            pool.write_text('{"sandbox_count": 11}', encoding='utf-8')
    elif staged and path == pool and (root / 'lose-confirmation').exists():
        if not any(pool.parent.glob('.pool.json.*')):
            raise PermissionError('confirmation unavailable')
sys.addaudithook(fault)
sys.path.insert(0, str(root / 'src'))
"#).unwrap();
    let verified = installation::resolve(root.to_str().unwrap()).unwrap();
    let read = || request(&verified, None);
    let save = |count| request(&verified, Some(count));
    let start = std::time::Instant::now();
    assert_eq!(read().unwrap(), "1");
    eprintln!("Cold native get {:?}", start.elapsed());
    assert_eq!(standalone(&verified, &["set", "3"])["sandbox_count"], "3");
    let storage = root.join("isolated/UnityTestPerformance/local");
    let config = storage.join("pool.json");
    assert!(config.exists());
    assert_eq!(read().unwrap(), "3");
    let precise = "9007199254740993";
    assert_eq!(save(precise).unwrap(), precise);
    assert_eq!(standalone(&verified, &["get"])["sandbox_count"], precise);

    fs::write(root.join("compete"), "").unwrap();
    assert_eq!(save("5"), Err(Failure::Changed));
    fs::remove_file(root.join("compete")).unwrap();
    assert_eq!(read().unwrap(), "11");
    fs::write(root.join("lose-confirmation"), "").unwrap();
    assert_eq!(save("6"), Err(Failure::Unconfirmed));
    fs::remove_file(root.join("lose-confirmation")).unwrap();
    assert_eq!(read().unwrap(), "6");
    fs::write(root.join("unsafe"), "").unwrap();
    assert_eq!(read(), Err(Failure::UnsafePath));
    fs::remove_file(root.join("unsafe")).unwrap();
    fs::write(root.join("missing-profile"), "").unwrap();
    assert_eq!(read(), Err(Failure::ProfileUnavailable));
    fs::remove_file(root.join("missing-profile")).unwrap();

    use std::os::windows::fs::OpenOptionsExt;
    let locked = fs::OpenOptions::new().read(true).share_mode(0).open(&config).unwrap();
    assert_eq!(read(), Err(Failure::Permission));
    drop(locked);
    fs::write(&config, "{").unwrap();
    assert_eq!(read(), Err(Failure::Invalid));
    fs::write(storage.join("profiles.json"), "{}").unwrap();
    assert_eq!(save("2"), Err(Failure::Legacy));
    fs::rename(&storage, storage.with_file_name("previous")).unwrap();
    fs::write(&storage, "").unwrap();
    assert_eq!(read(), Err(Failure::Storage));
}
