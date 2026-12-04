"""Run the installed retained writer and replay owner on distinct native PTYs."""
import io
import json
import os
from pathlib import Path
import sys

root, journal = map(Path, sys.argv[1:3])
mode = sys.argv[3]
sys.path.insert(0, str(root))

from runner.interactive.main_buffer_surface import MainBufferTerminalSurface
from runner.interactive.terminal_control import terminal_control
from runner.platform.terminal import CURRENT_TERMINAL_PLATFORM
from runner.presentation.console import Console
from runner.presentation.replay import ReplaySource
from runner.recovery.replay import RecoveryReplayDelivery
from tests.support.platform.windows_native_console_observer import NativeConsoleObserver
from tests.test_presentation_replay import ReplayTests

assert (root / "src/runner/__init__.py").samefile(sys.modules["runner"].__file__)
assert (root / "local/runtime/python-env").samefile(sys.prefix)
os.environ.pop("NO_COLOR", None)
owner, history = ReplayTests().fixture(journal, "task-run")
screen = terminal_control(sys.stdout, input_stream=sys.stdin)
surface = MainBufferTerminalSurface(output=sys.stdout, terminal_control_owner=screen)
if mode == "live":
    surface.output_queue.terminal_history = history

surface.start()
try:
    assert surface.wait_until_first_render()
    if mode == "live":
        for _ in range(2):
            revision = surface.metrics.render_transaction_count
            surface.append_styled_output((("class:presentation-success", "identical live publication"),))
            assert surface.wait_until_render_transaction(revision + 1)
        unplaced = Console(stdout=io.StringIO())
        unplaced.terminal_history = history
        unplaced.styled_output((("", "missing historical publication"),), plain_text="missing historical publication")
    elif mode == "replay":
        history.retire()
        delivery = RecoveryReplayDelivery(ReplaySource(journal, owner))
        assert delivery.deliver(Console(stdout=sys.stdout, output_sink=surface))["status"] == "displayed"
        size = os.get_terminal_size(sys.stdout.fileno())
        surface.write_input_protocol("".join(f"successor output {i}\r\n" for i in range(size.lines + 1)))
    else:
        raise ValueError(mode)
finally:
    surface.close()
    history.retire()

if mode == "replay":
    control = terminal_control(sys.stdout, input_stream=sys.stdin)
    observer = NativeConsoleObserver()
    try:
        CURRENT_TERMINAL_PLATFORM.write_terminal_payload(
            sys.stdout, "\x1b[1;38;2;17;34;51m\x1b7\x1b[A\x1b8fixture-tail")
        state = observer.capture("after-replay")
        left, top, *_ = state["viewport"]
        x, y = state["cursor"]
        (journal / "cursor.json").write_text(json.dumps([x - left, y - top]), encoding="utf-8")
    finally:
        observer.close()
        assert control.reset_native_mode()
