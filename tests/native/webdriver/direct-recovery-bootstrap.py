"""Run real Local Control and Direct handoff with two isolated, settled turns."""
import traceback
from dataclasses import replace
from pathlib import Path

from runner.cli import build_parser
from runner.interactive.bootstrap import run_interactive
from runner.presentation.terminal_history import RecordingScope, TerminalHistory
from runner.session.local_control.launch import local_control_launch
from runner.lifecycle import Runner
from tests.support.direct_transition import canonical_session, runtime_environment


def seed(root, mode):
    _, generation, records = canonical_session(root, "prior", profile_name="bailesx", run_mode=mode)
    record = records.require("exec-prior")
    record.state, record.turn_status = "exited", "completed"
    record.finished_at, record.exit_code = "2026-11-08T00:00:00Z", 0
    records.save(record)
    records.save(replace(record, exec_run_id="earlier"))
    value = generation.load()
    value.execution.exec_run_ids.insert(0, "earlier")
    generation.save(value, expected_revision=value.persistence.revision)
    owner = dict(run_mode=mode, session_id="prior", direct_generation_id=value.direct_generation_id)
    path = generation.paths.root / "terminal_history.txt"
    capture = TerminalHistory()
    for turn in value.execution.exec_run_ids:
        capture.bind(RecordingScope("prior", path, path.with_name("presentation_journal.jsonl"),
            tuple(owner.items()), tuple(dict(owner, direct_turn_id=turn).items())))
        capture.append(f"{mode} turn {turn}\n" + "".join(f"{turn} line {i}\n" for i in range(48)))
        capture.retire()


def run(args, installation):
    root = installation / "conversation"
    if not root.exists():
        root.mkdir()
        seed(root, (installation / "signals/mode").read_text(encoding="ascii"))
    def construct(arguments, console, **kwargs):
        runtime = factory(arguments, console, **kwargs)
        runtime.console = console
        runtime.attach_local_control(channel)
        return runtime

    with local_control_launch(args) as channel, runtime_environment(
            root, on_input=Runner._read_interactive_instruction) as (factory, _, _):
        run_interactive(args, runtime_factory=construct)


if __name__ == "__main__":
    installation = Path(__file__).resolve().parents[2]
    try:
        run(build_parser(run_only=True).parse_args(), installation)
    except Exception:
        (installation / "signals/error").write_text(traceback.format_exc(), encoding="utf-8")
        raise
