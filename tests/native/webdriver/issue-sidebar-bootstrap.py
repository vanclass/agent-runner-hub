"""Compose the published Discussion test owners on the Hub's inherited handles."""
import json
import os
from dataclasses import replace
from pathlib import Path
import re
import threading
from unittest.mock import patch

REPLY = "Continue the same fixture Discussion."


def child_root(installation, session):
    assert re.fullmatch(r"[a-f0-9]{32}", session)
    return installation / "children" / session


def main():
    from runner.cli import build_parser
    from runner.session.local_control.launch import local_control_launch
    from runner.session.pipeline import SessionPipeline
    from runner.state import save_json
    from tests.support.issue_run.system_acceptance import (
        InteractiveDiscussionHarness, SystemAcceptanceRepository, SystemAcceptanceRoleProcess, role_profiles,
    )
    args = build_parser(run_only=True).parse_args()
    installation = Path(args.repo_root).resolve()
    assert installation == Path(__file__).resolve().parents[2]
    assert args.command == "run"
    os.environ.update(GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1",
                      GIT_ALLOW_PROTOCOL="file", GIT_TERMINAL_PROMPT="0")
    toolchain = json.loads((installation / "signals/toolchain.json").read_bytes())
    git = Path(toolchain["git"])
    assert git.is_absolute() and git.is_file()
    os.environ["PATH"] = str(git.parent) + os.pathsep + os.environ["PATH"]
    root = child_root(installation, args.session_id)
    signals = root / "signals"
    signals.mkdir(parents=True)
    print("Hub fixture " + args.session_id, flush=True)
    unbound = (installation / "signals/unbound").exists()
    if unbound or (installation / "signals/settings").exists():
        from tests.support.issue_run.system_acceptance import registered_target_repositories
        repository, _ = registered_target_repositories(root, local=True)
    else:
        repository = SystemAcceptanceRepository.create(root)
    correction = (installation / "signals/correction").exists()
    harness = InteractiveDiscussionHarness(
        repository.root, target=None if unbound else {"owner": "Workspace", "project": "agent-workspace"},
        semantic_outputs=SystemAcceptanceRoleProcess(malformed_plan_count=int(correction)), session_id=args.session_id)
    if toolchain.get("completion"):
        from runner.configuration.issue_run_review import capture_plan_reviewer, persist_plan_reviewer
        from tests.issue_run.test_reporter import ScriptedFactory
        persist_plan_reviewer(capture_plan_reviewer(harness.runner.inputs.settings_path), False)
        coordinator = harness.runner._issue_run_session
        compose = coordinator._compose

        def compose_with_reporter(*args, **kwargs):
            runner = compose(*args, **kwargs)
            finalizer = runner.application.finalizer
            finalizer.dependencies = replace(finalizer.dependencies, reporter_factory=ScriptedFactory(repository.root))
            return runner

        coordinator._compose = compose_with_reporter
    profile = role_profiles.selected_execution_profile(repository.root)
    SessionPipeline.update_configuration(harness.state, codex_profile_name=profile.name,
                                         codex_home=str(profile.home.resolve()))
    retained = (installation / "signals/retained").exists()
    validation = retained and (installation / "signals/validation").exists()
    if retained:
        harness.state.agent.provider_payload.model = "gpt-test"
        harness.state.agent.provider_payload.reasoning_effort = "medium"
    harness.runner._persist_runner_state(harness.state)
    controller = harness.runner._interactive_controller
    if retained:
        import sys
        from runner.interactive.retained_backend import build_retained_interactive_backend
        from prompt_toolkit.input.defaults import create_pipe_input
        from contextlib import ExitStack
        from tests.test_main_buffer_interactive_backend import _control
        from tests.support.issue_run import system_acceptance
        from runner.presentation.realtime_pipeline import agent_message
        resources = ExitStack()
        controller.backend = build_retained_interactive_backend(
            is_tty=True, stdout=sys.stdout, hub_presentation=True,
            prompt_input=resources.enter_context(create_pipe_input()), terminal_control_owner=_control())
        resources.callback(controller.backend.close)
        controller.backend.start(startup_timeout_seconds=10)
        harness.runner.console.set_output_sink(controller.backend)
        harness.watchdog_seconds = 180
        save = system_acceptance.save_json
        answers = []

        def provide(path, value):
            if (path.name == "fixture-discussion-request.json" and value["kind"] == "discussion"
                    and "IssueRun Issue Interpreter discussion Turn." in value["instruction"]):
                index = len(answers) + 1
                answer = f"Answer {index} with **detail**\n\n[Source](https://example.org/{index})"
                answers.append(answer)
                value["response"] = json.dumps(dict(json.loads(value["response"]), response_text=answer))
                harness.runner.console.emit_presentation_batch(
                    agent_message(value["invocation_id"], f"Checking {index}"))
            return save(path, value)

        resources.enter_context(patch.object(system_acceptance, "save_json", side_effect=provide))
        if validation:
            run = threading.Event()
            from runner.issue_run.candidate.execution import IssueRunCandidateExecutionService
            from tests.support.worker_delegation_fixtures import delegation_provider
            coordinator._worker_delegation_provider = delegation_provider(repository.root)
            gates = [threading.Event(), threading.Event()]
            validate = IssueRunCandidateExecutionService._validate_worker_result
            stops = 0

            def fail_twice(*args, **kwargs):
                nonlocal stops
                if stops >= 3:
                    return validate(*args, **kwargs)
                stops += 1
                # The group clock only runs during actual Runner work or an active role.
                if stops > 1:
                    if not gates[stops - 2].wait(harness.watchdog_seconds) or stop.is_set():
                        raise RuntimeError("Resume observation missing before validation")
                state = args[1]
                harness.observed_issue_run_id = state.identity.issue_run_id
                group, = state.work_group_collection.work_groups
                action = group.execution.action_authority
                worker, = [role for role in state.role_execution.role_invocations
                           if role.role_id == "worker" and role.delivery_action_id == action.action_id]
                save_json(signals / f"worker-{stops}.json", dict(
                    action=action.action, actionId=action.action_id, reservation=action.status,
                    worker=worker.status, invocation=worker.invocation_id, handoff=worker.handoff_path,
                    digest=worker.result_digest, revision=state.persistence.state_revision,
                    issue=state.identity.issue_run_id, group=group.work_group_id,
                    executions=[r.invocation_id for r in harness.process.requests
                                if r.role_id == "worker" and not r.invocation_id.endswith("-policy-routing")]))
                if stops >= 3:
                    return validate(*args, **kwargs)
                return dict(status="FAILURE", failure_code="FIXTURE_RESULT_VALIDATION_FAILED",
                            operation="validate_worker_result", actual_result="Verification input unavailable",
                            recommended_next_action="Restore verification input and resume.")

            if correction:
                from runner.issue_run.semantics import IssueRunSemanticPromotionService as Promotion
                prepare = Promotion._optional_candidate_correction_authority

                def prepare_correction(service, state):
                    nonlocal stops
                    action = state.front_end.action_authority
                    if action.action == "INVOKE_PLANNER_CORRECTION" and stops < 3:
                        harness.observed_issue_run_id = state.identity.issue_run_id
                        stops += 1
                        delivered = [r.invocation_id for r in state.role_execution.role_invocations
                                     if r.role_id == "planner"]
                        save_json(signals / f"correction-{stops}.json", dict(
                            actionId=action.action_id, reservation=action.status, planners=delivered,
                            issue=state.identity.issue_run_id, revision=state.persistence.state_revision))
                        if not gates[stops - 1].wait(harness.watchdog_seconds) or stop.is_set():
                            raise RuntimeError("Missing correction observation")
                        if stops < 3:
                            raise ValueError("Fixture correction input unavailable")
                    return prepare(service, state)

                gates.append(threading.Event())
                resources.enter_context(patch.object(Promotion, "_optional_candidate_correction_authority",
                                                     prepare_correction))
            else:
                resources.enter_context(patch.object(IssueRunCandidateExecutionService,
                                                     "_validate_worker_result", fail_twice))
    controller.retain_context(harness.state, None, None)
    harness.process.retain_history = True
    release = repository.root / "local/profiles/codex/accounts/selected-account/fixture-turn-release"
    execute = harness.process.adapter.execute
    preparing_issue = False

    def hold(request):
        if validation or preparing_issue:
            return execute(request)
        if not unbound and "IssueRun Issue Interpreter discussion Turn." in request.instruction_text:
            release.unlink(missing_ok=True)
            request = replace(request, turn_timeout_seconds=harness.watchdog_seconds)
        return execute(request)

    stop = threading.Event()
    complete_issue = threading.Event()
    errors = []

    def consume():
        nonlocal preparing_issue
        try:
            while not stop.wait(0.002):
                if complete_issue.is_set():
                    complete_issue.clear()
                    preparing_issue = True
                    harness.submit("Implement the supplied IssueRun acceptance task.")
                    harness.submit("/run")
                    issue = harness.aggregate()
                    preparing_issue = False
                    save_json(signals / "completed-issue.json", {
                        "issue": issue.identity.issue_run_id, "status": issue.lifecycle.status,
                    })
                if validation and run.is_set():
                    run.clear()
                    with system_acceptance._SystemAcceptanceGitProbeCache().operation():
                        result = harness.runner.dispatch_user_input("/run", harness.state)
                    save_json(signals / "returned.json", {key: result.get(key) for key in (
                        "status", "failure_code", "operation", "actual_result")})
                controller.backend.input_pump.poll()
        except Exception as exc:
            if validation or preparing_issue:
                import traceback
                save_json(signals / "failure.json", {"error": traceback.format_exc()})
            errors.append(repr(exc))
            stop.set()

    with local_control_launch(args) as channel, patch.object(harness.process.adapter, "execute", side_effect=hold):
        assert channel is not None
        if unbound:
            from runner.references.model import PendingReferences
            original_consume = PendingReferences.consume
            batches = []

            def observe_consumption(pending, snapshot):
                original_consume(pending, snapshot)
                batches.append([item.reference_id for item in snapshot.references])
                save_json(signals / "consumed.json", dict(
                    batches=batches, remaining=[item.reference_id for item in pending.references]))

            observer = patch.object(PendingReferences, "consume", observe_consumption)
            observer.start()
        harness.runner.attach_local_control(channel)
        worker = threading.Thread(target=consume)
        worker.start()
        operation = None
        try:
            save_json(signals / "ready.json", {
                "pid": os.getpid(), "runnerSession": harness.state.identity.session_id,
                "root": repository.root.as_posix(), "remote": repository.remote.as_posix(),
                "base": repository.base_head, "release": release.as_posix(),
                "profile": release.parent.as_posix(), "peer": "registered scripted App Server peer",
                "workspaceLocal": (repository.root / "local").as_posix(),
                "workspaceRuns": (repository.root / "runs").as_posix(),
                "workspaceGit": (repository.root / ".git").as_posix(),
                "repoOwner": "SystemAcceptanceRepository",
                "inputOwner": ("run.invoke" if correction else "Runner.dispatch_user_input" if validation
                               else "InteractiveDiscussionHarness.submit"),
            })
            reply = signals / "reply.json"
            while not channel.closed and not stop.wait(0.05) and not (signals / "stop").exists():
                if (signals / "complete-issue").exists():
                    (signals / "complete-issue").rename(signals / "preparing-issue")
                    complete_issue.set()
                if retained and operation is None and (signals / "peer").exists():
                    operation = controller.backend.begin_active_operation(
                        operation_identity="export", operation_category="workload_export", phase_label="Fixture export")
                    assert operation is not None
                if validation:
                    if (signals / "run").exists():
                        (signals / "run").rename(signals / "started")
                        run.set()
                    for index, gate in enumerate(gates, 1):
                        if not gate.is_set() and (signals / f"continue-{index}").exists():
                            gate.set()
                    if (signals / "settled").exists():
                        state = harness.aggregate()
                        group, = state.work_group_collection.work_groups
                        receipt = system_acceptance.read_evidence(group.publication.publication_receipt_path)
                        published = system_acceptance._system_acceptance_git(
                            repository.remote, "rev-list", "--first-parent", repository.base_head + "..main")
                        save_json(signals / "final.json", dict(
                            status=state.lifecycle.status, reason=state.terminal_metadata.terminal_reason,
                            revision=state.persistence.state_revision, issue=state.identity.issue_run_id,
                            published=published.splitlines(), receipt=receipt["published_revision"],
                            workers=[r.invocation_id for r in state.role_execution.role_invocations
                                     if r.role_id == "worker"]))
                        break
                if reply.is_file():
                    expected = json.loads(reply.read_bytes())
                    reply.rename(signals / "reply-consumed.json")
                    continuation(harness, expected, signals, save_json)
                    break
            while not channel.closed and not stop.wait(0.05) and not (signals / "stop").exists():
                pass
        finally:
            stop.set()
            if validation:
                for gate in gates:
                    gate.set()
            if release.parent.is_dir():
                release.touch()
            if retained and operation is not None:
                controller.backend.retire_active_operation(operation)
            worker.join(5)
            harness.close()
            if unbound:
                observer.stop()
            if retained:
                resources.close()
            worker.join(10)
            assert not worker.is_alive()
            assert not errors, errors
        save_json(signals / "closed.json", {"pid": os.getpid(), "runnerStopped": True})


def continuation(harness, expected, signals, save_json):
    aggregate = harness.aggregate()
    assert aggregate.identity.issue_run_id == expected["issueRun"]
    assert aggregate.persistence.state_revision == expected["revision"]
    original = aggregate.front_end.discussion.turns[-1]
    assert original.thread_id == expected["thread"] and original.turn_id == expected["turn"]
    observation = harness.runner.local_control_observation(harness.state)["issue_run_user_action"]
    assert observation["status"] == "required"
    assert [item["kind"] for item in observation["requirements"]] == ["discussion"]
    save_json(signals / "reply-started.json", expected)
    harness.submit(REPLY)
    aggregate = harness.aggregate()
    committed = []
    for key, ref in aggregate.artifact_registry.artifacts.items():
        if key.startswith("discussion_input:"):
            payload = json.loads(Path(ref.path).read_bytes())
            if payload["prompt"] == REPLY:
                committed.append(key)
    final = aggregate.front_end.discussion.turns[-1]
    assert len(committed) == 1 and len(aggregate.front_end.discussion.turns) == expected["turnCount"] + 1
    assert final.thread_id == original.thread_id and final.turn_id != original.turn_id
    save_json(signals / "reply-committed.json", {
        "issueRun": aggregate.identity.issue_run_id, "revision": aggregate.persistence.state_revision,
        "thread": final.thread_id, "turn": final.turn_id, "exactText": REPLY, "inputArtifacts": committed,
    })


if __name__ == "__main__":
    if (Path(__file__).resolve().parents[2] / "signals/exit-before-connect").exists():
        raise SystemExit(7)
    try:
        main()
    except Exception:
        from traceback import format_exc
        import sys
        traceback = format_exc()
        if "--session-id" in sys.argv:
            root = child_root(Path(__file__).resolve().parents[2], sys.argv[sys.argv.index("--session-id") + 1])
            if (root / "signals").is_dir():
                (root / "signals/failure.json").write_text(json.dumps({"error": traceback}), encoding="utf-8")
        raise
