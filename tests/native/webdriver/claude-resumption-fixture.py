"""Display the installed Runner's existing controlled Claude fixture through ConPTY."""
from contextlib import contextmanager
import os
from pathlib import Path
import sys
import time
import unittest
from unittest.mock import patch

root, signals = map(Path, sys.argv[1:3])
timeout = float(sys.argv[3])
sys.path.insert(0, str(root))

from runner.interactive import retained_backend
from runner.interactive.terminal_control import terminal_control
from runner.platform.terminal import CURRENT_TERMINAL_PLATFORM
from tests.test_claude_auto_resume import ClaudeTaskAutoResumeTests


def gate(name):
    (signals / (name + ".ready")).touch(exist_ok=False)
    deadline = time.monotonic() + timeout
    while not (signals / (name + ".release")).is_file():
        if time.monotonic() >= deadline:
            raise TimeoutError(f"displayed Hub did not observe {name}")
        time.sleep(0.025)


class Output:
    def __getattr__(self, name):
        return getattr(CURRENT_TERMINAL_PLATFORM, name)

    def exclusive_console_size(self, _stream):
        return CURRENT_TERMINAL_PLATFORM.exclusive_console_size(sys.stdout)

    def write_terminal_payload(self, stream, value):
        CURRENT_TERMINAL_PLATFORM.write_terminal_payload(sys.stdout, value)
        stream.write(value)


class DisplayFixture(ClaudeTaskAutoResumeTests):
    @contextmanager
    def retained_terminal(self, runner, state):
        build = retained_backend.build_retained_interactive_backend

        def build_native(**kwargs):
            control = terminal_control(sys.stdout, input_stream=sys.stdin)
            assert control.capabilities.cursor_movement
            size = os.get_terminal_size(sys.stdout.fileno())
            return build(**(kwargs | {
                "terminal_platform": Output(),
                "terminal_control_owner": control,
                "terminal_size_provider": lambda: (size.lines, size.columns),
            }))

        with patch.object(retained_backend, "build_retained_interactive_backend", side_effect=build_native):
            with super().retained_terminal(runner, state) as (surface, output):
                wait = surface.wait_until_render_transaction

                def displayed_pause(*args, **kwargs):
                    settled = wait(*args, **kwargs)
                    if settled and any("Paused" in row and "Auto Resume" in row for row in surface.last_physical_frame.rows):
                        gate("paused")
                    return settled

                surface.wait_until_render_transaction = displayed_pause
                yield surface, output

    def resumed_events(self, surface):
        events = super().resumed_events(surface)
        first = next(events)
        gate("working")
        yield first
        yield from events


if __name__ == "__main__":
    assert (root / "src/runner/__init__.py").samefile(sys.modules["runner"].__file__)
    assert (root / "local/runtime/python-env").samefile(sys.prefix)
    os.environ.pop("NO_COLOR", None)
    name = "test_task_6372_exhaustion_arms_reset_wait_and_rearms_at_the_configured_interval"
    result = unittest.TextTestRunner(stream=sys.stderr).run(DisplayFixture(name))
    raise SystemExit(0 if result.wasSuccessful() else 1)
