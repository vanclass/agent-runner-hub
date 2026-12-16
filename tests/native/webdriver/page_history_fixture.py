"""Retained journal producer for the isolated Windows restart probe."""
import sys
from unittest.mock import patch

from runner.presentation.presentation_journal import JOURNAL_NAME, record_instruction
from runner.presentation.realtime_pipeline import agent_message
from runner.storage import RunnerStoragePaths
from runner.state import save_json
from tests.test_recovery_replay import MainBufferTerminalSurface, RecordingScope, _control


def connect(runner, signals, case):
    runner._work_history.storage = RunnerStoragePaths(signals.parent / "history")
    if (signals / "relaunch").exists():
        surface = attach_surface(runner, case)
        surface.start()
        assert surface.wait_until_first_render()


def attach_surface(runner, case):
    surface = MainBufferTerminalSurface(output=sys.stdout, terminal_control_owner=_control(), hub_presentation=True)
    case.addCleanup(surface.close)
    console = runner.console
    console.set_output_sink(surface)
    history = console.terminal_history
    surface.output_queue.terminal_history = history
    return surface


def publish(runner, case, mode):
    storage = runner._work_history.storage
    surface = attach_surface(runner, case)
    console = runner.console
    history = console.terminal_history
    evidence = runner._local_work_evidence
    owner = dict(run_mode=mode)
    if mode == "subagent-run":
        from runner.subagent_run.registered import ROLE_FOLDERS
        from runner.subagent_run.workload import allocate
        root, run = allocate(storage.repo_root, ROLE_FOLDERS["issue_interpreter"])
        owner.update(workload_name=root.name, role_id="issue_interpreter", original_session_id="fixture",
                     subagent_run_id=run)
        kind, source = "subagent_turn", "subagent_input"
    elif mode == "task-run":
        from runner.task.artifact_layout import TASK_IDENTITY_SCHEMA_VERSION
        target = dict(owner="Workspace", project="agent-workspace")
        owner.update(repository_namespace="workspace-agent-workspace", task_number="12")
        root = storage.task_root(owner["repository_namespace"], "12", target_key=storage.task_target_directory(target))
        root.mkdir(parents=True)
        save_json(root / "task.json", dict(schema_version=TASK_IDENTITY_SCHEMA_VERSION, target=target,
                  owner_type="Workspace", target_project="agent-workspace", task_number="12",
                  repository_namespace=owner["repository_namespace"], workloads=[dict(task_workload_id="task")]))
        kind, source = "task", "task_input"
    elif mode == "issue-run":
        root = storage.resolve_issue_run_root("ir-1")
        owner.update(issue_run_id="ir-1")
        kind, source = "issue", "discussion"
    else:
        root = storage.direct_generation_root("fixture", mode)
        owner.update(session_id="fixture", direct_generation_id=mode)
        kind, source = "direct_turn", "direct_input"

    root.mkdir(parents=True, exist_ok=True)
    for turn in (["earlier", "latest"] if kind in ("direct_turn", "subagent_turn") else ["latest"]):
        identity = dict(task="task", issue="ir-1", direct_turn=turn,
                        subagent_turn=owner.get("subagent_run_id"))[kind]
        binding = dict(owner)
        if kind == "task":
            binding.update(task_workload_id=identity)
        elif kind == "direct_turn":
            binding.update(direct_turn_id=turn)
        elif kind == "subagent_turn":
            binding.update(invocation_id=turn)
        history.begin()
        history.bind(RecordingScope("fixture", root / "terminal_history.txt", root / JOURNAL_NAME,
                                    tuple(owner.items()), tuple(binding.items()), record_plain=False))
        for index, body in enumerate([f"  {mode} {turn}", "additional input"]):
            if index and kind == "subagent_turn":
                break
            record_instruction(root / JOURNAL_NAME, owner, binding, body, key=turn + str(index),
                               source="additional_input" if index and kind != "issue" else source)
        console.raw_output("unrelated progress")
        answer = (storage.repo_root.parent / "signals" / "answer.md").read_text(encoding="utf-8")
        console.emit_presentation_batch(agent_message(turn, "agent answer " + turn + "\n\n" + answer))
        if kind == "task":
            history.note("published_revision", {"revision": "abcdef1234567890"})
        if kind == "issue":
            reporter(console, root)
        console.emit_completion_boundary("original done", "17s")
        history.retire()
        with evidence._lock:
            entry = evidence._restore(kind, identity, mode)
            if kind == "subagent_turn":
                entry.work_id.update(role_id=owner["role_id"], original_session_id="fixture", workload_name=root.name)
            evidence._started(entry, turn, kind)
            evidence._change(entry, terminal=True, state="succeeded", outcome="succeeded")
    surface.start()
    assert surface.wait_until_first_render()


def reporter(console, root):
    from runner.issue_run.state_model import IssueRunState, IssueRunIdentityContext, IssueRunArtifactRef
    from runner.presentation.issue_run import completion_summary
    from tests.support import reporter_fixtures

    state = IssueRunState(identity=IssueRunIdentityContext("ir-1", str(root), "fixture"))
    state.lifecycle.status = "finalized"
    refs = state.artifact_registry.artifacts
    for name in ("reservation", "settlement"):
        refs["reporter_" + name] = IssueRunArtifactRef("issue_run_reporter_" + name,
            str(root / "artifacts" / "reporter" / (name + ".json")), "a" * 64)
    terminal = dict(issue_run_id="ir-1", finalized=True, cleanup_id=state.cleanup.cleanup_id,
                    reporter={name: refs["reporter_" + name].to_dict() for name in ("reservation", "settlement")})
    snapshot = reporter_fixtures.snapshot(root, reports=("History",))
    for text in ("superseded", "last Reporter"):
        result = reporter_fixtures.result(snapshot)
        result["goal_summary"]["text"] = text
        with patch("runner.issue_run.references.read_ref", return_value=terminal), patch(
                "runner.issue_run.reporter.bound_evidence", return_value=(
                    dict(snapshot=snapshot.payload()), dict(status="accepted", result=result))):
            console.emit_presentation_batch(completion_summary(state))
