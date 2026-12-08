
"""Disposable registered workspace and controlled Runner queue predecessor."""
import sys
from pathlib import Path

root = Path(sys.argv[2]).resolve()
if sys.argv[1] == "register":
    import subprocess
    from tests.support import composition, project_fixtures

    composition.WORKSPACE = Path(sys.argv[3]).resolve()
    composition.prepare(root)
    composition.prepare(root, "Other", "Other")
    source = root / "sources" / "Existing"
    source.mkdir(parents=True)
    project_fixtures._init_git_project(None, source)
    subprocess.run(["git", "-C", str(source), "remote", "add", "origin",
                    "https://github.com/example/source.git"], check=True)
    from tests.support.project_setup_scm import native_git_setup_environment

    transport = root / "temp" / "external-fixture"
    native_git_setup_environment(transport, root, new_project=True)
    packages = root / "local/runtime/python-env/Lib/site-packages"
    external = Path(__file__).with_name("project-management-external.py")
    (packages / "sitecustomize.py").write_bytes(external.read_bytes())
elif sys.argv[1] == "hold":
    from runner.project_management.coordination import ProjectManagementQueue

    queue = ProjectManagementQueue(root)
    request = queue.register(dict(project="Other", operation="settings_apply"))
    with queue.operation(request) as operation:
        operation.running()
        print(request.request_id, flush=True)
        sys.stdin.read()
elif sys.argv[1] == "owner":
    import json
    import sqlite3
    from runner.project_management.coordination import QUEUE_PATH
    from runner.resource_coordination.model import ProcessIdentity

    with sqlite3.connect((root / QUEUE_PATH).as_uri() + "?mode=ro", uri=True) as db:
        owner, = db.execute("SELECT owner FROM requests WHERE request_id = ?", (sys.argv[3],)).fetchone()
    identity = ProcessIdentity.parse(json.loads(owner))
    print(json.dumps(dict(identity=identity.payload(), presence=identity.observe(exact=True))))
elif sys.argv[1] == "unlink":
    from runner.project_management.registration_connection import review_unlink

    review_unlink(root, sys.argv[3]).apply()
else:
    raise ValueError("Expected register, hold, owner or unlink")
