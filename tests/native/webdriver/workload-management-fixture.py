"""Create disposable workload artifacts in the selected existing Runner installation."""

import json
from pathlib import Path
import re
import sys

root = Path(sys.argv[1]).resolve(strict=True)
identity = sys.argv[2]
if not re.fullmatch(r"hub-probe-[a-f0-9]{32}-long-workload-identity", identity):
    raise ValueError("Expected the probe's unique workload identity")
sys.path.insert(0, str(root))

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
fixture.unit("direct-run", identity)
fixture.direct_generation(identity, last_used="2026-05-01T12:00:00Z")
archive = exports.output_root / exports.archive_name(unit)
print(json.dumps({"workload": str(owned[0]), "session": str(owned[1]), "archive": str(archive)}))
