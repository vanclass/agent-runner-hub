from pathlib import Path
import io
import json
import sys
from tempfile import TemporaryDirectory
import time

from runner.commands.availability import CommandContext
from runner.presentation.console import Console
from runner.session.local_control.extensions import FeatureDispatch
from runner.session.local_control.work import WorkAPI, WorkRequest
from tests.support.live_input import LiveWorkFixture
from tests.support.issue_run.session_ownership import init_repo
from tests.support.selector_surface import selector_surface

language, request_number, instruction, code = json.loads(sys.stdin.read())
guidance = {
    "TARGET_BINDING_MISMATCH": ("validate_target_binding", "/target", "/clear"),
    "TARGET_REQUIRED": ("resolve_prompt_target", "Target"),
    "TARGET_BINDING_REQUIRED": ("/target",),
}[code]
mode = "subagent-run" if code == "TARGET_BINDING_REQUIRED" else "task-run"
subagent = mode == "subagent-run"
scratch = Path.cwd() / "temp"
scratch.mkdir(exist_ok=True)
with TemporaryDirectory(prefix="hub-target-binding-", dir=scratch) as temporary, selector_surface(start=False) as (backend, _, output):
    root = Path(temporary)
    init_repo(root)
    console = Console(stdout=io.StringIO(), stderr=io.StringIO())
    fixture = LiveWorkFixture(root, mode, backend=backend, console=console)
    runner, state = fixture.runner, fixture.state
    try:
        if code != "TARGET_BINDING_MISMATCH":
            state.target.target_binding_state = "unset"
            state.target.target = {}
            runner._persist_runner_state(state)
        runner.localization.locale = language
        runner._start_interactive_backend(backend, announce_selection=False)
        runner._interactive_controller.retain_context(state, None, None)
        if code == "TARGET_BINDING_MISMATCH":
            attachment = root / "draft.txt"
            attachment.write_bytes(b"isolated attachment")
            runner.pending_references.register(attachment)
        before = len(output.getvalue())
        # Seed readiness without starting a provider or claiming a real session.
        context = CommandContext(run_mode=mode, lifecycle_state="INTERACTIVE_READY",
                                 account_setup_required=False, target_bound=bool(state.target.target))
        api = WorkAPI(runner._local_work_evidence, runner._submit_api_prompt_instruction,
                      admit=lambda *_: context.instruction_work)
        request_id = int(request_number)
        dispatch = api.handle(WorkRequest("submit", instruction), state, None, request_id=request_id)
        assert isinstance(dispatch, FeatureDispatch), dispatch
        receipt = dispatch.receipt
        dispatch.execute()
        work = runner._local_work_evidence.snapshot(request_id)
        assert receipt["receipt"] == "dispatch_received", receipt
        assert work["owner"] == "input_admission" and work["code"] == code, work
        assert work["state"] == "rejected" and work["terminal"] and not work["work_id"] and not work["started_event_id"], work
        assert not fixture.entered.is_set()
        attachment_preserved = any(ref.display_name == "draft.txt" for ref in runner.pending_references.references)
        assert attachment_preserved == (code == "TARGET_BINDING_MISMATCH")
        retained_instruction = runner._interactive_controller.instruction_buffer_text()
        if subagent:
            assert retained_instruction == instruction
            facts = (runner.localization.tr("subagent.target_required"), *guidance)
        else:
            facts = (runner.localization.tr("input_rejected.title"), code, *guidance)
        for _ in range(60):
            terminal = output.getvalue()[before:]
            if all(value in terminal for value in facts):
                break
            time.sleep(.05)
        assert all(value in terminal for value in facts), repr(terminal)
        print(json.dumps(dict(instruction=instruction, receipt=receipt, work=work, terminal=terminal,
                              attachment_preserved=attachment_preserved, retained_instruction=retained_instruction,
                              entered_task_preparation=False, language=language)))
    finally:
        fixture.close()
        runner._auto_resume_service.stop_and_join("warning_fixture_cleanup")
