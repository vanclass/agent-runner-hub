"""Run a retained Design conversation on controlled replies and break its control channel on request."""
import contextlib
import io
import json
import sys
import threading
import time
import traceback
from dataclasses import replace
from pathlib import Path
from unittest import mock

if __name__ == "__main__" and sys.argv[1:2] == ["manage"]:
    # The production management owner binds its generation before any feature import.
    # It reads the storage of the disposable conversation.
    from runner.runtime.generation import main
    sys.argv[sys.argv.index("--repo-root") + 1] = str(Path(__file__).resolve().parents[2] / "conversation")
    raise SystemExit(main())

from runner.cli import build_parser
from runner.interactive.base import InteractiveBackendStartup
from runner.interactive.bootstrap import run_interactive
from runner.lifecycle import Runner
from runner.presentation.console import Console
from runner.session.local_control.launch import local_control_launch
from tests.support import account_fixtures, lifecycle_fixtures, model_fixtures, runner_inputs
from tests.support.interactive_fakes import RecordingRetainedBackend
from tests.test_product_run import ProductRunTests


def fixture(root):
    case = ProductRunTests()
    case.root, case.repo = root, root / "projects/local"
    case.target = dict(owner="Project", project="local")
    case.concept = case.repo / "design-concepts/web-app-ui.json"
    # The seed installed the roles. Parallel Runners only read them.
    case.install_roles = lambda: None
    return case


def advise(case, runtime):
    """Attach the controlled Design Advisor to one Runner."""
    session = runtime._subagent_run_session
    with mock.patch("tests.support.design_advisor.install"):
        session.executor = case.session("design_advisor").executor
    # A registration turn answers with a complete concept. Every other turn stays a discussion.
    submit, phase = session.submit, []

    def tracked(*args, **options):
        phase[:] = [options.get("design_phase")]
        return submit(*args, **options)

    def reply(*_):
        if phase != ["registration"]:
            return "Readable dialogue; no formal outcome is asserted."
        concept = json.loads(case.concept.read_bytes())
        return json.dumps(dict(target="local", concept=dict(concept, direction="Paper from the terminal")))

    session.submit = tracked
    case.lease.design_reply = reply
    session.select = mock.Mock(return_value="modify")
    runtime._subagent_execution_selection = lambda *args, **kwargs: case.selection()


def seed(installation):
    root = installation / "conversation"
    case = ProductRunTests()
    folder = mock.Mock(cleanup=lambda: None)
    folder.name = str(root)
    with mock.patch("tempfile.TemporaryDirectory", return_value=folder):
        root.mkdir()
        case.setUp()
    case.prepare()
    case.agent.executor = case.session("design_advisor").executor
    case.app._subagent_execution_selection = lambda *args, **kwargs: case.selection()
    origin = case.enter("design-run")
    case.agent.select = mock.Mock(return_value="modify")
    case.send("/subject " + case.domain)
    request = case.control()
    case.discussion_work(request, "Keep paper")
    reference = request("recovery.current", api_version=1)["reference"]
    case.control_client.close()
    case.leave(origin, 0)
    case.doCleanups()
    (installation / "signals/reference.json").write_text(json.dumps(reference), encoding="ascii")


def report(installation, error):
    with (installation / "signals/error").open("a", encoding="utf-8") as stream:
        stream.writelines(traceback.format_exception(error))


def overflow(channel, signal):
    """Send one line above the v1 limit, as a Runner without byte-bounded pages did.

    Prepared standby Runners share this folder, so each one watches its own signal.
    """
    while not signal.exists():
        time.sleep(.05)
    signal.unlink()
    channel._outgoing.extend(b'{"oversized":"' + b"x" * 70_000 + b'"}\n')


def run(args, installation):
    root = installation / "conversation"
    case = fixture(root)
    lifecycle_fixtures.install_runner_test_patches(case)

    def compose(arguments, console, session_ownership):
        backend = RecordingRetainedBackend()
        backend.selection_navigation = contextlib.nullcontext
        runtime = Runner(
            replace(runner_inputs.make_inputs(root, session_id=arguments.session_id),
                    startup_instruction_path=None, startup_run_mode="task-run"),
            console=Console(stdout=io.StringIO(), stderr=io.StringIO()), session_ownership=session_ownership,
            model_catalog_loader=lambda _: (model_fixtures.catalog_entry("gpt-5.4-mini"),),
            account_status_reader=lambda *_a, **_k: account_fixtures.available_account_result(),
            interactive_backend_factory=lambda _: InteractiveBackendStartup(
                backend, (), "retained", backend.backend_name, True, "", ""))
        advise(case, runtime)
        prepare = runtime.prepare_interactive_startup

        def prepared():
            result = prepare()
            if isinstance(result, Exception):
                report(installation, result)
            return result

        runtime.prepare_interactive_startup = prepared
        runtime.console = console
        runtime.attach_local_control(channel)
        return runtime

    def construct(arguments, console, *, session_ownership=None, **_):
        try:
            return compose(arguments, console, session_ownership)
        except Exception as error:
            report(installation, error)
            raise

    with local_control_launch(args) as channel:
        threading.Thread(target=overflow, args=(channel, installation / "signals" / ("overflow-" + args.session_id)),
                         daemon=True).start()
        run_interactive(args, runtime_factory=construct)


if __name__ == "__main__":
    installation = Path(__file__).resolve().parents[2]
    try:
        if sys.argv[1:] == ["seed"]:
            seed(installation)
        else:
            run(build_parser(run_only=True).parse_args(), installation)
    except Exception as error:
        report(installation, error)
        raise
