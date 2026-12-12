"""Disposable Hub terminal with the Runner test catalog and real settings owner."""
import json
import os
from pathlib import Path
import sys
from unittest.mock import patch

from runner import cli
from runner.lifecycle import Runner
from tests.support.model_fixtures import initialization_catalog


def prepare_catalog(runner, state):
    runner._model_catalog = initialization_catalog(state.agent.agent_id)
    runner._model_catalog_status = "available"


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[2]
    git = Path(json.loads((root / "signals/toolchain.json").read_bytes())["git"])
    os.environ.update(GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1",
                      GIT_ALLOW_PROTOCOL="file", GIT_TERMINAL_PROMPT="0")
    os.environ["PATH"] = str(git.parent) + os.pathsep + os.environ["PATH"]
    os.environ.pop("AGENT_RUNNER_CONFIG_PATH", None)
    if sys.argv[1:] == ["--prepare"]:
        from runner.configuration.runner_settings import capture_agent, persist_agent, runner_settings_path
        settings = runner_settings_path(root)
        assert settings.is_relative_to(root) and not settings.exists()
        persist_agent(capture_agent(settings), "codex")
        # Converge startup settings once before the tab and standby launch together.
        cli.resolve_runner_startup_config(root, cli_model=None, cli_reasoning_effort=None, config_path=None)
        raise SystemExit(0)
    args = cli.build_parser(run_only=True).parse_args()
    assert args.command == "run" and Path(args.repo_root).resolve() == root
    with patch.object(Runner, "_prepare_selection_model_catalog", prepare_catalog):
        raise SystemExit(cli.main())
