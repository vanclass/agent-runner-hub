"""Run the capacity-recovery contract fixture on Hub-owned Local Control pipes."""
import json
import os
import sys
from contextlib import nullcontext
from dataclasses import replace
from pathlib import Path
from queue import Empty, Queue
import time
import traceback
from unittest.mock import patch

from runner.cli import build_parser
from runner.session.local_control.launch import local_control_launch
from runner.state import save_json
from tests.support import (account_fixtures, app_server_fixtures, interactive_fakes,
                           lifecycle_fixtures, runner_inputs, wg2_recovery_fixtures)
from tests.task_workload_recovery_contract import TaskWorkloadRecoveryContractTests

LIMIT = "You've hit your usage limit. Try again later."


def fresh(case, root, session):
    def exhausted(thread, number):
        case._materialize_report_lifecycle(root, runner, state)
        return [{"type": "thread.started", "thread_id": thread}, {"type": "turn.started"},
                {"type": "turn.failed", "error": {"message": LIMIT}}]

    inputs = runner_inputs.make_inputs
    with patch.object(runner_inputs, "make_inputs", lambda root, **kw: inputs(root, session_id=session)):
        runner, target, _, _ = lifecycle_fixtures.make_working_runner(
            case, root, turn_events_factory=exhausted, failed_turn_completed_native_payload=True)
    import subprocess
    subprocess.run(["git", "config", "core.longpaths", "true"], cwd=root, check=True)
    state = lifecycle_fixtures.make_state(root / "worktree", session_id=session)
    lifecycle_fixtures.prepare_fixture_state(runner, state)
    lifecycle_fixtures.ensure_configuration_model_pair(runner, state)
    return runner, state, target


def successor(case, root, session, retained):
    runner = case._runner(root, session)
    del runner._worktree_content_snapshot
    state = case._bound_recovery_state(runner)
    plan = wg2_recovery_fixtures.Wg2RecoveryFaultPlan(runner, ["settled"])
    plan.initial_fault_pending = False
    plan.histories[retained["thread"]] = [
        {"id": retained["turn"], "status": "failed", "error": {"message": LIMIT}}]
    wg2_recovery_fixtures.install_manager(runner, plan, app_server_fixtures.fixture_runtime_selection())

    def complete(*args):
        tree = Path(state.task.task_start_commands.worktree_path)
        assert tree.resolve().is_relative_to(root)
        report = tree / state.task.task_start_commands.report_path
        text = report.read_text(encoding="utf-8")
        for field in ("TASK_TITLE_KR", "SUMMARY_KR", "TASK_TITLE", "SUMMARY", "WORK_PLAN",
                      "WORK_SUMMARY", "VALIDATION_EVIDENCE", "USER_VERIFICATION_MESSAGE"):
            value = "작업 복구 검증" if field.endswith("_KR") else "Verify capacity recovery"
            text = text.replace("TASK_START_FILL_" + field, value)
        report.write_bytes(text.encode("utf-8"))
        (tree / ".runner-scm-fixture").write_bytes(b"completed after capacity renewal\n")

    runner._scripted_task_app_server_turn_effect = complete
    return runner, state, None


def availability(case, root, session, *, mixed=False, project=None, unset=False):
    inputs = runner_inputs.make_inputs
    from tests.support import model_fixtures, recovery_scope_fixtures
    catalog_entry = model_fixtures.catalog_entry

    def extended(*args, **kwargs):
        entry = catalog_entry(*args, **kwargs)
        efforts = (*entry.supported_reasoning_entries, replace(entry.supported_reasoning_entries[-1], effort="xhigh"))
        return replace(entry, supported_reasoning_entries=efforts)

    case.enterContext(patch.object(model_fixtures, "catalog_entry", extended))

    def fixture_inputs(root, **kw):
        configured = inputs(root, session_id=session)
        return replace(configured, hub_presentation=True) if mixed else configured

    with patch.object(runner_inputs, "make_inputs", fixture_inputs):
        runner, target, _, _ = lifecycle_fixtures.make_working_runner(case, root, validation_results=[0])
    recovery_scope_fixtures.register_projects(runner._state_store.storage, "alpha", "beta")
    missing = root / "missing-direct-root"
    from tests.support.runner_state_fixtures import build_runner_state
    state = build_runner_state(session_id=session, repo_root=str(root), status="interactive_ready",
        lifecycle_state="INTERACTIVE_READY", run_mode="task-run", target_binding_state="unset" if unset else "bound",
        target={} if unset else {"owner": "Project", "project": project} if project else
               {"owner": "Workspace", "project": "agent-workspace"}, codex_profile_name="bailesx",
        codex_home=str(root / "local/profiles/codex/accounts/bailesx"), model="gpt-5.4-mini",
        reasoning_effort="high", service_tier="default")
    runner._session_pipeline.update_configuration(state, direct_working_path=str(missing))
    lifecycle_fixtures.prepare_fixture_state(runner, state)
    runner.session_ownership.claim()
    case.addCleanup(runner.session_ownership.release)
    return runner, state, target


def direct_consent(case, runner, state, root):
    from runner.agents.codex.evidence import CodexExecRunEvidence
    from runner.state import ExecRunRecord
    from tests.test_local_control_interaction import LocalControlInteractionTests

    from runner.agents.codex.state import codex_target_session_envelope

    profiles = runner._agent_provider.profiles
    for name in ("bailesx", "next"):
        (profiles.root(root) / name).mkdir(parents=True, exist_ok=True)
    runner._resolve_agent_profile = lambda state, **_kw: profiles.resolve(root, state.agent.profile.profile_name)
    runner._refresh_account_snapshot_after_action(state, action="add")
    runner._session_pipeline.update_target(state, agent_session=codex_target_session_envelope(thread_id="retained"))
    runner._session_pipeline.update_configuration(state, run_mode="direct-run", direct_working_path=str(root))
    runner._persist_runner_state(state)
    runner._post_run_queue.accept(state)
    lifecycle_fixtures.attach_exec_run(runner, state, ExecRunRecord(
        exec_run_id="active", session_id=state.identity.session_id, workflow_kind="direct",
        state="running", per_turn_process_owned=False,
        agent_evidence=runner._agent_provider.evidence.exec_run_envelope(
            CodexExecRunEvidence(model="gpt-5.4-mini", reasoning_effort="high", service_tier="default"))))
    runner._persist_runner_state(state)
    case.enterContext(patch.object(runner._direct_conversation_coordinator, "active_turn_alive", return_value=True))
    return case.enterContext(LocalControlInteractionTests().backend(False))


def supervise(case, runner, state):
    from runner.errors import RunnerError
    from runner.interactive.failure_boundary import (
        InteractiveDisposition, InteractiveFailureBoundaryOutput, InteractiveFailurePreparation,
        InteractiveRunnerErrorProjection,
    )
    from tests.test_task_detach_settlement import TaskDetachSettlementTests
    disposition = InteractiveDisposition.RECOVERY_REQUIRED
    runner._interactive_controller._apply_recovery_required_disposition(
        InteractiveFailureBoundaryOutput(result={"status": "FAILURE"},
            operation="apply_recovery_required", disposition=disposition),
        InteractiveFailurePreparation(projection=InteractiveRunnerErrorProjection(
            error=RunnerError(failure_code="RECOVERY_REQUIRED_TEST", step="interactive",
                              operation="apply_recovery_required"),
            state=state, exec_run_relay=None, accepted_task_failure=True, disposition=disposition)))
    dispatch = runner._local_task_detach
    def interrupt_once(current, relay, expected):
        if expected is None:
            return dispatch(current, relay, expected)
        runner._local_task_detach = dispatch
        with TaskDetachSettlementTests._fault(runner._recoverable_task_detach_coordinator, runner,
                                               runner._active_task_workload_store, "claim_after"):
            return dispatch(current, relay, expected)
    case.enterContext(patch.object(runner, "_local_task_detach", interrupt_once))


def seed_recovery_history(runner, state, coverage):
    from runner.presentation.event_contract import EventOutputChannel, EventPresentation
    from runner.presentation.output_queue import OutputPublicationQueue
    from runner.presentation.terminal_history import RecordingScope, TerminalHistory
    from runner.recovery.replay import source_for_recovered_state

    source = source_for_recovered_state(runner._state_store.storage, state)
    queue = OutputPublicationQueue()
    from runner.presentation.presentation_journal import JOURNAL_NAME, record_instruction
    runner.console.terminal_history.retire()
    seed = source.root / "fixture"
    seed.mkdir()
    workload = state.references.active_task_workload_id
    binding = dict(source.owner, task_workload_id=workload)
    history = queue.terminal_history = TerminalHistory()
    history.bind(RecordingScope(state.identity.session_id, seed / "terminal_history.txt",
        seed / JOURNAL_NAME, tuple(source.owner.items()), tuple(binding.items())))
    record_instruction(seed / JOURNAL_NAME, source.owner, binding, state.task.instruction_text,
        source="task_input", key=f"task_input:{workload}:submitted")
    for i in range(885):
        start, stop = i * 2396 // 885, (i + 1) * 2396 // 885
        body = "\n".join(f"Record {n:04d}  " + "history " * 5 + ("end!" if n < 971 else "end") for n in range(start, stop))
        queue.append_event(EventPresentation(body, EventOutputChannel.RAW,
            styled_fragments=(("class:presentation-success", body),)))
    queue.acknowledge_publication(queue.prepare_publication(max_records=885, max_bytes=137543))
    if coverage == "incomplete":
        history.note("coverage_gap", {"reason": "interrupted_capture"})
    history.retire()
    for name in ("terminal_history.txt", JOURNAL_NAME):
        (seed / name).replace(source.root / name)
    seed.rmdir()


def run(args, installation, signals, case):
    session = args.session_id
    assert Path(args.repo_root).resolve() == installation and args.command == "run"
    toolchain = json.loads((signals / "toolchain.json").read_bytes())
    os.environ.update(GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1", GIT_ALLOW_PROTOCOL="file",
                      GIT_TERMINAL_PROMPT="0", PATH=str(Path(toolchain["git"]).parent) + os.pathsep + os.environ["PATH"])
    restart = (signals / "restart").exists()
    coverage = next((kind for kind in ("incomplete", "observed") if (signals / kind).exists()), None)
    cold_task = (signals / "cold-task").exists()
    retained = json.loads((signals / "waiting.json").read_bytes()) if restart else None
    root = installation / "children" / (retained["session"] if restart else session)
    root.mkdir(parents=True, exist_ok=True)
    if (signals / "design-advisor").is_file():
        from tests.support import design_advisor
        design_advisor.install(root)
    probe = (signals / "availability").is_file()
    continuity = probe and (signals / "continuity").is_file()
    resubmission = (signals / "resubmission").exists()
    create = availability if probe else fresh
    incident = (signals / "incident").exists()
    supervised = (signals / "supervised").exists()
    if supervised:
        runner = case._runner(root, session)
        with patch.object(runner, "_release_task_workload_recoverable") as departure:
            case._incomplete_workload(runner, root, lifecycle_state="VALIDATING",
                                      delivery_state="terminal_accepted", validator_passed=True)
        state = departure.call_args.args[0]
        assert state.validation.validator_status == "passed"
        target = None
        runner.session_ownership.claim()
        case.addCleanup(runner.session_ownership.release)
        case.addCleanup(runner.shutdown_interactive_startup)
    elif incident and restart:
        runner = case._runner(root, session)
        del runner._worktree_content_snapshot
        state = case._bound_recovery_state(runner)
        target = None
    elif probe and (signals / "destination-project").is_file():
        runner, state, target = availability(case, root, session, project="alpha")
        if (signals / "unreadable-target").is_file():
            from runner.session.local_control.session_config import SessionConfigAPI
            apply_config = SessionConfigAPI._apply

            def unreadable(self, *args, **kwargs):
                response = apply_config(self, *args, **kwargs)
                for item in response.get("results", ()):
                    if item.get("committed", {}).get("target") == "workspace":
                        item["committed"]["target"] = False
                return response

            case.enterContext(patch.object(SessionConfigAPI, "_apply", unreadable))
    elif resubmission:
        runner, state, target = availability(case, root, session, unset=True)
    elif probe and (signals / "mixed").is_file():
        runner, state, target = availability(case, root, session, mixed=args.hub_presentation)
    elif coverage and restart:
        inputs = runner_inputs.make_inputs
        with patch.object(runner_inputs, "make_inputs", lambda *a, **kw:
                          replace(inputs(*a, **kw), hub_presentation=args.hub_presentation)):
            runner, state, target = successor(case, root, session, retained)
    else:
        runner, state, target = (successor(case, root, session, retained) if restart else create(case, root, session))
    cleanup_failure = (signals / "cleanup-failure").exists()
    if cold_task or cleanup_failure:
        runner.console.stdout = sys.stdout
    if cleanup_failure:
        runner.console.stderr = sys.stderr
        from runner.errors import RunnerError

        failure = RunnerError("BROWSER_CLEANUP_UNCONFIRMED", "browser_execution",
            "observe_chrome_window_return", actual_result="WINDOW_RETURN_UNVERIFIED",
            recommended_next_action="Inspect the retained window receipt before retrying.",
            retryable=True, details=dict(window_return_code="WINDOW_RETURN_UNVERIFIED",
                cleanup_verified=False, assignment_retained=True, receipt="retained.window.json",
                secondary_diagnostics=[dict(child_code="WINDOW_RETURN_UNVERIFIED")]))
        # Keep cleanup unproven at the accepted Task boundary. Current Runner can
        # otherwise settle a retained browser return as an ordinary suspension.
        case.enterContext(patch.object(runner, "_release_browser_workload", side_effect=failure))
        case.enterContext(patch.object(runner._task_pipeline, "_cleanup_attempt_already_failed",
                                      side_effect=lambda error: error is failure))
    preparation_failure = (signals / "preparation-failure").is_file()
    if preparation_failure:
        from runner.errors import RunnerError
        from runner.session.target import selected_target_spec

        def prepare(*args, **kwargs):
            return runner._bind_fresh_task_workload(state, selected_target_spec(state.target))

        failure = RunnerError("TASK_SCM_SSH_PRIVATE_KEY_MISSING", "run_start_scm_admission",
                              "synchronize_configured_source")
        case.enterContext(patch.object(runner._task_pipeline, "_run_fresh_transaction", side_effect=prepare))
        case.enterContext(patch("runner.runtime.run_start_scm.synchronize_run_source", side_effect=failure))
        allocate = case.enterContext(patch("runner.task.workload_store.TaskWorkloadStore.allocate_identity",
                                           side_effect=AssertionError("Unexpected allocation")))
    controller = runner._interactive_controller
    controller.retain_context(state, None, target)
    consent = probe and (signals / "consent").is_file()
    requests = Queue()
    if consent:
        backend = direct_consent(case, runner, state, root)
    elif (signals / "adoption").exists():
        from tests.test_local_control_interaction import LocalControlInteractionTests
        backend = case.enterContext(LocalControlInteractionTests().backend(False))
        publish_control = backend.publish_control_request

        def route(self, item):
            if getattr(getattr(item, "feature_request", None), "feature", None) == "interaction":
                return publish_control(item)
            requests.put(item)
            return True

        case.enterContext(patch.object(type(backend), "publish_control_request", route))
    else:
        backend = interactive_fakes.FakeInteractiveBackend()
        backend.selection_navigation = nullcontext
        backend.ingest_active_operation_stage_diagnostic = lambda *args: None
        backend.publish_control_request = lambda item: requests.put(item) or True
    controller.backend = backend
    if supervised:
        supervise(case, runner, state)
    supervisor = runner._auto_resume_supervisor
    reset = int(time.time()) + 60
    renewed = signals / "renew"
    exhausted = replace(account_fixtures.available_account_result(),
        account_rate_limit_capacity=account_fixtures.capacity_snapshot(weekly_remaining="0",
            weekly_reset_evidence=account_fixtures.rate_limit_reset_evidence("verified", reset)))

    def wait(cancel, timeout):
        while not cancel.wait(0.05):
            if renewed.exists():
                return False
        return True

    supervisor._dependencies = replace(supervisor._dependencies,
        wall_clock=lambda: reset + 1 if renewed.exists() else reset - 60, wait_for_cancellation=wait)
    runner._read_account_status_for_profile = lambda *a, **kw: (
        account_fixtures.available_account_result() if renewed.exists() else exhausted)
    transport = runner._task_run_task_end_owner._notification._transport
    transport.send = lambda *a, **kw: {"telegram_final_state": "SKIPPED", "attempted_send": False, "attempt_count": 0}
    started = False
    if coverage and restart:
        from tests.test_recovery_replay import MainBufferTerminalSurface, _control
        from runner.platform.terminal import CURRENT_TERMINAL_PLATFORM
        surface = MainBufferTerminalSurface(output=sys.stdout, terminal_control_owner=_control(),
            hub_presentation=True, geometry_probe=lambda: CURRENT_TERMINAL_PLATFORM.exclusive_console_size(sys.stdout))
        case.addCleanup(surface.close)
        runner.console.set_output_sink(surface)
        surface.output_queue.terminal_history = runner.console.terminal_history
        backend.terminal_geometry_control = surface.terminal_geometry_control
        surface.start()
        assert surface.wait_until_first_render()
    with local_control_launch(args) as channel:
        if coverage and restart:
            send_reply = channel._send

            def observe_reply(message):
                if "recovery_status" in message:
                    # Model a slower control reply while ConPTY drains independently.
                    if coverage == "incomplete":
                        time.sleep(5)
                    save_json(signals / "receipt.json", {key: message.get(key) for key in
                        ("recovery_status", "historical_replay", "automatic_work_started")})
                return send_reply(message)

            case.enterContext(patch.object(channel, "_send", observe_reply))
        if probe:
            runner._read_account_status_for_profile = lambda *a, **kw: account_fixtures.available_account_result()
            # Delay only the scripted peer's response. Runner owns Turn start, live control and release.
            lease = lifecycle_fixtures._ScriptedTaskAppServerLease
            receive = lease.next_notification
            activity_probe = (signals / "activity").is_file()
            control_fault = (signals / "control-fault").is_file()
            if incident:
                # The next recovery.current read can retire the native feature result.
                send_recovery = channel._send

                def capture_recovery(message):
                    send_recovery(message)
                    if "recovery_status" in message:
                        receipt = {key: message.get(key) for key in
                                   ("request_id", "reference", "recovery_status", "code", "historical_replay")}
                        path = signals / "recovery.json"
                        assert not path.exists(), "Unexpected repeated recovery"
                        locations = runner._storage.observe_task_workload_locations()
                        save_json(path, dict(receipt, session=session, predecessor=root.name,
                                             inventory=[item.identity for item in locations.locations]))

                case.enterContext(patch.object(channel, "_send", capture_recovery))
            if control_fault:
                send = channel._send
                def inject(message):
                    fault = signals / ("malform-" + session)
                    if message.get("phase") == "completed" and "observation" in message and fault.exists():
                        fault.unlink()
                        message = dict(message, observation={"invalid": True})
                    send(message)
                case.enterContext(patch.object(channel, "_send", inject))
            if activity_probe or consent:
                take = runner._local_events.take
                def record_event():
                    packet = take()
                    if packet:
                        event = json.loads(packet)
                        if event["event_type"] == "work.changed" and (signals / "live-output").exists():
                            work = event["payload"]["work"]
                            if work["terminal"]:
                                os.write(1, f"Task result {work['outcome']}\r\n".encode())
                        if cleanup_failure and event["event_type"] == "work.changed":
                            with (signals / (session + ".work")).open("a", encoding="utf-8") as out:
                                print(json.dumps(event["payload"]["work"]), file=out)
                        if event["event_type"] == "runner.observation.changed":
                            sample = event["payload"]["observation"]
                            with (signals / (session + ".jsonl")).open("a", encoding="utf-8") as out:
                                print(json.dumps(dict(sequence=event["sequence"], activity=sample.get("activity"),
                                    workload=state.references.active_task_workload_id,
                                    execution=state.execution.active_exec_run_id)), file=out)
                    return packet
                case.enterContext(patch.object(runner._local_events, "take", record_event))
            if activity_probe:
                # Hold only the scripted provider completion. Runner sends turn/interrupt.
                publish = lease._publish_terminal
                def hold(peer, thread, turn, status, error):
                    if status == "completed":
                        peer.held_completion = (thread, turn, status, error)
                    else:
                        peer.held_completion = None
                        publish(peer, thread, turn, status, error)
                case.enterContext(patch.object(lease, "_publish_terminal", hold))
            def delayed(peer, **kwargs):
                nonlocal started
                if activity_probe:
                    if resubmission and peer.turn_writes and not (signals / "images.json").exists():
                        images = [Path(item["path"]) for item in peer.turn_writes[-1]["input"]
                                  if item["type"] == "localImage"]
                        save_json(signals / "images.json", dict(
                            images=[image.read_bytes() == (signals / "registration.png").read_bytes() for image in images]))
                    if getattr(peer, "held_completion", None):
                        if control_fault:
                            close = signals / ("close-" + session)
                            if close.exists():
                                close.unlink()
                                channel.close()
                            marker = signals / ("output-" + session)
                            if marker.exists():
                                token = marker.read_text(encoding="ascii")
                                marker.unlink()
                                if token == "animate":
                                    for frame in range(10):
                                        os.write(1, f"\rWorking {frame}".encode())
                                        time.sleep(0.1)
                                    os.write(1, b"\r\n")
                                os.write(1, f"Probe {os.getpid()} {token}\r\n".encode())
                        if (channel.closed and not control_fault) or (signals / "release").exists():
                            publish(peer, *peer.held_completion)
                            peer.held_completion = None
                        else:
                            try:
                                request = requests.get_nowait()
                            except Empty:
                                pass
                            else:
                                controller._consume_live_input_request(request)
                    return receive(peer, **kwargs)
                if not started:
                    started = True
                    deadline = time.monotonic() + (120 if continuity else 35)
                    step = 0
                    while not channel.closed and (remaining := deadline - time.monotonic()) > 0:
                        try:
                            request = requests.get(timeout=min(0.25, remaining) if continuity else remaining)
                        except Empty:
                            if not continuity or (signals / "release").exists():
                                break
                            step += 1
                            os.write(1, f"Controlled step {step:04d}\n".encode())
                            (signals / "progress").write_text(str(step), encoding="ascii")
                            continue
                        controller._consume_live_input_request(request)
                return receive(peer, **kwargs)
            case.enterContext(patch.object(lease, "next_notification", delayed))
        restart_pages = (signals / "restart-pages").exists()
        if continuity or restart_pages or cold_task:
            import ctypes
            kernel = ctypes.windll.kernel32
            output = kernel.GetStdHandle(-11)
            flags = ctypes.c_ulong()
            if kernel.GetConsoleMode(output, ctypes.byref(flags)):
                kernel.SetConsoleMode(output, flags.value | 4)
            print("\033[?2004hControlled Runner ready", flush=True)
        def hold_with_control(entered, release):
            (signals / entered).touch()
            deadline = time.monotonic() + 60
            while not (signals / release).exists():
                if time.monotonic() > deadline or channel.closed:
                    raise TimeoutError(release)
                try:
                    request = requests.get(timeout=0.05)
                except Empty:
                    continue
                controller._consume_live_input_request(request)

        if incident and not restart:
            preparation = runner._task_preparation_coordinator
            checkpoint = preparation.checkpoint
            cancel = preparation.request_cancellation

            def interrupt(**kwargs):
                decision = cancel(**kwargs)
                if decision.accepted:
                    (signals / "cancelled").touch()
                return decision

            def held_checkpoint(attempt, stage, **kwargs):
                # Discovery requires a materialized Task worktree. Stop before any model delivery.
                if stage != "after_context_manifest":
                    return checkpoint(attempt, stage, **kwargs)
                hold_with_control("prepared", "cancelled")
                return checkpoint(attempt, stage, **kwargs)

            case.enterContext(patch.object(preparation, "checkpoint", held_checkpoint))
            case.enterContext(patch.object(preparation, "request_cancellation", interrupt))
        routing = not restart and (signals / "routing").exists()
        pages = routing or (signals / "pages").exists()
        if resubmission:
            from runner.references.model import PendingReferences
            consume = PendingReferences.consume

            def observe_consumption(pending, snapshot):
                consume(pending, snapshot)
                if snapshot.references:
                    save_json(signals / "consumed.json", dict(
                        consumed=[item.reference_id for item in snapshot.references],
                        remaining=[item.reference_id for item in pending.references]))

            case.enterContext(patch.object(PendingReferences, "consume", observe_consumption))
        if routing:
            bind_work = runner._bind_fresh_task_workload

            def held_binding(*args, **kwargs):
                hold_with_control("binding", "bind")
                return bind_work(*args, **kwargs)

            case.enterContext(patch.object(runner, "_bind_fresh_task_workload", held_binding))
        cold = (signals / "cold").exists()
        if cold:
            from runner import page_history_fixture
            runner._commit_startup_runtime_snapshot(state)
            runner._commit_runner_state(state)
            page_history_fixture.connect(runner, signals, case)
        runner.attach_local_control(channel)
        pending_history = None
        try:
            while not channel.closed:
                if cold and (signals / session).exists():
                    cold = False
                    pending_history = page_history_fixture.publish(runner, case, (signals / session).read_text(encoding="ascii"))
                if pending_history is not None and (signals / (session + ".observed")).exists():
                    evidence = runner._local_work_evidence
                    with evidence._lock:
                        evidence._change(pending_history, terminal=True, state="succeeded", outcome="succeeded")
                    pending_history = None
                if pages and (signals / session).exists():
                    pages = False
                    page_fixture(runner, case, signals)
                if getattr(runner, "page_console", None) and (signals / "evict").exists() and not getattr(runner, "evicted", False):
                    runner.evicted = True
                    runner.page_console.raw_output("\n".join(f"scroll {i}" for i in range(200)))
                for phase in ("visible_progress", "progress"):
                    if not (signals / phase).exists() or getattr(runner, phase + "_sent", False):
                        continue
                    setattr(runner, phase + "_sent", True)
                    for step in range(12):
                        sys.stdout.write(f"\r\x1b[2K{phase} step {step}")
                        sys.stdout.flush()
                        time.sleep(0.07)
                    sys.stdout.write("\r\n")
                    sys.stdout.flush()
                if (signals / "more").exists() and getattr(runner, "page_console", None):
                    runner.page_console.raw_output("continued seven")
                    runner.page_console = None
                if (signals / "next-page").exists() and getattr(runner, "next_page", None):
                    runner.next_page()
                    runner.next_page = None
                if consent:
                    if not backend.input_pump.poll_control():
                        time.sleep(0.05)
                    continue
                try:
                    request = requests.get(timeout=0.05)
                except Empty:
                    request = None
                if request:
                    if cleanup_failure:
                        try:
                            controller._consume_live_input_request(request)
                        except RunnerError as error:
                            if error is not failure:
                                raise
                            output, preparation = controller._handle_runner_error(error)
                            controller._apply_recovery_required_disposition(output, preparation)
                            state = controller.state
                    elif preparation_failure:
                        try:
                            controller._consume_live_input_request(request)
                        except RunnerError as error:
                            if error is not failure:
                                raise
                            allocate.assert_not_called()
                            runner._route_interactive_runner_error_outcome(error, state)
                            (signals / session).touch()
                    else:
                        controller._consume_live_input_request(request)
                if probe:
                    if incident and state.references.active_task_workload_id and state.lifecycle.lifecycle_state == "TASK_SUSPENDED":
                        path = signals / ("recovered.json" if restart else "waiting.json")
                        if not path.exists():
                            save_json(path, dict(session=session, workload=state.references.active_task_workload_id,
                                                 executions=list(state.execution.exec_run_ids)))
                    if continuity and started and (signals / "release").exists() and not (signals / "completed.json").exists():
                        for work in runner._local_work_evidence.discover(0, 100)["works"]:
                            if work["terminal"]:
                                save_json(signals / "completed.json", {"event": work["event_id"],
                                          "observation": work["observation_id"], "outcome": work["outcome"]})
                    continue
                if not started and not restart and (signals / session).exists():
                    started = True
                    with runner._local_work_evidence.terminal_instruction("task-run"):
                        outcome = lifecycle_fixtures.run_prompt_task(
                            runner, target.raw_block + "\n\n" + target.instruction_text, state, None, target=target)
                    assert outcome["waiting"], outcome
                    execution = runner._exec_run_store.require(state.recovery.suspension.prior_exec_run_id)
                    evidence = case._exec_evidence(execution)
                    retained = {"session": session, "thread": evidence.thread_id, "turn": evidence.app_server_turn_id}
                if restart and not started and state.references.active_task_workload_id:
                    started = True
                    assert state.references.active_task_workload_id == retained["workload"]
                    store = runner._active_task_workload_store
                    with patch.object(runner, "_run_target_scm_selection", return_value="reset_time"):
                        outcome = runner.dispatch_user_input("/auto-resume", state)
                    assert outcome["status"] == "SUCCESS", outcome
                if started and supervisor.snapshot().phase == "weekly_reset_waiting":
                    path = signals / ("recovered.json" if restart else "waiting.json")
                    if not path.exists():
                        work, = runner._local_work_evidence.discover(0, 100)["works"]
                        assert work["state"] == "suspended" and work["outcome"] == "pending"
                        if coverage and not restart:
                            seed_recovery_history(runner, state, coverage)
                        elif cold_task and not restart:
                            from runner.recovery.replay import source_for_recovered_state
                            source = source_for_recovered_state(runner._state_store.storage, state)
                            body = "Execution output\n" + LIMIT + "\nSuspended until capacity resets.\n"
                            (source.root / "terminal_history.txt").write_text(body, encoding="utf-8")
                            print(body, flush=True)
                        if restart_pages:
                            from tests.test_recovery_replay import MainBufferTerminalSurface, RecordingScope, _control
                            surface = MainBufferTerminalSurface(output=sys.stdout, terminal_control_owner=_control(),
                                                                hub_presentation=True)
                            case.addCleanup(surface.close)
                            console = runner.console
                            console.set_output_sink(surface)
                            history = console.terminal_history
                            surface.output_queue.terminal_history = history
                            history.begin()
                            owner = dict(run_mode="task-run", repository_namespace=state.references.active_task_repository_namespace,
                                         task_number=str(state.references.active_task_number))
                            history.bind(RecordingScope("session", Path("unused"), owner=tuple(owner.items()),
                                                        binding=(("task_workload_id", work["work_id"]["id"]),), record_plain=False))
                            if restart:
                                console.raw_output("Recovery active. Waiting for capacity.")
                            else:
                                console.raw_output("Execution output\n" + "\n".join(f"Step {i}" for i in range(80))
                                                   + "\n" + LIMIT + "\nSuspended until capacity resets.")
                            surface.start()
                            assert surface.wait_until_first_render()
                        save_json(path, {**retained, "session": session, "workload": work["work_id"]["id"],
                                        "observation": work["observation_id"], "start": work["started_event_id"],
                                        "phase": supervisor.snapshot().phase})
                if restart and started and renewed.exists() and not (signals / "published.json").exists():
                    work, = runner._local_work_evidence.discover(0, 100)["works"]
                    if work["terminal"]:
                        revision = store.load().task.scm.publication_receipt["published_revision"]
                        assert work["result"]["published_revision"] == revision and work["outcome"] == "succeeded"
                        save_json(signals / "published.json", {"revision": revision, "event": work["event_id"],
                                                              "workload": work["work_id"]["id"]})
        finally:
            supervisor.stop_and_join("fixture_cleanup")


def publish_mixed(runner, encoded, signals):
    import base64
    from runner.presentation.presentation_batch import PresentationContent
    from runner.presentation.realtime_pipeline import agent_message

    def publish(content, body, sequence):
        batch = agent_message(content.execution_id, body)
        append, = batch.history_appends
        if content.content_id == "final":
            # Match the two terminal line breaks in the delayed Chromium case.
            # Keep the semantic fragments unchanged and commit both breaks.
            from runner.presentation.frame import FrameSpan
            *prefix, last = append.frame.blocks
            assert last.text.endswith("\n")
            last = replace(last, text=last.text + "\n", spans=(*last.spans, FrameSpan("", "\n")))
            append = replace(append, frame=replace(append.frame, blocks=(*prefix, last)))
        publication = replace(append, content=content, sequence=sequence)
        runner.console.emit_presentation_batch(replace(batch, history_appends=(publication,)))

    markdown = "# Results\n\n**Verified** samples\n\n| Sample | Count |\n| --- | --- |\n| Red | 2 |\n\n"
    outputs = []
    observe = runner._generated_images.observer(runtime_version="fixture", instance_id="fixture", launch_generation=1)
    for index, name in enumerate(("Sol", "Mira", "Luna"), 1):
        path = (signals / f"character {index}.png").resolve()
        path.write_bytes(base64.b64decode(encoded))
        item = dict(type="imageGeneration", id=f"sample-{index}", status="completed", result=encoded,
                    savedPath=str(path))
        params = dict(threadId="thread", turnId="turn", completedAtMs=index, item=item)
        image_id = observe(dict(method="item/completed", params=params), index)
        assert image_id
        outputs.append(image_id)
        markdown += (f"## {name}\n\n![{name}](<{path.as_posix()}>)\n\n"
                     f"> 캐릭터 {index} 🌟\n\n| Ability | Score |\n| --- | --- |\n| Speed | {index} |\n\n")
    markdown += "\n".join(f"- result {n}" for n in range(60))
    from runner.presentation.reference_context import origin
    ordinary = signals / "ordinary-references.md"
    if ordinary.is_file():
        markdown += "\n\n" + ordinary.read_text(encoding="utf-8")
    references = observe.references("thread", "turn", markdown)
    assert [ref.image_id for ref in references] == outputs
    publish(PresentationContent("agent_message", "summary", "task-7", "turn", markdown, references,
                                reference_origin=origin(signals.resolve(), "task")), markdown, 0)
    for index, image_id in enumerate(reversed(outputs), 1):
        publish(PresentationContent("generated_image", image_id, "task-7", "turn"), f"Completed sample {index}", index)
    answer = (signals / "answer").read_text(encoding="utf-8")
    publish(PresentationContent("agent_message", "final", "task-7", "turn", answer), answer, 4)


def wait_for_signal(signals, entered, release):
    (signals / entered).touch()
    deadline = time.monotonic() + 60
    while not (signals / release).exists():
        if time.monotonic() > deadline:
            raise TimeoutError(release)
        time.sleep(0.05)


def page_fixture(runner, case, signals):
    import sys
    from types import SimpleNamespace as State
    coverage = (signals / "coverage").exists()
    mixed = (signals / "mixed").is_file()
    from runner.presentation.presentation_journal import JOURNAL_NAME
    from tests.test_recovery_replay import MainBufferTerminalSurface, RecordingScope, _control
    from runner.interactive.command_presentation import submitted_input_card_batch
    from runner.platform.terminal import CURRENT_TERMINAL_PLATFORM

    def geometry():
        return CURRENT_TERMINAL_PLATFORM.exclusive_console_size(sys.stdout)

    surface = MainBufferTerminalSurface(output=sys.stdout, terminal_control_owner=_control(), hub_presentation=True,
                                        geometry_probe=geometry if mixed else None)
    if mixed:
        assert runner.inputs.hub_presentation and geometry(), "Missing Hub presentation or exclusive console geometry"
        runner._interactive_controller.backend.terminal_geometry_control = surface.terminal_geometry_control
    case.addCleanup(surface.close)
    console = runner.console
    console.set_output_sink(surface)
    history = console.terminal_history
    surface.output_queue.terminal_history = history
    console.raw_output("ordinary prefix")
    evidence = runner._local_work_evidence
    routing = (signals / "routing").exists()
    if routing:
        write = surface._write_transaction

        def held_output(value, **options):
            if value and (signals / "stall").exists():
                wait_for_signal(signals, "stalled", "release")
                raise OSError("Controlled writer interruption")
            if value and (signals / "hold-output").exists() and not (signals / "writer-entered").exists():
                wait_for_signal(signals, "writer-entered", "publish-output")
            return write(value, **options)

        case.enterContext(patch.object(surface, "_write_transaction", held_output))
    for index in range(1, 3 if routing else 8):
        identity = f"task-{index}"
        history.begin()
        console.emit_presentation_batch(submitted_input_card_batch(f"card {index}"))
        owner = dict(run_mode="task-run", repository_namespace="fixture", task_number=str(index))
        binding = dict(task_workload_id=identity)
        kind = "task"
        if index in (1, 2):
            owner = dict(run_mode="direct-run" if index == 1 else "pure-direct-run",
                         session_id="session", direct_generation_id="generation")
            binding = dict(direct_turn_id=identity)
            kind = "direct_turn"
        elif index == 3:
            owner = dict(run_mode="issue-run", issue_run_id=identity)
            binding = {}
            kind = "issue"
        elif index == 4:
            owner = dict(run_mode="subagent-run", workload_name="role", role_id="issue_interpreter",
                         original_session_id="session", subagent_run_id=identity)
            binding = dict(invocation_id=identity)
            kind = "subagent_turn"
        def bind():
            if mixed and index == 7:
                # Live content needs journal-backed source ranges for placement.
                history.bind(RecordingScope("session", signals / "terminal_history.txt", signals / JOURNAL_NAME,
                                            tuple(owner.items()), tuple(binding.items()), record_plain=False))
                return
            history.bind(RecordingScope("session", Path("unused"), owner=tuple(owner.items()),
                                        binding=tuple(binding.items()), record_plain=False))
        bind()
        if index in (1, 2):
            console.raw_output("first turn")
            binding["direct_followup_id"] = "later"
            bind()
        if index == 5:
            console.raw_output("before interruption")
            console.emit_completion_boundary("interrupted", "1s")
            history.retire()
            with evidence._lock:
                prior = evidence._restore(kind, identity, owner["run_mode"])
                evidence._started(prior, "prior", kind)
                evidence._change(prior, terminal=True, state="interrupted", outcome="interrupted")
            bind()
        console.raw_output(f"body {index}")
        with evidence._lock:
            entry = evidence._restore(kind, identity, owner["run_mode"])
            if index == 4:
                entry.work_id.update(role_id=owner["role_id"], original_session_id="session", workload_name="role")
            if coverage and index == 6:
                evidence.runner_state(State(identity=State(session_id=evidence.session_id), session=State(post_run=None),
                    references=State(active_task_workload_id=identity, active_issue_run_id=""),
                    lifecycle=State(lifecycle_state="TASK_SUSPENDED"), task=State(scm=State(publication_receipt=None)),
                    recovery=State(suspension=State(status="active", resume_phase="PREPARATION",
                        reason="retryable_preparation_failure", failure_code="PREPARATION_FAILED"))))
            else:
                evidence._started(entry, identity, kind)
            if coverage and index == 3:
                evidence.issue_state(State(identity=State(issue_run_id=identity), persistence=State(state_revision=1),
                    role_execution=State(role_invocations=[]), lifecycle=State(status="finalized"),
                    stage_control=State(), work_group_collection=State(work_groups=[]),
                    terminal_metadata=State(terminal_reason="issue_run_partial")))
            elif coverage and index == 4:
                evidence.subagent_state(dict(invocation_id=identity, subagent_run_id=identity, role_id=owner["role_id"],
                    workload_path="role", original_session_id="session", session_state="result_rejected",
                    invocation_outcome="failed"))
            elif coverage and index == 5:
                evidence.event("task_termination_aborted", dict(session_id=evidence.session_id, task_workload_id=identity))
            elif index != 7 and not (coverage and index == 6):
                evidence._change(entry, terminal=True, state="succeeded", outcome="succeeded")
            if index != 7:
                console.emit_completion_boundary("done", "1s")
                history.retire()
    if mixed:
        publish_mixed(runner, (signals / "mixed").read_text(encoding="ascii"), signals)
    surface.start()
    assert surface.wait_until_first_render()
    if routing:
        return
    runner.page_console = console

    def next_page():
        with evidence._lock:
            evidence._change(entry, terminal=True, state="succeeded", outcome="succeeded")
        console.emit_completion_boundary("done", "1s")
        history.retire()
        history.begin()
        history.bind(RecordingScope("session", Path("unused"),
            owner=(("run_mode", "task-run"), ("repository_namespace", "fixture"), ("task_number", "8")),
            binding=(("task_workload_id", "task-8"),), record_plain=False))
        with evidence._lock:
            active = evidence._restore("task", "task-8", "task-run")
            evidence._started(active, "task-8", "task")
        console.raw_output("independent eight")

    runner.next_page = next_page


if __name__ == "__main__":
    installation = Path(__file__).resolve().parents[2]
    signals = installation / "signals"
    case = TaskWorkloadRecoveryContractTests()
    try:
        case.setUp()
        run(build_parser(run_only=True).parse_args(), installation, signals, case)
    except Exception:
        (signals / "error").write_text(traceback.format_exc(), encoding="utf-8")
        raise
    finally:
        case.doCleanups()
