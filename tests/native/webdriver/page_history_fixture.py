"""Retained journal producer for the isolated Windows restart probe."""
import base64
from dataclasses import replace
from pathlib import Path
import sys
from unittest.mock import patch

from runner.presentation.presentation_batch import PresentationContent
from runner.presentation.presentation_journal import JOURNAL_NAME, record_instruction
from runner.presentation.realtime_pipeline import agent_message
from runner.storage import RunnerStoragePaths
from runner.state import save_json
from tests.test_recovery_replay import MainBufferTerminalSurface, RecordingScope, _control


def connect(runner, signals, case):
    storage = RunnerStoragePaths(signals.parent / "history")
    runner._work_history.storage = storage
    read = runner._work_history.read

    def observe_history(request):
        response = read(request)
        if request.page["run_mode"] == "task-run":
            phase = "restored" if (signals / "relaunch").exists() else "completed"
            with (signals / phase).open("a", encoding="ascii") as log:
                log.write(f"{bool(request.cursor)} {len(response.get('items', []))} {bool(response.get('next_cursor'))}\n")
        return response

    case.enterContext(patch.object(runner._work_history, "read", observe_history))
    if (signals / "registered.png").is_file():
        handle_image = runner._generated_images.handle

        def read_image(request, session_id, **options):
            if request.page is not None:
                options["storage"] = storage
            return handle_image(request, session_id, **options)

        case.enterContext(patch.object(runner._generated_images, "handle", read_image))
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


def publish_images(runner, root, execution, answer):
    from runner.session.direct_generation import DirectGenerationPaths

    signals = runner._work_history.storage.repo_root.parent / "signals"
    artifacts = DirectGenerationPaths(root).exec_run_events_path(execution).parent
    artifacts.mkdir(parents=True, exist_ok=True)
    observe = runner._generated_images.observer(runtime_version="fixture", instance_id="history-fixture",
                                                launch_generation=1, execution_id=execution, artifact_root=artifacts)

    def publish(content, text, sequence):
        batch = agent_message(execution, text)
        append, = batch.history_appends
        append = replace(append, content=content, sequence=sequence)
        runner.console.emit_presentation_batch(replace(batch, history_appends=(append,)))

    inline = signals / "registered.png"
    earlier = execution == "earlier"
    files = ([signals / f"sample-{width}.png" for width in range(3, 19)]
             if earlier else [inline, signals / "figure.png"])
    ids = []
    for sequence, file in enumerate(files, 1):
        item = dict(type="imageGeneration", id=file.stem, status="completed", savedPath=str(file),
                    result=base64.b64encode(file.read_bytes()).decode("ascii"))
        event = dict(threadId="thread", turnId="turn", completedAtMs=sequence, item=item)
        image_id = observe(dict(method="item/completed", params=event), sequence)
        proof = observe.registration_proof("thread", "turn", file.stem)
        assert image_id and proof
        ids.append(image_id)
        publish(PresentationContent("generated_image", image_id, execution, "turn", image_registration_sha256=proof),
                f"Completed {file.stem}", sequence)
    save_json(signals / f"{execution}.json", dict(ids=ids))
    if earlier:
        text = answer + "".join(f"\n\n![{file.stem}](<{file.as_posix()}>)" for file in files)
        refs = observe.references("thread", "turn", text)
        assert [ref.image_id for ref in refs] == ids
        publish(PresentationContent("agent_message", "final", execution, "turn", text, refs), text, len(files) + 1)
        return
    ordinary = Path((signals / "ordinary-image-path").read_text(encoding="utf-8"))
    text = answer + f"\n\n![Bound preview](<{inline.as_posix()}>)\n\n![Ordinary restored photo](<{ordinary.as_posix()}>)"
    refs = observe.references("thread", "turn", text)
    assert len(refs) == 1
    publish(PresentationContent("agent_message", "final", execution, "turn", text, refs), text, 3)


def publish(runner, case, mode):
    from runner.interactive.command_presentation import submitted_input_card_batch
    from runner.presentation.output_provenance import OWNER_FIELDS

    storage = runner._work_history.storage
    surface = attach_surface(runner, case)
    console = runner.console
    history = console.terminal_history
    evidence = runner._local_work_evidence
    advisors = {"design-run": "design_advisor", "language-run": "language_advisor", "art-run": "art_surveyor"}
    mode_key = "subagent-run" if mode in {"design-run", "language-run"} else mode
    owner = dict(run_mode=mode_key)
    if mode == "subagent-run" or mode in advisors:
        from runner.subagent_run.registered import ROLE_FOLDERS
        from runner.subagent_run.workload import allocate
        role = advisors.get(mode, "issue_interpreter")
        folder = "inspection" if mode == "art-run" else ROLE_FOLDERS[role]
        root, run = allocate(storage.repo_root, folder, mode=mode_key)
        owner.update(workload_name=root.name, role_id=role, original_session_id="fixture",
                     subagent_run_id=run)
        kind, source = "subagent_turn", "advisor_input" if mode == "language-run" else "subagent_input"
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
    history_owner = {key: owner[key] for key in ("run_mode", *OWNER_FIELDS[mode_key])}
    for turn in (["earlier", "latest"] if mode not in advisors and kind in ("direct_turn", "subagent_turn") else ["latest"]):
        identity = dict(task="task", issue="ir-1", direct_turn=turn,
                        subagent_turn=owner.get("subagent_run_id"))[kind]
        binding = dict(owner)
        if kind == "task":
            binding.update(task_workload_id=identity)
        elif kind == "direct_turn":
            binding.update(direct_turn_id=turn)
        elif kind == "subagent_turn":
            binding.update(invocation_id=identity if mode == "art-run" else turn)
        history.begin()
        history.bind(RecordingScope("fixture", root / "terminal_history.txt", root / JOURNAL_NAME,
                                    tuple(history_owner.items()), tuple(binding.items()), record_plain=False))
        for index, body in enumerate([f"  {mode_key} {turn}", "additional input"]):
            if index and kind == "subagent_turn":
                break
            key = "task_input:task:submitted" if kind == "task" and not index else turn + str(index)
            console.emit_presentation_batch(submitted_input_card_batch(body))
            record_instruction(root / JOURNAL_NAME, history_owner, binding, body, key=key,
                               source="additional_input" if index and kind != "issue" else source)
        console.raw_output("Execution progress")
        if kind == "task":
            # Force two history cuts within one styled command.
            spans = [("class:activity-text" if i % 2 else "class:runner-muted", f"segment{i:03} ")
                     for i in range(800)]
            console.styled_output(spans, plain_text="".join(text for _, text in spans))
            console.raw_output("Command finished")
        if kind == "issue":
            for line in ("Work Group 1", "  agent execution", "VALIDATION_FAILED\n  missing input\n\n  retry detail",
                         "VALIDATION_FAILED\n  conflicting revision", "Paused", "Recovery complete", "Resume",
                         "Work Group 2", "  agent execution"):
                console.raw_output(line)
        answer = (storage.repo_root.parent / "signals" / "answer.md").read_text(encoding="utf-8")
        answer = "agent answer " + turn + "\n\n" + answer
        if mode == "direct-run" and (storage.repo_root.parent / "signals/registered.png").is_file():
            publish_images(runner, root, turn, answer)
        else:
            batch = agent_message(turn, answer)
            append, = batch.history_appends
            content = PresentationContent("agent_message", "answer", turn, "turn", answer)
            console.emit_presentation_batch(replace(batch, history_appends=(replace(append, content=content),)))
        if kind == "task":
            revision = "abcdef1234567890"
            console.raw_output("Revision \u00b7 " + revision)
            history.note("published_revision", {"revision": revision})
        if kind == "issue":
            reporter(console, root)
        if mode in advisors:
            history.note("work_end", {})
        else:
            console.emit_completion_boundary("original done", "17s")
        history.retire()
        with evidence._lock:
            entry = evidence._restore(kind, identity, mode)
            if kind == "subagent_turn":
                entry.work_id.update(role_id=owner["role_id"], original_session_id="fixture", workload_name=root.name)
            evidence._started(entry, binding.get("invocation_id", turn), kind)
            if turn == "earlier":
                evidence._change(entry, terminal=True, state="succeeded", outcome="succeeded")
    surface.start()
    assert surface.wait_until_first_render()
    return entry


def reporter(console, root):
    from runner.issue_run.state_model import IssueRunState, IssueRunIdentityContext, IssueRunArtifactRef
    from runner.presentation.issue_run import completion_summary
    from tests.support import reporter_fixtures

    state = IssueRunState(identity=IssueRunIdentityContext("ir-1", str(root), "fixture"))
    state.lifecycle.status = "finalized"
    # Runner constructs the terminal artifact reference before the mocked read.
    state.cleanup.terminal_result_path = str(root / "terminal_result.json")
    state.cleanup.terminal_result_digest = "b" * 64
    refs = state.artifact_registry.artifacts
    for name in ("reservation", "settlement"):
        refs["reporter_" + name] = IssueRunArtifactRef("issue_run_reporter_" + name,
            str(root / "artifacts" / "reporter" / (name + ".json")), "a" * 64)
    terminal = dict(issue_run_id="ir-1", status="SUCCESS", finalized=True, cleanup_id=state.cleanup.cleanup_id,
                    cleanup_result_digest=state.cleanup.evidence_digest,
                    reporter={name: refs["reporter_" + name].to_dict() for name in ("reservation", "settlement")})
    snapshot = reporter_fixtures.snapshot(root, reports=("History",))
    for text in ("superseded", "last Reporter"):
        result = reporter_fixtures.result(snapshot)
        result["goal_summary"]["text"] = text
        with patch("runner.issue_run.reporter.read", return_value=terminal), patch(
                "runner.issue_run.reporter.bound_evidence", return_value=(
                    dict(snapshot=snapshot.payload()), dict(status="accepted", result=result))):
            console.emit_presentation_batch(completion_summary(state))
