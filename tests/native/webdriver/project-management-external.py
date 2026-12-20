"""Script external GitHub and Git transport in the disposable native Runner only."""
import io
import os
import subprocess
import sys
import urllib.request
from pathlib import Path

root = Path(sys.prefix).resolve().parents[2]
peer = root / "temp" / "external-fixture"
transport = peer / "temp" / "native-transport"
os.environ["GIT_CONFIG_GLOBAL"] = str(transport / "gitconfig")
os.environ["GIT_CONFIG_NOSYSTEM"] = "1"
os.environ["GIT_ALLOW_PROTOCOL"] = "file"
os.environ["PATH"] = str(transport) + os.pathsep + os.environ["PATH"]

account = '{"id":202,"login":"owner","type":"User"}'
original_urlopen = urllib.request.urlopen


def fixture_urlopen(request, *args, **kwargs):
    url = request.full_url if isinstance(request, urllib.request.Request) else str(request)
    if url == "https://api.github.com/users/owner":
        reply = io.BytesIO(account.encode())
        reply.status = 200
        return reply
    if url.startswith("https://api.github.com/"):
        raise ValueError("No scripted GitHub API response for this request")
    return original_urlopen(request, *args, **kwargs)


urllib.request.urlopen = fixture_urlopen


class LocalGitPeer(subprocess.Popen):
    def __init__(self, args, *rest, **options):
        if isinstance(args, (tuple, list)) and Path(args[0]).stem.lower() == "gh":
            assert options.get("env", {}).get("GH_TOKEN") == "fixture-token"
            if args[1] == "api" and args[-1] in ("user", "users/owner", "user/orgs?per_page=100"):
                body = "[]" if args[-1].startswith("user/orgs") else account
                prefix = "HTTP/2.0 200 Fixture\nX-OAuth-Scopes: repo\n\n" if "--include" in args else ""
                args = [sys.executable, "-c", "import sys; print(sys.argv[1])", prefix + body]
            elif args[1] == "api" and args[-1] == "repos/owner/test-repository":
                exists = (transport / "remote-created").exists()
                status = "200" if exists else "404"
                body = '{"id":101,"name":"test-repository"}' if exists else '{"message":"Not Found"}'
                reply = f"HTTP/2.0 {status} Fixture\n\n{body}"
                args = [sys.executable, "-c", "import sys; print(sys.argv[1]); sys.exit(int(sys.argv[2]))",
                        reply, str(0 if exists else 1)]
            else:
                args = [sys.executable, str(transport / "gh.py"), *args[1:]]
        # Configure the local rewrite only for the network effect. Canonical origin
        # configuration and credential authority are still validated by Runner.
        if isinstance(args, (tuple, list)) and args[0] == "git" and any(
                word in ("push", "fetch", "ls-remote") for word in args[1:]):
            args = [args[0], "-c",
                    f"url.{(peer / 'remote.git').as_uri()}.insteadOf=https://github.com/owner/test-repository.git",
                    *args[1:]]
        super().__init__(args, *rest, **options)


subprocess.Popen = LocalGitPeer

def install_workspace_tools():
    from runner.project_management.components.tools import catalog, reconcile

    from runner.commands.project import baseline
    from runner.project_management import workspace_components, management_settings

    def comparison(source):
        def compare(*args, **kwargs):
            if (root / "temp/comparison-fault").exists():
                raise OSError("Component source unavailable in fixture")
            return source(*args, **kwargs)
        return compare

    baseline.load_catalog = comparison(baseline.load_catalog)
    workspace_components.management_catalog = comparison(workspace_components.management_catalog)
    original_view = management_settings.SettingsDraft.view

    def view(self):
        if (root / "temp/comparison-fault").exists():
            for stage in ("first", "second"):
                self.session.presentation_diagnostics.record(
                    OSError("display failure " + stage), "fixture.display", stage=stage)
        return original_view(self)

    management_settings.SettingsDraft.view = view
    original_tools = catalog.tool_declarations
    tools = tuple(catalog.ToolDeclaration(key, key, "resources/" + key,
        ".project-config/tools/" + key, ("main.py",), workspace=True,
        review_domain_label="Fixture", review_domain_order=0) for key in ("alpha", "beta"))

    def fixture_tools():
        return original_tools() + (tools if (root / "resources/alpha/main.py").is_file() else ())

    catalog.tool_declarations = reconcile.tool_declarations = fixture_tools
    original_copy = reconcile.copy_file_with_preservation

    def fixture_copy(source, target, *args, **kwargs):
        if target == root / tools[1].target_path / "main.py" and (root / "temp/fail-beta").exists():
            raise OSError("second copy failed")
        return original_copy(source, target, *args, **kwargs)

    reconcile.copy_file_with_preservation = fixture_copy

if (root / "temp" / "workspace-probe").is_file():
    def on_management_ready(frame, event, _value):
        if (event == "return" and frame.f_code.co_name == "__init__" and
                frame.f_globals.get("__name__") == "runner.project_management.management"):
            sys.setprofile(None)
            install_workspace_tools()

    sys.setprofile(on_management_ready)


if (root / "temp" / "registration-recovery-probe").is_file():
    def consume_marker(name):
        try:
            (root / "temp" / name).unlink()
        except FileNotFoundError:
            return False
        return True

    def install_refresh_failure(frame, event, _value):
        if (event != "return" or frame.f_code.co_name != "__init__" or
                frame.f_globals.get("__name__") != "runner.project_management.management"):
            return
        sys.setprofile(None)
        if (root / "temp/migration-provider").is_file():
            import json
            from types import SimpleNamespace
            from runner.agents.codex.services import CodexAppServerServices
            from tests.test_issue_run_role_app_server import _RoleLease, _Manager

            def scripted_manager(*_args, **_kwargs):
                lease = _RoleLease()
                manager = _Manager(lease)
                manager.shutdown_all = lambda: SimpleNamespace(resource_settlement_complete=True, exact_processes_absent=True)

                def output(method, params=None, **kwargs):
                    context, = (root / "runs/project-structure").glob("*/project_migration/context.json")
                    edits = [dict(path="App/build.js", before='build(".")', after='build("App")')]
                    result = dict(invocation_id=json.loads(context.read_bytes())["invocation_id"], blocked="", edits=edits)
                    (context.parent / "result/edits.json").write_bytes(json.dumps(result).encode())
                    return _RoleLease.begin_request(lease, method, params, **kwargs)

                lease.begin_request = output
                return manager

            CodexAppServerServices.manager_factory = scripted_manager
        management = frame.f_locals["self"]
        original_refresh = management.handlers["registration.refresh"]

        def fixture_refresh(draft_id, interaction_id):
            if (management.registration.draft(draft_id).view()["screen"] == "registration_recovery"
                    and consume_marker("exit-registration-refresh")):
                os._exit(19)
            return original_refresh(draft_id, interaction_id)

        management.handlers["registration.refresh"] = fixture_refresh

        from runner.commands.project.project_settings import ProjectSettingsSession
        from runner.commands.project.new_project import NewProjectSession
        from runner.commands.project.link_existing import LinkExistingProjectSession
        from runner.project_management.coordination import ProjectManagementOperation

        original_checkpoint = ProjectManagementOperation.checkpoint
        original_settings_refresh = ProjectSettingsSession._refresh_after_apply

        def fixture_checkpoint(self, boundary, payload):
            original_checkpoint(self, boundary, payload)
            if (self.request.accepted_intent["operation"] == "settings_apply" and boundary == "configuration_started"
                    and consume_marker("exit-settings-apply")):
                os._exit(20)
            # Interrupt after publication and local installation, before registration settlement.
            if boundary == "structure_local" and consume_marker("exit-structure-apply"):
                os._exit(21)

        def fixture_settings_refresh(self, keep_package):
            if consume_marker("fail-settings-refresh"):
                raise OSError("Controlled Settings view refresh failure")
            return original_settings_refresh(self, keep_package)

        ProjectManagementOperation.checkpoint = fixture_checkpoint
        ProjectSettingsSession._refresh_after_apply = fixture_settings_refresh

        def interrupt_registration(session_type, checkpoints):
            original = session_type._observe_work

            def observe(self, event, work, **presentation):
                original(self, event, work, **presentation)
                marker = checkpoints.get((event, work))
                if marker and consume_marker(marker):
                    os._exit(21)

            session_type._observe_work = observe

        interrupt_registration(NewProjectSession, {("completed", "settings"): "exit-new-registration"})
        interrupt_registration(LinkExistingProjectSession, {
            ("completed", "link_scaffold"): "exit-link-registration",
            ("started", "link_scaffold"): "exit-link-before-scaffold",
        })
        original_prepare = LinkExistingProjectSession._prepare_unpublished_link

        def prepare_unpublished(self, pending):
            if consume_marker("fail-link-recovery-preparation"):
                from runner.errors import RunnerError
                raise RunnerError("FIXTURE_LINK_RECOVERY_BLOCKED", "link_recovery", "prepare_unpublished_link",
                                  actual_result="Controlled Link recovery preparation failure.")
            return original_prepare(self, pending)

        LinkExistingProjectSession._prepare_unpublished_link = prepare_unpublished

    sys.setprofile(install_refresh_failure)


if (root / "temp" / "buildweave-probe").is_file():
    def install_release_peer(frame, event, _value):
        if (event != "return" or frame.f_code.co_name != "__init__" or
                frame.f_globals.get("__name__") != "runner.project_management.management"):
            return
        sys.setprofile(None)
        from runner.commands.project import build_release, build_system_entry
        from runner.project_management.release_pipeline import ReleaseError

        launches = 0

        def open_desktop(*_arguments, cancellation):
            nonlocal launches
            launches += 1
            if launches == 1 and cancellation.wait(20):
                raise ReleaseError("CANCELLED_BEFORE_EXECUTION")
            raise ReleaseError("BUILDWEAVE_PROBE_LAUNCH_FAILED", details={
                "reason": "Fixture launcher failed", "next_action": "Inspect fixture launcher",
                "cause": {"winerror": 5},
            })

        build_release.buildweave_ready = lambda *_: True
        build_system_entry.open_desktop = open_desktop

    # Install after the isolated Runner initializes its canonical management owner.
    sys.setprofile(install_release_peer)

