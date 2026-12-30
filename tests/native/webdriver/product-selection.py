"""Seed only the native case's disposable installation."""
from pathlib import Path
import sys

from tests.support import composition, design_advisor
from tests.support.package_lifecycle_acceptance import initialize_git, git
from runner.configuration.document_store import write_document
from runner.configuration.runner_settings import runner_settings_path
from runner.design_run import applicability
from runner.design_run.concept import Project, encode, identity
from runner.scm.backends.git.project_setup import state

root = Path(sys.argv[1]).resolve()
assert root == Path.cwd() and root.name == "project-fixture"
composition.WORKSPACE = Path(sys.argv[2])
domain = "web-app-ui"
library = design_advisor.library(root / "design", domain=domain)
(root / "local/profiles/codex/accounts/fixture").mkdir(parents=True)
write_document(runner_settings_path(root), dict(agent="codex", design_knowledge_library=str(library)))
for name in ("Game", "Blank"):
    composition.prepare(root, name, name)
    state.publish(root, name, dict(management_mode="local", default_branch="main"))
    repo = root / name
    initialize_git(repo)
    if name == "Blank":
        continue
    project = Project.open(root, name)
    entries = {}
    for key in ("main", "minigame"):
        path = repo / project.document_path(domain, key)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(encode(dict(identity(domain), direction="Ink on paper",
            decisions=[dict(kind="must", guidance="Black headings")])))
        entries[key] = applicability.entry(domain, key, ["home" if key == "main" else "play"])
    index = repo / project.index_path(domain)
    index.parent.mkdir(parents=True, exist_ok=True)
    index.write_bytes(encode(dict(identity(domain), concepts=entries)))
    git(repo, "add", ".")
    git(repo, "commit", "-qm", "Registered design choices")
