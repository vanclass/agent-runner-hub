from contextlib import nullcontext
from pathlib import Path
import io
import json
import re
import sys
from tempfile import TemporaryDirectory
import time
from unittest.mock import patch

from runner.agents.codex.account.profile import codex_profiles_root
from runner.commands.availability import CommandContext
from runner.interactive.retained_backend import build_retained_interactive_backend
from runner.interactive.terminal_control import TerminalCapabilities, TerminalControl
from runner.platform.host import resolve_host_identity
from runner.platform.terminal import create_terminal_platform
from runner.presentation.console import Console
from runner.scm.backends.git.capabilities import GitCapabilities
from runner.scm.core.capabilities import AccessReadiness, AccessReadinessResult
from runner.session.local_control.extensions import FeatureDispatch
from runner.session.local_control.protocol import LocalControlRequest
from runner.session.local_control.work import WorkAPI, WorkRequest
from tests.support.live_input import LiveWorkFixture
from tests.support.issue_run.session_ownership import init_repo
from prompt_toolkit.history import InMemoryHistory
from prompt_toolkit.input.defaults import create_pipe_input


def compact(text):
    return "".join(re.sub(r"\x1b\[[0-9;?]*[A-Za-z]", "", text).split())


language, request_number, instruction, code, columns, *options = json.loads(sys.stdin.read())
bound_target = bool(options and options[0])
unknown_slash = code == "UNKNOWN_SLASH_BLOCKED_BY_STATE"
guidance = {
    "UNKNOWN_SLASH_BLOCKED_BY_STATE": ("route_unknown_slash", "/help"),
    "TARGET_BINDING_MISMATCH": ("validate_target_binding", "/target", "/clear"),
    "TARGET_REQUIRED": ("resolve_prompt_target", "Target"),
    "CODEX_PROFILE_MISSING": (
        "resolve_named_codex_profile",
        "Use /account Add or Select to configure an existing runtime Codex profile.",
    ),
    "CODEX_PROFILE_ROOT_INVALID": (
        "discover_codex_profiles", "Fix the codex profile root path and rerun the runner.",
    ),
    "CODEX_PROFILE_NAME_CASE_COLLISION": (
        "discover_codex_profiles",
        "Rename or remove one of the conflicting local profile directories, then rerun the runner.",
    ),
    "TARGET_BINDING_REQUIRED": ("/target",),
    "SUBAGENT_RUN_REPORT_REQUIRED": ("/handoff",),
    "SUBAGENT_RUN_SELECT_ROLE_OR_NEW_SESSION": ("/run",),
    "RESEARCH_INPUT_INVALID": ("RESEARCH_INPUT_INVALID",),
    "ISSUE_RUN_SCM_CLIENT_UNAVAILABLE": (
        "ISSUE_RUN_SCM_CLIENT_UNAVAILABLE", "fixture_client_unavailable",
        "admit_configured_scm_client", "run_start_scm_admission", "Repair the configured SCM backend or source",
    ),
}[code]
research = code == "RESEARCH_INPUT_INVALID"
issue_admission = code == "ISSUE_RUN_SCM_CLIENT_UNAVAILABLE"
if issue_admission:
    mode = "issue-run"
elif unknown_slash or code in {"TARGET_REQUIRED", "TARGET_BINDING_MISMATCH"} or code.startswith("CODEX_PROFILE_"):
    mode = "task-run"
else:
    mode = "subagent-run"
subagent = mode == "subagent-run"
scratch = Path.cwd() / "temp"
scratch.mkdir(exist_ok=True)
with TemporaryDirectory(prefix="hub-target-binding-", dir=scratch) as temporary, create_pipe_input() as pipe:
    root = Path(temporary)
    init_repo(root)
    output = io.StringIO()
    backend = build_retained_interactive_backend(
        is_tty=True, stdout=output, prompt_input=pipe, input_history=InMemoryHistory(),
        terminal_size_provider=lambda: (100, columns),
        terminal_platform=create_terminal_platform(resolve_host_identity(system="Linux", machine="x86_64")),
        terminal_control_owner=TerminalControl(TerminalCapabilities(
            styled_color=True, cursor_movement=True, cursor_save_restore=True, line_erase=True,
            bracketed_paste=True,
        )),
    )
    console = Console(stdout=io.StringIO(), stderr=io.StringIO())
    fixture = LiveWorkFixture(root, mode, backend=backend, console=console)
    runner, state = fixture.runner, fixture.state
    try:
        if code == "TARGET_BINDING_REQUIRED" or (code == "TARGET_REQUIRED" and not bound_target):
            state.target.target_binding_state = "unset"
            state.target.target = {}
            runner._persist_runner_state(state)
        runner.localization.locale = language
        runner._start_interactive_backend(backend, announce_selection=False)
        runner._interactive_controller.retain_context(state, None, None)
        if code.startswith("CODEX_PROFILE_"):
            profiles = codex_profiles_root(root)
            assert state.agent.profile.profile_name == "bailesx"
            if code == "CODEX_PROFILE_MISSING":
                # Simulate the selected directory disappearing after the Runner is ready.
                (profiles / "bailesx").rename(profiles / "moved-fixture-profile")
            elif code == "CODEX_PROFILE_ROOT_INVALID":
                profiles.rename(profiles.with_name("moved-fixture-accounts"))
                profiles.touch()
            else:
                # These distinct directory names casefold to the same key even on Windows.
                (profiles / "Stra\u00dfe").mkdir()
                (profiles / "STRASSE").mkdir()
        if code == "SUBAGENT_RUN_REPORT_REQUIRED":
            session = runner._subagent_run_session
            session.role, session.state = "versioning", "awaiting_input"
        if research:
            session = runner._subagent_run_session
            session.role, session.state = "research", "awaiting_input"
        assert bool(state.target.target) == (
            bound_target if code == "TARGET_REQUIRED" else code != "TARGET_BINDING_REQUIRED"
        )
        if code == "TARGET_BINDING_MISMATCH":
            attachment = root / "draft.txt"
            attachment.write_bytes(b"isolated attachment")
            runner.pending_references.register(attachment)
        before = len(output.getvalue())
        if unknown_slash:
            request = LocalControlRequest(int(request_number), "command", command=instruction)
            runner._interactive_controller._consume_local_control(request, state, None)
            acknowledgement = request.completion.result(timeout=3)
            assert acknowledgement["status"] == "rejected" and acknowledgement.get("error_code") == code, {
                key: acknowledgement.get(key) for key in ("status", "owner_status", "failure_code", "error_code")
            }
            facts = (runner.localization.tr("input_rejected.title"), code, instruction, *guidance)
            for _ in range(60):
                terminal = output.getvalue()[before:]
                if all(compact(value) in compact(terminal) for value in facts):
                    break
                time.sleep(.05)
            else:
                raise AssertionError(repr(terminal))
            assert not fixture.entered.is_set()
            print(json.dumps(dict(request_id=request.request_id, command=request.command, terminal=terminal,
                                  guidance=list(facts), acknowledgement={
                                      key: acknowledgement[key] for key in ("status", "error_code")
                                  })))
            sys.exit(0)
        # Seed readiness without starting a provider or claiming a real session.
        context = CommandContext(run_mode=mode, lifecycle_state="INTERACTIVE_READY",
                                 account_setup_required=False, target_bound=bool(state.target.target))
        command_results = []

        def submit(*args, **kwargs):
            result = runner._submit_api_prompt_instruction(*args, **kwargs)
            command_results.append(result)
            return result

        api = WorkAPI(runner._local_work_evidence, submit,
                      admit=lambda *_: context.instruction_work)
        request_id = int(request_number)
        dispatch = api.handle(WorkRequest("submit", instruction), state, None, request_id=request_id)
        assert isinstance(dispatch, FeatureDispatch), dispatch
        receipt = dispatch.receipt
        # Keep the real source-admission, command presentation and Work settlement paths.
        readiness = patch.object(GitCapabilities, "access_readiness", return_value=AccessReadinessResult(
            GitCapabilities.backend, AccessReadiness.UNAVAILABLE, error_reason="fixture_client_unavailable",
        )) if issue_admission else nullcontext()
        with readiness as check_readiness:
            dispatch.execute()
        work = runner._local_work_evidence.snapshot(request_id)
        assert receipt["receipt"] == "dispatch_received", receipt
        assert work["code"] == ("" if research else code), work
        assert not work["work_id"] and not work["started_event_id"], work
        if issue_admission:
            check_readiness.assert_called_once_with()
            result, = command_results
            assert result["status"] == "FAILURE" and result["failure_code"] == code, result
            assert result.get("execution_outcome") != "not_started", result
            assert work["owner"] == "submission_result" and not work["terminal"], work
            assert work["state"] == work["admission"] == work["outcome"] == "unknown", work
            result = {key: result.get(key) for key in (
                "status", "failure_code", "failure_reason", "step", "operation", "execution_outcome",
            )}
        else:
            result = None
            assert work["owner"] == "input_admission" and work["state"] == "rejected" and work["terminal"], work
        assert not fixture.entered.is_set()
        attachment_preserved = any(ref.display_name == "draft.txt" for ref in runner.pending_references.references)
        assert attachment_preserved == (code == "TARGET_BINDING_MISMATCH")
        retained_instruction = runner._interactive_controller.instruction_buffer_text()
        if subagent:
            assert retained_instruction == instruction
            if code == "TARGET_BINDING_REQUIRED":
                message = runner.localization.tr("subagent.target_required")
            elif code == "SUBAGENT_RUN_REPORT_REQUIRED":
                message = runner.localization.tr("subagent.versioning.report_required")
            elif research:
                message = runner.localization.tr("subagent.rejected", code="ValueError")
            else:
                message = runner.localization.tr("subagent.rejected", code=code)
            facts = (message, *guidance)
        elif issue_admission:
            facts = guidance
        else:
            facts = (runner.localization.tr("input_rejected.title"), code, *guidance)
        cursor_shown = "\x1b[?25h"
        for _ in range(60):
            terminal = output.getvalue()[before:]
            card, boundary, diagnostic = terminal.partition(cursor_shown)
            if boundary and all(compact(value) in compact(diagnostic) for value in facts):
                break
            time.sleep(.05)
        else:
            raise AssertionError(repr(terminal))
        assert "\x1b[38;2;255;255;255;48;2;48;48;48m" in card
        card_end = len(card + boundary)
        print(json.dumps(dict(instruction=instruction, receipt=receipt, work=work, terminal=terminal,
                              card_end=card_end, guidance=list(facts),
                              command_result=result,
                              attachment_preserved=attachment_preserved, retained_instruction=retained_instruction,
                              entered_task_preparation=False, language=language, columns=columns)))
    finally:
        fixture.close()
        runner._auto_resume_service.stop_and_join("warning_fixture_cleanup")
        shutdown = backend.shutdown(timeout_seconds=2.0)
        assert shutdown["status"] == "STOPPED", shutdown
