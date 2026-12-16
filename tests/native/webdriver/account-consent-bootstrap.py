"""Production interactive Runner with a held Direct App Server peer and empty profiles."""
from dataclasses import replace
import json
import os
from pathlib import Path
import time
import traceback
from unittest.mock import patch

from runner.agents.codex.execution.direct import AppServerThreadTurnBackend
from runner.agents.codex.runtime.managed_runtime.version_check import ManagedRuntimeVersionCheckResult
from runner.cli import build_parser
from runner.configuration.direct_policy import DirectPolicyPreferences
from runner.interactive.bootstrap import run_interactive
from runner.interactive.retained_interaction import RetainedInteractionController
from runner.lifecycle import Runner
from runner.session.local_control.launch import local_control_launch
from runner.session.local_control.session_config import SessionConfigAPI
from tests.support import account_fixtures, model_fixtures, runner_inputs
from tests.support.app_server_fixtures import fixture_runtime_selection
from tests.support.direct_app_server import _Lease


def run(args, installation):
    assert Path(args.repo_root).resolve() == installation
    root = installation / "children" / args.session_id
    assert root.resolve().parent == installation / "children"
    root.mkdir(parents=True)
    inputs = replace(runner_inputs.make_inputs(root, session_id=args.session_id),
                     startup_instruction_path=None, startup_run_mode="direct-run", hub_presentation=True)
    preferences = DirectPolicyPreferences(root)
    assert preferences.path.resolve().is_relative_to(root)
    preferences.commit(preferences.read(), working_path=str(root), commit_selection=lambda: None)
    signals = installation / "signals"
    trace = signals / (args.session_id + ".jsonl")
    trace.touch(exist_ok=False)

    def record(**event):
        with trace.open("a", encoding="utf-8") as stream:
            print(json.dumps(event), file=stream)

    handle = SessionConfigAPI.handle

    def observe(api, request, *args, **kwargs):
        if request.action in {"plan", "confirm_reservation", "apply"}:
            record(action=request.action, desired=json.loads(request.desired_json),
                   plan=request.plan_id, revision=request.revision, request=kwargs.get("request_id"))
        return handle(api, request, *args, **kwargs)

    transition = Runner._transition_selected_account_profile

    def observed_transition(runtime, state, profile, **kwargs):
        previous = state.agent.profile.profile_name
        result = transition(runtime, state, profile, **kwargs)
        record(transition=kwargs.get("source"), previous=previous, current=state.agent.profile.profile_name)
        return result

    def observe_key(method, key):
        def dispatch(controller, *args, **kwargs):
            binding = controller._active_foreground_interaction()
            record(key=key or args[0], foreground=binding.identity if binding else None)
            return method(controller, *args, **kwargs)
        return dispatch

    controller = RetainedInteractionController
    class ControlledLease(_Lease):
        def __init__(self, name):
            super().__init__(instance_id=name, thread_id="thread-" + name)
            self.profile_name = name
            self.codex_home = root / "local/profiles/codex/accounts" / name

        def _publish_batch(self, thread_id, turn_id):
            method, params = self.requests[-1]
            assert method == "turn/start"
            record(turn=turn_id, thread=thread_id, profile=self.profile_name,
                   text=params["input"][0]["text"])
            super()._publish_batch(thread_id, turn_id)

    peer = ControlledLease("bailesx")
    receive = peer.next_notification
    deadline = time.monotonic() + 120

    def held(**kwargs):
        event = receive(**kwargs)
        if event.message["method"] == "turn/completed" and not (signals / "release").exists():
            from runner.agents.codex.app_server.errors import AppServerProtocolTimeout
            if not channel.closed and time.monotonic() < deadline:
                time.sleep(min(.05, kwargs["timeout_seconds"]))
                raise AppServerProtocolTimeout("APP_SERVER_NOTIFICATION_TIMEOUT", "Held fixture Turn")
        return event

    peer.next_notification = held
    followup = ControlledLease("bailesx2")

    class Accounts:
        def lease(self, profile_name, codex_home):
            selected = {p.profile_name: p for p in (peer, followup)}[profile_name]
            assert codex_home.resolve() == selected.codex_home.resolve()
            return selected

    def catalog(profile):
        record(catalog=profile.name)
        return (model_fixtures.catalog_entry("gpt-5.4-mini"),)

    def discovery(root_path, provider, services, profile, manager, **kwargs):
        assert root_path == root and profile.agent_id == "codex"
        return catalog(profile)

    def construct(arguments, console, *, session_ownership=None, **kwargs):
        runtime = Runner(inputs, console=console, session_ownership=session_ownership,
                         model_catalog_loader=catalog,
                         account_status_reader=lambda *a, **kw: account_fixtures.available_account_result(),
                         direct_execution_backend=AppServerThreadTurnBackend(Accounts))
        runtime.attach_local_control(channel)
        return runtime

    with local_control_launch(args) as channel, patch.object(SessionConfigAPI, "handle", observe), \
            patch.object(Runner, "_transition_selected_account_profile", observed_transition), \
            patch("runner.agents.composition.load_provider_model_catalog", discovery), \
            patch.object(controller, "_dispatch_foreground_number", observe_key(controller._dispatch_foreground_number, None)), \
            patch.object(controller, "_dispatch_foreground_back", observe_key(controller._dispatch_foreground_back, "Escape")), \
            patch("runner.agents.codex.app_server.managed.resolve_managed_app_server_runtime",
                  return_value=fixture_runtime_selection()), \
            patch("runner.agents.codex.runtime.managed_runtime.environment.CodexEnvironment.check_version",
                  return_value=ManagedRuntimeVersionCheckResult("1", "1", "up_to_date")):
        run_interactive(args, runtime_factory=construct)


if __name__ == "__main__":
    os.environ.pop("AGENT_RUNNER_CONFIG_PATH", None)
    installation = Path(__file__).resolve().parents[2]
    try:
        run(build_parser(run_only=True).parse_args(), installation)
    except Exception:
        (installation / "signals/error").write_text(traceback.format_exc(), encoding="utf-8")
        raise
