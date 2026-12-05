from pathlib import Path
import io
import json
import sys
from tempfile import TemporaryDirectory
import time

from runner.commands.capabilities import WorkDisposition
from runner.localization.context import SessionLocalization
from runner.presentation.console import Console
from runner.session.local_control.extensions import FeatureDispatch
from runner.session.local_control.work import WorkAPI, WorkRequest
from tests.support.live_input import LiveWorkFixture
from tests.support.issue_run.session_ownership import init_repo
from tests.support.selector_surface import selector_surface

language, request_number, instruction = json.loads(sys.stdin.read())
scratch = Path.cwd() / "temp"
scratch.mkdir(exist_ok=True)
with TemporaryDirectory(prefix="hub-target-binding-", dir=scratch) as temporary, selector_surface(start=False) as (backend, _, output):
    root = Path(temporary)
    init_repo(root)
    console = Console(stdout=io.StringIO(), stderr=io.StringIO())
    fixture = LiveWorkFixture(root, "task-run", backend=backend, console=console)
    runner, state = fixture.runner, fixture.state
    try:
        runner.localization = SessionLocalization(language)
        runner._start_interactive_backend(backend, announce_selection=False)
        runner._interactive_controller.retain_context(state, None, None)
        attachment = root / "draft.txt"
        attachment.write_bytes(b"isolated attachment")
        runner.pending_references.register(attachment)
        before = len(output.getvalue())
        # Seed a ready Task Run. The actual submit, rejection, and writer remain in Runner.
        api = WorkAPI(runner._local_work_evidence, runner._submit_api_prompt_instruction,
                      admit=lambda *_: WorkDisposition("ready"))
        request_id = int(request_number)
        dispatch = api.handle(WorkRequest("submit", instruction), state, None, request_id=request_id)
        assert isinstance(dispatch, FeatureDispatch), dispatch
        receipt = dispatch.receipt
        dispatch.execute()
        work = runner._local_work_evidence.snapshot(request_id)
        assert receipt["receipt"] == "dispatch_received", receipt
        assert work["owner"] == "input_admission" and work["code"] == "TARGET_BINDING_MISMATCH", work
        assert work["state"] == "rejected" and work["terminal"] and not work["work_id"] and not work["started_event_id"], work
        assert not fixture.entered.is_set()
        assert runner.pending_references.references[0].display_name == "draft.txt"
        for _ in range(60):
            terminal = output.getvalue()[before:]
            if "/clear" in terminal: break
            time.sleep(.05)
        assert all(value in terminal for value in ("TARGET_BINDING_MISMATCH", "validate_target_binding", "/target", "/clear")), repr(terminal)
        print(json.dumps(dict(instruction=instruction, receipt=receipt, work=work, terminal=terminal,
                              attachment_preserved=True, entered_task_preparation=False, language=language)))
    finally:
        fixture.close()
        runner._auto_resume_service.stop_and_join("warning_fixture_cleanup")