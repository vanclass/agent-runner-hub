#![cfg(windows)]
#[path = "../src/desktop_terminal/control.rs"] mod control;
#[path = "../src/desktop_terminal/job.rs"] mod job;
#[path = "../src/desktop_terminal/startup.rs"] mod startup;
#[path = "../src/image_validation.rs"] mod image_validation;
#[path = "../src/local_preview.rs"] mod local_preview;
use portable_pty::{native_pty_system, CommandBuilder, PtySize};
use std::{io::{Read, Write}, os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
    thread, time::{Duration, Instant}};
use windows_sys::Win32::{Security::SECURITY_ATTRIBUTES, System::Threading::CreateEventW};

const CHILD: &str = r#"
import ctypes,json,os,sys,time,msvcrt,base64,hashlib,struct,zlib
from ctypes import wintypes
args=dict(zip(sys.argv[1::2],sys.argv[2::2]))
sentinel=int(os.environ['HUB_CONTROL_SENTINEL'])
flags=wintypes.DWORD()
kernel=ctypes.windll.kernel32
if kernel.GetHandleInformation(wintypes.HANDLE(sentinel),ctypes.byref(flags)):
    kernel.OpenEventW.restype=wintypes.HANDLE
    comparison=kernel.OpenEventW(0x100000,False,os.environ['HUB_CONTROL_EVENT'])
    assert comparison
    assert not ctypes.WinDLL('kernelbase').CompareObjectHandles(wintypes.HANDLE(sentinel),wintypes.HANDLE(comparison)), 'unlisted object inherited'
    kernel.CloseHandle(wintypes.HANDLE(comparison))
incoming=int(args['--local-control-input']); outgoing=int(args['--local-control-output'])
for handle in (incoming,outgoing):
    assert ctypes.windll.kernel32.GetHandleInformation(wintypes.HANDLE(handle),ctypes.byref(flags)), 'control handle absent'
key=os.environ.pop('AGENT_RUNNER_LOCAL_CONTROL_KEY')
reader=msvcrt.open_osfhandle(incoming,os.O_RDONLY|os.O_BINARY)
writer=msvcrt.open_osfhandle(outgoing,os.O_WRONLY|os.O_BINARY)
identity=dict(version=1,process_id=os.getpid(),session_id=args['--session-id'],connection_id='a'*32)
def send(**fields): os.write(writer,(json.dumps(dict(identity,**fields))+'\n').encode())
send(event='hello',operations=['observe','command'],interaction_owner='runner_terminal')
reject_observation=False
# Canonical protocol with synthetic media only, not genuine Codex generation.
def png_chunk(kind,data):
    return struct.pack('>I',len(data))+kind+data+struct.pack('>I',zlib.crc32(kind+data))
png=b'\x89PNG\r\n\x1a\n'+png_chunk(b'IHDR',struct.pack('>IIBBBBB',2,1,8,2,0,0,0))+png_chunk(b'IDAT',zlib.compress(b'\0\xff\0\0\0\xff\0'))+png_chunk(b'IEND',b'')
images=[dict(image_id=letter*32,source_sequence=sequence,output_index=0,source='codex.imageGeneration',mime_type='image/png',byte_length=len(png),sha256=hashlib.sha256(png).hexdigest() if letter=='a' else '0'*64,width=2,height=1) for letter,sequence in [('a',31),('b',17)]]
image_cap=dict(version=1,operations=['generated_images.list','generated_images.read'],mime_types=['image/png'],max_image_bytes=16777216,max_chunk_bytes=17,page_size=1,lifetime='owning_control_connection',read_only=True)
brief_cap=dict(version=1,operations=['brief.stage'],run_modes=['issue-run'],lifetime='process_session',automatic_retry=False)
run_cap=dict(version=1,operations=['run.invoke','run.status'],run_modes=['issue-run'],observation_lifetime='process_session',automatic_retry=False,receipt='request_accepted')
recovery_cap=dict(version=1,operations=['recovery.reference','recovery.recover','recovery.observe'],reference_version=1,
    lifecycle_version=1,lifecycle_dispositions=['completed','discarded','suspended','incomplete','in_use','identity_conflict','absent','unverified'],
    families=['direct-run','task-run','issue-run'],automatic_retry=False,instruction_replay=False,
    outcomes=['recovered','absent','blocked','identity_conflict','interaction_required','unverified','partial'])
run=None
interaction_cap=dict(version=1,operations=['interaction.observe','interaction.respond'],dispatch_boundary='foreground_input',automatic_replay=False,lifetime='current_owner')
config_cap=dict(version=1,operations=['session_config.inspect'],options_page_size=32,options_revision=True,test_account_selection=True,test_account_providers=['codex'],interaction_owner='runner_terminal',automatic_retry=False)
foreground=None
confirmed_foreground=False
initiating=None
staged=0
buffer=b''
previous=0
seen_commands=[]
topic='runner.observation.changed'
source=dict(kind='runner',owner='observation')
images_topic='generated_images.changed'
images_source=dict(kind='runner',owner='generated_images')
usage_topic='account.usage.changed'
usage_source=dict(kind='runner',owner='account')
event_types={topic:source,images_topic:images_source}
if os.environ.get('HUB_CONTROL_OBSERVATION_FAILURE')!='1':
    event_types[usage_topic]=usage_source
event_cap=dict(version=1,event_types=event_types)
subscription=None
sequence=0
def publish(event_type, source, payload):
    global sequence
    if subscription is not None:
        sequence+=1
        send(event='notification',event_type=event_type,source=source,subscription_id=subscription,sequence=sequence,payload=payload)
def observation():
    return dict(run_mode='issue-run',target=dict(binding_state='unbound',owner='',project=''),
        selection=dict(account='',model='fixture',reasoning_effort='medium',service_tier='default',source='configuration',next_model='fixture',next_reasoning_effort='medium',next_service_tier='default'),
        execution=dict(lifecycle_state='INTERACTIVE_READY',owned_execution_alive=False,workflow_kind=''),
        attention=dict(foreground_interaction_active=foreground is not None,restart_confirmation_required=False,termination_confirmation_active=False,account_setup_required=False,awaiting_user_command_reason='',suspension_status='',suspension_reason=''),commands=[dict(id=c,text=c,aliases=['/d'] if c=='/disabled' else [],parent_id=None,visible=True,enabled=c!='/disabled',disabled_reason='',description='',children=[]) for c in ['/status','/brief','/target','/disabled']])
while True:
    if b'\n' not in buffer:
        chunk=os.read(reader,4096)
        if not chunk: break
        buffer+=chunk
    if b'\n' not in buffer: continue
    line,_,buffer=buffer.partition(b'\n'); packet=json.loads(line)
    assert packet.pop('key')==key
    assert all(packet[name]==value for name,value in identity.items())
    request_id=packet['request_id']
    assert request_id>previous
    previous=request_id
    if packet['operation']=='events.subscribe':
        assert packet['api_version']==1 and packet['event_types']==list(event_types)
        subscription=request_id
        sequence=0
        send(request_id=request_id,status='accepted',phase='completed',api_version=1,subscription_id=subscription,event_types=list(event_types))
        if usage_topic in event_types:
            publish(usage_topic,usage_source,dict(agent_id='codex',profile_name='Exact.Case',account_label='Display label',
                observed_at_unix_us=1234567890123456,observations=dict(five_hour_remaining_percent='1.1234567890123456789',
                    weekly_resets_at=123.5,five_hour_resets_at=None,available_reset_credits=0,extra_field='discard'),
                extra_field='discard'))
        continue
    send(request_id=request_id,status='accepted',phase='queued')
    if packet['operation']=='recovery.observe':
        reference=packet['reference']
        assert packet['api_version']==1 and reference['session_id']=='retained-pipe'
        send(request_id=request_id,status='accepted',phase='completed',reference=reference,
             lifecycle_version=1,disposition='completed',terminal=True,authoritative=True,ownership='available',code='',
             evidence=dict(owner='direct_generation',revision=1,session_revision=1,sealed=False,state='completed',phase='exited',
                           digests={str(i):'a'*64 for i in range(3)}))
        continue
    if packet['operation']=='recovery.recover':
        reference=packet['reference']
        assert reference['family']=='direct-run' and reference['session_id']=='retained-pipe'
        identity.update(session_id=reference['session_id'],connection_id='b'*32)
        subscription=None
        send(event='hello',operations=['observe','command'],interaction_owner='runner_terminal')
        time.sleep(.1)
        send(request_id=request_id,status='accepted',phase='completed',reference=reference,recovery_status='recovered',outcome_unknown=False)
        continue
    if packet['operation']=='session_config.inspect' and 'execution_context' not in packet:
        send(request_id=request_id,status='accepted',phase='completed',api_version=1,current={'model':False})
        continue
    if packet['operation']=='session_config.inspect':
        assert packet['api_version']==1 and packet['execution_context']=='test' and packet['agent_id']=='codex'
        assert not any(key in packet for key in ['offset','account','options_revision'])
        from pathlib import Path
        root=Path.cwd().resolve().as_posix()
        home=Path(root)/'local/profiles/codex/accounts/pipe-test'
        assert home.is_dir()
        send(request_id=request_id,status='accepted',phase='completed',api_version=1,execution_context='test',
            account=dict(agent_id='codex',profile_name='pipe-test'),codex_home=home.as_posix(),runner_root=root,authentication='available')
        continue
    if packet['operation']=='interaction.observe':
        send(request_id=request_id,status='accepted',phase='completed',interaction=foreground or dict(state='none'))
        continue
    if packet['operation']=='interaction.respond':
        assert foreground and packet['interaction_id']==foreground['interaction_id']
        assert packet['action']=='select' and packet['choice_id']=='visible-choice'
        foreground=None
        send(request_id=request_id,status='accepted',phase='completed',input_status='accepted',outcome_unknown=False,interaction_status='completed',effect_status='awaiting_command_owner',interaction=dict(state='none'))
        send(request_id=initiating,status='rejected',phase='completed',owner_status='CANCELLED')
        continue
    if packet['operation']=='brief.stage':
        assert packet['api_version']==1
        if packet['body']=='reject':
            send(request_id=request_id,status='rejected',phase='completed',staging_status='not_staged',outcome_unknown=False)
        elif packet['body']=='unknown':
            send(request_id=request_id,status='failure',phase='completed',staging_status='unknown',outcome_unknown=True)
            brief_cap['operations']=[]
        else:
            assert packet['body']=='  한글 🌍\n    second\t \n\n'
            staged+=1
            send(request_id=request_id,status='accepted',phase='completed',staging_status='staged',owner='brief_staging',count=staged,outcome_unknown=False)
        continue
    if packet['operation']=='run.invoke':
        assert staged==1
        assert packet['text']=='  추가 논의 사항이 없다면 작업 계획 수립하고 지시문 작성해\n    🌍\t \n'
        assert run is None
        run=dict(invocation_request_id=request_id,request_status='accepted',initiation_status='pending',dispatch_status='dispatching',
            issue_run_id='',authority_digest='',state_revision=0,lifecycle_status='',lifecycle_terminal=False,
            terminal_reason='',outcome='',owner_status='',outcome_unknown=False)
        send(request_id=request_id,status='accepted',phase='completed',receipt='request_accepted',run=run)
        continue
    if packet['operation']=='run.status':
        assert run and packet['invocation_request_id']==run['invocation_request_id']
        run.update(initiation_status='started',issue_run_id='issue-pipe',authority_digest='a'*64,state_revision=1,lifecycle_status='running')
        send(request_id=request_id,status='accepted',phase='completed',run=run)
        continue
    if packet['operation']=='generated_images.list':
        offset=packet['offset']
        send(request_id=request_id,status='rejected',phase='completed',code='GENERATED_IMAGE_RESOLVER_UNAVAILABLE',images=images[offset:offset+1],total_count=2,offset=offset,next_offset=offset+1 if offset+1<2 else None)
        continue
    if packet['operation']=='generated_images.read':
        image=next((image for image in images if image['image_id']==packet['image_id']),None)
        assert image and 0<packet['length']<=17
        offset=packet['offset']; end=min(offset+packet['length'],len(png))
        send(request_id=request_id,status='accepted',phase='completed',**image,offset=offset,data_base64=base64.b64encode(png[offset:end]).decode(),next_offset=end if end<len(png) else None)
        continue
    if packet['operation']=='command':
        if reject_observation and packet['command']=='/live-after-observe-failure':
            send(request_id=request_id,status='accepted',phase='completed')
            continue
        if reject_observation:
            break
        if packet['command'] not in json.loads(os.environ['HUB_SLASH_COMMANDS']) and packet['command'] not in ('/target', '/status'):
            send(request_id=request_id,status='rejected',phase='completed',code='COMMAND_UNAVAILABLE')
            continue
        if packet['command'] in json.loads(os.environ['HUB_SLASH_COMMANDS']):
            assert packet['command'] not in seen_commands, 'duplicate command request'
            seen_commands.append(packet['command'])
            send(request_id=request_id,status='accepted',phase='completed')
            continue
        send(request_id=request_id,status='pending-interaction',phase='awaiting_interaction')
        if packet['command']=='/target':
            initiating=request_id
            foreground=dict(state='active',interaction_id='exact-revision',kind='selection',prompt='Canonical target',context='Pipe fixture',actions=['select','cancel'],text_input=None,
                choices=[dict(choice_id='visible-choice',label='Visible choice',description='Canonical description',enabled=True,disabled_reason='')])
            publish(topic, source, dict(observation=observation()))
            publish(images_topic, images_source, dict(status='accepted', images=images[:1], total_count=1))
            continue
        time.sleep(.2)
        assert seen_commands==json.loads(os.environ['HUB_SLASH_COMMANDS'])
        if os.environ.get('HUB_CONTROL_OBSERVATION_FAILURE')=='1':
            reject_observation=True
            continue
        break
    if packet['operation']=='observe' and foreground is not None:
        # A conflict with the preceding reply permits one confirmation.
        assert not confirmed_foreground, 'repeated foreground observation'
        confirmed_foreground=True
    if reject_observation and packet['operation']=='observe':
        send(request_id=request_id,status='failure',phase='completed',failure_code='DISPATCH_FAILED',message='private fixture diagnostic')
        continue
    send(request_id=request_id,status='accepted',phase='completed',observation=observation(),capabilities=dict(recovery=recovery_cap,generated_images=image_cap,brief=brief_cap,run=run_cap,interaction=interaction_cap,session_config=config_cap,event_delivery=event_cap))
"#;

#[test]
#[ignore = "Requires HUB_CONTROL_PYTHON pointing to a direct Python interpreter on Windows"]
fn exact_handle_allowlist_authenticated_roundtrip_and_eof_uncertainty() {
    authenticated_roundtrip(false);
}
#[test]
#[ignore = "Requires HUB_CONTROL_PYTHON pointing to a direct Python interpreter on Windows"]
fn authenticated_observation_rejection_preserves_diagnostics_and_control() {
    authenticated_roundtrip(true);
}
fn authenticated_roundtrip(observation_failure: bool) {
    let python = std::env::var("HUB_CONTROL_PYTHON").expect("absolute direct Python interpreter path");
    let security = SECURITY_ATTRIBUTES { nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
        lpSecurityDescriptor: std::ptr::null_mut(), bInheritHandle: 1 };
    let event = format!("Local\\HubControlAllowlist-{}-{observation_failure}", std::process::id());
    let wide: Vec<u16> = event.encode_utf16().chain(Some(0)).collect();
    let sentinel = unsafe { CreateEventW(&security, 1, 0, wide.as_ptr()) };
    assert!(!sentinel.is_null());
    let sentinel = unsafe { OwnedHandle::from_raw_handle(sentinel) };
    let pair = native_pty_system().openpty(PtySize::default()).unwrap();
    let mut reader = pair.master.try_clone_reader().unwrap();
    let mut writer = pair.master.take_writer().unwrap();
    let output = thread::spawn(move || {
        let mut bytes = [0; 4096]; let mut cursor = startup::InitialCursor::new(true); let mut captured = Vec::new();
        while let Ok(count) = reader.read(&mut bytes) {
            if count == 0 { break; }
            let (answer, forwarded) = cursor.push(&bytes[..count]);
            if answer { writer.write_all(b"\x1b[1;1R").unwrap(); }
            captured.extend(forwarded);
        }
        captured
    });
    let job = job::Job::new().unwrap();
    let mut command = CommandBuilder::new(python);
    let fixture = std::env::current_dir().unwrap().join("temp").join(format!("control-account-{}-{observation_failure}", std::process::id()));
    std::fs::create_dir_all(fixture.join("local/profiles/codex/accounts/pipe-test")).unwrap();
    command.cwd(fixture.canonicalize().unwrap());
    command.args(["-I", "-c", CHILD]);
    let slash_commands = ["  /status", "/brief\targ", "\t/brief\tbody", "\u{1c}/brief\u{85}body",
        "\u{1d}/brief\u{1e}body", "\u{1f}/brief\u{b}body", "\u{c}/brief\u{a0}body", "\u{2028}/brief\u{2029}body"];
    command.env("HUB_SLASH_COMMANDS", serde_json::to_string(&slash_commands).unwrap());
    command.env("HUB_CONTROL_SENTINEL", format!("{}", sentinel.as_raw_handle() as usize));
    command.env("HUB_CONTROL_EVENT", event);
    command.env("HUB_CONTROL_OBSERVATION_FAILURE", if observation_failure { "1" } else { "0" });
    job.configure(&mut command);
    let launch = control::Launch::new(&mut command).unwrap();
    let private_key = command.get_env("AGENT_RUNNER_LOCAL_CONTROL_KEY").unwrap().to_string_lossy().into_owned();
    let args = command.get_argv();
    let session = args.windows(2).find(|pair| pair[0] == "--session-id").unwrap()[1].to_string_lossy().into_owned();
    assert_eq!(session.len(), 32);
    assert!(session.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)));
    assert_eq!(private_key.len(), 64);
    assert!(private_key.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)));
    let mut second = CommandBuilder::new("unused");
    let _second_launch = control::Launch::new(&mut second).unwrap();
    assert_ne!(command.get_env("AGENT_RUNNER_LOCAL_CONTROL_KEY"), second.get_env("AGENT_RUNNER_LOCAL_CONTROL_KEY"));
    let second_session = second.get_argv().windows(2).find(|pair| pair[0] == "--session-id").unwrap()[1].to_string_lossy();
    assert_ne!(session, second_session);
    let mut child = pair.slave.spawn_command(command).unwrap();
    let (usage_tx, usage_rx) = std::sync::mpsc::channel();
    let client: std::sync::Arc<control::Client> = launch.bind_with_updates(child.process_id().unwrap(), false, move |update| {
        if let control::Update::Notification { notification } = update {
            if notification.topic == "account.usage.changed" { let _ = usage_tx.send(notification.payload); }
        }
        false
    });
    drop(pair.slave);
    let deadline = Instant::now() + Duration::from_secs(10);
    while client.snapshot().state == "connecting" && Instant::now() < deadline { thread::sleep(Duration::from_millis(10)); }
    let ready = client.snapshot();
    if ready.state != "ready" {
        client.close(); job.terminate().unwrap(); child.wait().unwrap(); drop(pair.master);
        let captured = output.join().unwrap();
        panic!("Control fixture failed: {:?}; {}", ready.detail, String::from_utf8_lossy(&captured));
    }
    let public = serde_json::to_string(&ready).unwrap();
    assert!(!public.contains(&private_key), "Private launch key reached public snapshot");
    for private in ["key", "process_id", "session_id", "connection_id"] { assert!(!public.contains(private)); }
    assert!(ready.generated_images_supported);
    let mut coverage = vec!["runner.observation.changed", "generated_images.changed"];
    if !observation_failure {
        coverage.push("account.usage.changed");
        let payload = usage_rx.recv_timeout(Duration::from_secs(2)).expect("Missing native account usage notification");
        assert_eq!(payload, serde_json::json!({"agent_id":"codex", "profile_name":"Exact.Case",
            "account_label":"Display label", "observed_at_unix_us":1234567890123456_i64,
            "observations":{"five_hour_remaining_percent":"1.1234567890123456789", "weekly_resets_at":123.5,
                "five_hour_resets_at":null, "available_reset_credits":0}}));
    }
    assert_eq!(ready.coverage, coverage);
    let exact: control::recovery::Reference = serde_json::from_value(serde_json::json!({
        "version":1,"family":"direct-run","session_id":"retained-pipe","generation_id":"generation-1",
        "thread_id":"thread-1","resume_id":"","source_exec_run_id":"exec-1"})).unwrap();
    let recovery = client.feature(control::features::Request::Recovery(control::recovery::Request::Recover {
        api_version:1, reference:exact.clone(), connection_generation: Some(ready.presentation_generation),
        replay_history: None, direct_turn_id: None }));
    let control::features::Admission::Submitted { id: recovery_id, .. } = recovery else { panic!("{recovery:?}") };
    loop {
        let snapshot = client.snapshot();
        if let Some(result) = snapshot.features.results.iter().find(|r| r.id == recovery_id && r.phase.as_deref() == Some("completed")) {
            let Some(control::features::Response::Recovery(reply)) = &result.reply else { panic!("{result:?}") };
            assert_eq!(reply.recovery_status.as_deref(), Some("recovered")); break;
        }
        assert!(Instant::now() < deadline, "{snapshot:?}"); thread::sleep(Duration::from_millis(10));
    }
    while client.snapshot().state == "connecting" {
        assert!(Instant::now() < deadline, "Successor subscription did not settle");
        thread::sleep(Duration::from_millis(10));
    }
    let successor = client.snapshot();
    assert_ne!(successor.subscription, ready.subscription);
    let observed = client.feature(control::features::Request::Recovery(control::recovery::Request::Observe {
        api_version:1, reference:exact.clone() }));
    let control::features::Admission::Submitted { id: observed_id, .. } = observed else { panic!("{observed:?}") };
    loop {
        let snapshot = client.snapshot();
        if let Some(result) = snapshot.features.results.iter().find(|r| r.id == observed_id && r.phase.as_deref() == Some("completed")) {
            let Some(control::features::Response::Recovery(reply)) = &result.reply else { panic!("{result:?}") };
            assert_eq!(result.state, "accepted"); assert_eq!(reply.reference.as_ref(), Some(&exact));
            assert_eq!(reply.disposition.as_deref(), Some("completed"));
            assert_eq!(reply.authoritative, Some(true)); assert_eq!(reply.terminal, Some(true)); break;
        }
        assert!(Instant::now() < deadline, "{snapshot:?}"); thread::sleep(Duration::from_millis(10));
    }
    let inspect = control::features::Request::SessionConfig(serde_json::from_value(serde_json::json!({
        "operation":"session_config.inspect","api_version":1})).unwrap());
    let control::features::Admission::Submitted { id, .. } = client.feature(inspect) else { panic!("Inspection not admitted") };
    loop {
        let snapshot = client.snapshot();
        assert_eq!(snapshot.state, "ready");
        if let Some(result) = snapshot.features.results.iter().find(|r| r.id == id && r.phase.as_deref() == Some("completed")) {
            assert_eq!(result.state, "failure");
            assert_eq!(result.code.as_deref(), Some("CONFIG_RECEIPT_UNVERIFIED"));
            assert!(result.reply.is_none());
            break;
        }
        assert!(Instant::now() < deadline);
        thread::sleep(Duration::from_millis(10));
    }
    let select = control::features::Request::SessionConfig(serde_json::from_value(serde_json::json!({
        "operation":"session_config.inspect","api_version":1,"execution_context":"test","agent_id":"codex"})).unwrap());
    let control::features::Admission::Submitted { id, generation } = client.feature(select) else { panic!("Test selection not admitted") };
    assert_eq!(generation, ready.features.generation);
    loop {
        let snapshot = client.snapshot();
        if let Some(result) = snapshot.features.results.iter().find(|r| r.id == id && r.phase.as_deref() == Some("completed")) {
            assert_eq!(result.state, "accepted");
            let Some(control::features::Response::SessionConfig(control::session_config::Response::TestSelection(selected))) = &result.reply else { panic!("{result:?}") };
            assert_eq!(selected.account.profile_name, "pipe-test"); assert_eq!(selected.authentication, "available");
            assert_eq!(snapshot.observation_serial, successor.observation_serial); break;
        }
        assert!(Instant::now() < deadline); thread::sleep(Duration::from_millis(10));
    }
    let long = format!("/brief {}", "x".repeat(4096));
    for text in ["/unknown", "/briefly", "/disabled", "/d arg", "/brief\rbody", "/brief\nbody", "/brief\0body",
        "/brief\u{1b}body", "/brief\u{7f}body", "/brief\u{84}body", "\u{feff}/status", "prefix /status", &long] {
        let control::features::Admission::Submitted { id, .. } = client.command(text.into()).unwrap() else { panic!("Command not delivered") };
        while !client.snapshot().results.iter().any(|r| r.id == id && r.state == "rejected" && r.command == text) {
            assert!(Instant::now() < deadline); thread::sleep(Duration::from_millis(10));
        }
    }
    for text in slash_commands {
        let admission = client.command(text.into()).unwrap();
        let control::features::Admission::Submitted { id, .. } = admission else { panic!("{admission:?}") };
        loop {
            let snapshot = client.snapshot();
            if let Some(result) = snapshot.results.iter().find(|r| r.id == id && r.phase.as_deref() == Some("completed")) {
                assert_eq!(result.command, text); assert_eq!(result.state, "accepted"); break;
            }
            assert!(Instant::now() < deadline); thread::sleep(Duration::from_millis(10));
        }
    }
    let observed = client.snapshot().observation_serial;
    client.command("/target".into()).unwrap();
    while client.snapshot().results.last().unwrap().state != "pending-interaction" {
        assert!(Instant::now() < deadline); thread::sleep(Duration::from_millis(10));
    }
    while client.snapshot().observation_serial == observed {
        assert!(Instant::now() < deadline, "Foreground event did not update the observation");
        thread::sleep(Duration::from_millis(10));
    }
    let refreshed = client.snapshot();
    assert!(refreshed.observation_serial > observed, "foreground commands must not starve observation");
    assert!(refreshed.observation_current);
    assert!(refreshed.observation.unwrap().attention.foreground_interaction_active);
    assert_eq!(refreshed.results.last().unwrap().state, "pending-interaction");
    for request in [control::interaction::Request::Observe { api_version:1 },
        control::interaction::Request::Respond { api_version:1, interaction_id:"exact-revision".into(),
            action:control::interaction::Action::Select { choice_id:"visible-choice".into() } }] {
        let admission=client.feature(control::features::Request::Interaction(request));
        let control::features::Admission::Submitted { id, .. }=admission else { panic!("{admission:?}") };
        loop {
            let snapshot=client.snapshot();
            if let Some(result)=snapshot.features.results.iter().find(|r| r.id==id && r.phase.as_deref()==Some("completed")) {
                assert_eq!(result.state,"accepted"); break;
            }
            assert!(Instant::now() < deadline); thread::sleep(Duration::from_millis(10));
        }
    }
    while client.snapshot().results[0].state == "pending-interaction" {
        assert!(Instant::now() < deadline); thread::sleep(Duration::from_millis(10));
    }
    assert_eq!(client.snapshot().results[0].state,"rejected");
    let pushed = client.image_read(&"a".repeat(32)).unwrap();
    assert!(pushed.bytes.starts_with(b"\x89PNG\r\n\x1a\n"));
    let inventory = client.images_list().unwrap();
    assert!(inventory.incomplete.unwrap().detail.contains("GENERATED_IMAGE_RESOLVER_UNAVAILABLE"));
    let images = inventory.images;
    assert_eq!(images.iter().map(|image| image.source_sequence).collect::<Vec<_>>(), [31, 17]);
    let image = client.image_read(&images[0].image_id).unwrap();
    assert_eq!((image.image.width, image.image.height), (2, 1));
    assert!(image.bytes.starts_with(b"\x89PNG\r\n\x1a\n"));
    assert_eq!(client.image_read(&images[0].image_id).unwrap().bytes, image.bytes);
    assert_eq!(client.image_read(&images[1].image_id).err().unwrap().state, "failed");
    assert_eq!(client.image_read(&"c".repeat(32)).err().unwrap().state, "unavailable");
    for (body, expected) in [("  한글 🌍\n    second\t \n\n", "accepted"), ("reject", "rejected"), ("unknown", "outcome-unknown")] {
        let admission = client.feature(control::features::Request::Brief(control::brief::Request::Stage { api_version:1, body:body.into() }));
        let (id, generation) = match admission { control::features::Admission::Submitted { id, generation } => (id, generation), other => panic!("{other:?}") };
        assert_eq!(generation, ready.features.generation);
        loop {
            let snapshot = client.snapshot();
            let receipt = snapshot.features.results.iter().find(|r| r.id == id).unwrap();
            if receipt.phase.as_deref() == Some("completed") { assert_eq!(receipt.state, expected); break; }
            assert!(Instant::now() < deadline); thread::sleep(Duration::from_millis(10));
        }
        if expected == "accepted" {
            let mut original = 0;
            for started in [false, true] {
                let request = if started { control::run::Request::Status { api_version:1, invocation_request_id:original } }
                    else { control::run::Request::Invoke { api_version:1,
                        text: Some("  추가 논의 사항이 없다면 작업 계획 수립하고 지시문 작성해\n    🌍\t \n".into()) } };
                let run = client.feature(control::features::Request::Run(request));
                let id = match run { control::features::Admission::Submitted { id, generation } => {
                    assert_eq!(generation, ready.features.generation); id }, other => panic!("{other:?}") };
                if !started { original = id; }
                loop {
                    let snapshot = client.snapshot();
                    if let Some(r) = snapshot.features.results.iter().find(|r| r.id == id && r.phase.as_deref() == Some("completed")) {
                        let Some(control::features::Response::Run(reply)) = &r.reply else { panic!("{r:?}") };
                        let evidence = reply.run.as_ref().unwrap(); assert_eq!(evidence.invocation_request_id, original);
                        assert_eq!(evidence.initiation_status, if started { "started" } else { "pending" }); break;
                    }
                    assert!(Instant::now() < deadline); thread::sleep(Duration::from_millis(10));
                }
            }
        }
    }
    assert_eq!(client.snapshot().results.len(), 1);
    assert_eq!(client.snapshot().results[0].state, "rejected");
    client.observe().unwrap();
    while client.snapshot().features.brief.is_some() {
        assert!(Instant::now() < deadline); thread::sleep(Duration::from_millis(10));
    }
    let stage = || control::features::Request::Brief(control::brief::Request::Stage { api_version:1, body:"unsupported".into() });
    assert!(matches!(client.feature(stage()), control::features::Admission::NotSent { .. }));
    client.command("/status".into()).unwrap();
    if observation_failure {
        client.observe().unwrap();
        while client.snapshot().observation_failure.is_none() {
            assert!(Instant::now() < deadline); thread::sleep(Duration::from_millis(10));
        }
        let snapshot = client.snapshot();
        assert_eq!(snapshot.state, "ready");
        assert!(snapshot.observation.is_some() && !snapshot.observation_current);
        assert!(snapshot.detail.is_none());
        let control::features::Admission::Submitted { id, .. } = client.command("/live-after-observe-failure".into()).unwrap()
            else { panic!("Healthy connection rejected command delivery") };
        while !client.snapshot().results.iter().any(|r| r.id == id && r.state == "accepted") {
            assert!(Instant::now() < deadline); thread::sleep(Duration::from_millis(10));
        }
        client.command("/status".into()).unwrap();
    }
    while client.snapshot().state != "disconnected" && Instant::now() < deadline { thread::sleep(Duration::from_millis(10)); }
    assert_eq!(client.snapshot().state, "disconnected");
    assert_eq!(client.snapshot().features.generation, ready.features.generation);
    if observation_failure {
        let snapshot = client.snapshot();
        let failure = snapshot.observation_failure.unwrap();
        assert_eq!(failure.status, "failure");
        assert_eq!(failure.phase.as_deref(), Some("completed"));
        assert_eq!(failure.code.as_deref(), Some("DISPATCH_FAILED"));
        assert!(!snapshot.detail.unwrap().contains("DISPATCH_FAILED"));
        assert!(!serde_json::to_string(&client.snapshot()).unwrap().contains("private fixture diagnostic"));
    } else { assert!(client.snapshot().observation_failure.is_none()); }
    assert_eq!(client.snapshot().results.last().unwrap().state, "outcome-unknown");
    assert!(matches!(client.command("/status".into()).unwrap(), control::features::Admission::NotSent { .. }));
    assert!(matches!(client.feature(stage()), control::features::Admission::NotSent { .. }));
    client.close(); job.terminate().unwrap(); child.wait().unwrap(); drop(pair.master);
    assert_eq!(client.image_read(&images[0].image_id).err().unwrap().state, "unavailable");
    let terminal = String::from_utf8_lossy(&output.join().unwrap()).into_owned();
    assert!(!terminal.contains(&private_key), "Private launch key reached terminal output");
    assert!(!terminal.contains("Traceback"), "{terminal}");
    std::fs::remove_dir_all(&fixture).unwrap();
}
