
"""Disposable registered workspace and controlled Runner queue predecessor."""
import sys
from pathlib import Path

root = Path(sys.argv[2]).resolve()
if sys.argv[1] in {"register", "register-godot"}:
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
    if sys.argv[1] == "register-godot":
        roaming = root / "temp" / "Roaming"
        roaming.mkdir(parents=True)
        packages = root / "local/runtime/python-env/Lib/site-packages"
        (packages / "hub-godot-data.pth").write_text(
            f"import os; os.environ['APPDATA'] = {ascii(str(roaming))}\n", encoding="ascii")
        (source / "project.godot").write_bytes(b"[application]\n")
        subprocess.run(["git", "add", "project.godot"], cwd=source, check=True)
        subprocess.run(["git", "commit", "-qm", "Godot source"], cwd=source, check=True)
        sys.exit(0)
    from tests.support.project_setup_scm import native_git_setup_environment

    transport = root / "temp" / "external-fixture"
    native_git_setup_environment(transport, root, new_project=True)
    packages = root / "local/runtime/python-env/Lib/site-packages"
    external = Path(__file__).with_name("project-management-external.py")
    (packages / "sitecustomize.py").write_bytes(external.read_bytes())
elif sys.argv[1] == "repository":
    from runner.scm.backends.git.project_setup import state
    from runner.storage.json_persistence import load_json, dump_json
    from tests.support.package_lifecycle_acceptance import initialize_git, git

    checkout = root / "shared"
    checkout.mkdir()
    registry = root / "local/config/projects.json"
    document = load_json(registry)
    for name in ("Game", "Other"):
        (root / name).rename(checkout / name)
        entry = document["projects"][name]
        for key in ("project_root", "source_root", "project_docs_root", "unity_root"):
            entry[key] = "shared/" + entry[key]
        entry["git_root"] = "shared"
        state.publish(root, name, dict(management_mode="remote", transport="https",
            visibility="private", default_branch="main", repository_name="previous"))
        folder = state.settings_path(root, name).parent
        dump_json(folder / "github.credentials.json", dict(github_owner="owner", github_token="fixture-token"))
        dump_json(folder / "auto_commit_publish.json", dict(enabled=name == "Other"))
    initialize_git(checkout)
    git(checkout, "remote", "add", "origin", "https://github.com/owner/observed.git")
    dump_json(registry, document)
elif sys.argv[1] == "managed":
    from runner.configuration.runner_settings import runner_settings_path
    from runner.project_management import repositories
    from runner.scm.backends.git.project_setup.state import publish
    from tests.support.package_lifecycle_acceptance import initialize_git
    from tests.test_issue_run_role_app_server import _RoleLease, _Manager

    (root / "Game/build.js").write_bytes(b'build(".")')
    initialize_git(root / "Game")
    publish(root, "Game", dict(management_mode="local", default_branch="main"))
    repositories.apply(repositories.review(root, "Game"), {}, {})
    (root / "local/profiles/codex/accounts/fixture").mkdir(parents=True)
    runner_settings_path(root).write_bytes(b'{"agent":"codex"}')
    (root / "temp/registration-recovery-probe").touch()
    (root / "temp/migration-provider").touch()
elif sys.argv[1] == "seed-new-reuse":
    from runner.storage.json_persistence import dump_json, load_json

    registry = root / 'local/config/projects.json'
    document = load_json(registry)
    document['projects']['fresh-project'] = {
        'project_root': 'test-repository', 'registration_state': 'completed', 'registration_id': 'a' * 32,
    }
    configuration = root / 'local/config/projects/fresh-project'
    configuration.mkdir()
    (configuration / 'marker').write_bytes(b'old configuration')
    assert not (root / 'test-repository').exists()
    dump_json(registry, document)
elif sys.argv[1] == "settle-update":
    import json
    from runner.project_management.coordination import ProjectManagementQueue

    queue = ProjectManagementQueue(root)
    outcome = sys.argv[3]
    if outcome == "partial":
        import os
        import time
        from runner.project_management import update_notifications

        # Installation readiness precedes the advisory subscription on a fresh Hub.
        deadline = time.monotonic() + int(sys.argv[4]) / 1000
        prefix = update_notifications._prefix(queue.key)
        while not any(name.startswith(prefix) for name in os.listdir(update_notifications.PIPE_ROOT)):
            if time.monotonic() >= deadline:
                raise TimeoutError("No Project Update watcher for the disposable Runner")
            time.sleep(int(sys.argv[5]) / 1000)
    if outcome == "success":
        request = queue.update_request(sys.argv[4])
        if not queue.recover_update(request, retry=True):
            raise RuntimeError("Original update still owned")
    else:
        project = "CoreLinkAction" if outcome == "rejected" else "CrackleMe"
        request = queue.register(dict(project=project, operation="project_update", target=str(root / project)))
    results = {
        "partial": dict(status="FAILURE", written_paths=["fixture"], failure_reason="Partial change"),
        "rejected": dict(status="FAILURE", failure_code="PROJECT_UPDATE_TARGET_CONFLICT"),
        "success": dict(status="SUCCESS", written_paths=["fixture"]),
    }
    with queue.operation(request) as operation:
        operation.running()
        operation.finish(results[outcome])
    record, = queue.snapshot(request.request_id)
    print(json.dumps([request.request_id, record["completed_at"], outcome]))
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
elif sys.argv[1] == "registration-recovery":
    from runner.project_management.configuration_drafts import ConfigurationDraftStore
    from runner.project_management.management_registration import RegistrationWorkflow

    for kind, field, name in (
        ("new", "__project_id__", "Studio/First"),
        ("new", "__project_id__", "Second"),
        ("link", "__link_project_id__", "Studio/Linked"),
    ):
        workflow = RegistrationWorkflow(root, None, kind, lambda event: None)
        view = workflow.view()
        if view["screen"] == "registration_recovery":
            workflow.invoke("fresh", view["interaction_id"])
            workflow.close()
            view = workflow.view()
        workflow.invoke(field, view["interaction_id"])
        workflow.close()
        receipt = workflow.submit(name, workflow.view()["interaction_id"])
        workflow.close()
        operation, = workflow.operations(receipt["operation_id"])
        assert operation["outcome"] == "success", operation
    broken = ConfigurationDraftStore(root).root / ("f" * 32 + ".json")
    broken.write_text("{", encoding="utf-8")
elif sys.argv[1] in {"block-new", "unblock-new"}:
    from runner.project_management.new_initialization import NewProjectInitialization

    guard = NewProjectInitialization(root, sys.argv[3], sys.argv[4]).lock_path(".attempt.lock")
    backup = root / "temp" / "new-guard-preimage"
    if sys.argv[1] == "block-new":
        guard.rename(backup)
        guard.touch(exist_ok=False)
    else:
        assert guard.stat().st_size == 0
        backup.replace(guard)
elif sys.argv[1] == "reset-link-source":
    import subprocess
    from tests.support import project_fixtures

    source = root / "sources" / "Reset"
    source.mkdir()
    project_fixtures._init_git_project(None, source)
    subprocess.run(["git", "-C", str(source), "remote", "add", "origin",
                    "https://github.com/example/reset.git"], check=True)
else:
    raise ValueError("Unknown disposable Project Management fixture action")
