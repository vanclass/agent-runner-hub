"""Create disposable workload artifacts in the selected existing Runner installation."""

from datetime import datetime, timezone
import json
from pathlib import Path
import re
import sys

root = Path(sys.argv[1]).resolve(strict=True)
identity = sys.argv[2]
if not re.fullmatch(r"hub-probe-[a-f0-9]{32}-long-workload-identity", identity):
    raise ValueError("Expected the probe's unique workload identity")
sys.path.insert(0, str(root))

if len(sys.argv) > 3 and sys.argv[3] in (
    "selected-actions", "seed-recover-warning", "cleanup-actions", "verify-reissue", "check-settlement-notifications",
    "notification-project", "paused-task", "seed-settlement-batch",
):
    from runpy import run_path

    run = run_path(str(Path(__file__).with_name("workload-actions-fixture.py")))["run"]
    run(root, identity, sys.argv[3], sys.argv[4:])
    raise SystemExit(0)

from runner.storage import RunnerStoragePaths
from runner.workload_management.cleanup import WorkloadCleanup
from runner.workload_management.exports import WorkloadExports
from runner.workload_management.inventory import WorkloadIdentity
from tests.support.workload_cleanup import WorkloadCleanupFixture

fixture = WorkloadCleanupFixture()
fixture.repo = root
fixture.storage = RunnerStoragePaths(root)
fixture.owner = WorkloadCleanup(fixture.storage)
unit = WorkloadIdentity("direct-run", identity)
exports = WorkloadExports(fixture.storage)
owned = [exports.source_root(unit), fixture.storage.canonical_session_root(identity)]
if any(path.exists() or path.resolve() != path or not path.is_relative_to(root) for path in owned):
    raise RuntimeError("Probe paths must be new canonical Runner-owned paths")
result = {}
if len(sys.argv) == 3:
    fixture.unit("direct-run", identity)
    last_used = datetime.now(timezone.utc).isoformat()
    fixture.direct_generation(identity, last_used=last_used)
    result["lastUsed"] = last_used
else:
    from unittest.mock import patch
    from runner.agents.codex.provider import CodexAgentProvider
    from tests.support.direct_transition import canonical_session

    profile = CodexAgentProvider().profiles.resolve(root, sys.argv[3])
    expected = root / "local" / "profiles" / "codex" / "accounts" / profile.name
    if profile.home.resolve() != expected.resolve():
        raise RuntimeError("Unexpected native probe profile location")
    # Seed retained evidence only. The helper's test-environment writer is unused here.
    with patch("tests.support.runner_inputs.make_inputs", return_value=None):
        canonical_session(root, identity, profile_name=profile.name, run_mode="pure-direct-run")
archive = exports.output_root / exports.archive_name(unit)
print(json.dumps({**result, "workload": str(owned[0]), "session": str(owned[1]), "archive": str(archive)}))
