"""Seed and retire the exact disposable Project used by native workload probes."""

import json
import subprocess
from dataclasses import asdict
from pathlib import Path

from runner.agents.common.profile_lock import ProfileLock
from runner.commands.project.materialization import PROJECT_MANAGEMENT_LOCK_PATH
from runner.commands.project.registry import REQUIRED_PROJECT_PATHS
from runner.issue_run.paths import IssueRunPaths
from runner.configuration.reasoning import ReasoningPair
from runner.issue_run.worker_reasoning import freeze_settings
from runner.lifecycle_components.telegram_transport import TelegramNotificationTransport
from runner.platform.workload_cleanup import remove_residue, workload_lock
from runner.project_management.persistence import PROJECT_REGISTRY_PATH, project_state_root
from runner.session.target import TargetSpec
from runner.scm.core.discussion_source import (
    discussion_source_cleanup_claim, discussion_source_container, remove_discussion_source,
)
from runner.storage import RunnerStoragePaths
from runner.storage.json_persistence import dump_json, load_json
from runner.task.workload_store import TaskWorkloadStore
from tests.support.closed_settlement_fixtures import ClosedSettlementFixture
from tests.support.package_lifecycle_acceptance import git, initialize_git
from tests.support.recovery_scope_fixtures import create_issue_run
from tests.support.svn_task_fixtures import TaskFixtureLifecycle


def registration(root, project, source, *, remove=False):
    entry = {key: source.as_posix() for key in (*REQUIRED_PROJECT_PATHS, "git_root")}
    entry["project_environment_root"] = project_state_root(root, project).as_posix()
    path = root / PROJECT_REGISTRY_PATH
    with ProfileLock(root / PROJECT_MANAGEMENT_LOCK_PATH, timeout_seconds=10):
        registry = load_json(path)
        projects = registry["projects"]
        if remove:
            if project not in projects:
                return
            if projects.get(project) != entry:
                raise ValueError("Fixture registration changed before cleanup")
            del projects[project]
        else:
            if project in projects:
                raise ValueError("Fixture Project already registered")
            projects[project] = entry
        dump_json(path, registry)


def completed_fixture_turn(store, workload, payload, profile):
    """Model the completed prior Turn of a disposable suspended Task."""
    from runner.agents.codex.evidence import CodexExecRunEvidence
    from runner.agents.codex.state import CodexEvidenceService, codex_target_session_envelope
    from runner.state import ExecRunRecord, utc_now
    from runner.state.exec_run_store import ExecRunStore

    thread = "fixture-" + workload.task_workload_id
    execution = "fixture-main"
    now = utc_now()
    workload.target.agent_session = codex_target_session_envelope(
        thread_id=thread, resume_id=thread, source_exec_run_id=execution, profile_name=profile)
    workload.execution.exec_run_ids = [execution]
    workload.recovery.suspension.prior_exec_run_id = execution
    ExecRunStore(store.paths, task_workload_id=workload.task_workload_id).save(ExecRunRecord(
        exec_run_id=execution, session_id=payload["session_id"], task_workload_id=workload.task_workload_id,
        workflow_kind="task", cwd=payload["worktree_path"], per_turn_process_owned=False,
        state="exited", turn_status="completed", task_turn_operation_kind="main",
        task_turn_delivery_state="terminal_accepted", task_turn_terminal_accepted_at=now,
        task_turn_reconciliation_status="live_terminal", finished_at=now,
        agent_evidence=CodexEvidenceService().exec_run_envelope(CodexExecRunEvidence(
            execution_backend="app_server_thread_turn", profile_name=profile, thread_id=thread,
            resume_id=thread, app_server_turn_id="fixture-turn", app_server_instance_id="fixture-app",
            app_server_generation=1))))


def seed_task_recovery(closed, payload, source, account):
    from runner.agents.codex.provider import CodexAgentProvider
    from runner.state.model import TaskStartLifecycleCommands, TaskSuspensionContext
    from runner.task.preparation_progress import canonical_digest

    name = account[0]
    profile = CodexAgentProvider().profiles.resolve(closed.native.runtime_root, name)
    if profile.name != name:
        raise ValueError("Expected the owned Runner's observed Codex profile")
    closed.payload = payload
    closed.pause()
    store = closed.store
    store.claim()
    workload = store.load()
    workload.target.target_binding_state = "bound"
    workload.target.target_path = source.as_posix()
    workload.agent.profile.profile_name = profile.name
    workload.task.instruction_text = "Goal\nVerify the exact ZIP export of this disposable recovered Task."
    workload.task.task_start_commands = TaskStartLifecycleCommands(
        worktree_path=payload["worktree_path"], report_path=payload["report_path"],
    )
    workload.task.task_start_result_path = store.paths.task_start_result_path.as_posix()
    workload.recovery.suspension = TaskSuspensionContext(
        status="active", reason="fixture_paused", resume_phase="MAIN_EXEC",
        target_identity=workload.target.target,
        target_identity_sha256=canonical_digest(workload.target.target),
        worktree_path=payload["worktree_path"], report_path=payload["worktree_report_path"],
    )
    if account[1:] == ["completed-turn"]:
        completed_fixture_turn(store, workload, payload, name)
    store.save(workload, expected_revision=workload.persistence.revision)
    store.release(workload, reason="fixture_bound_for_recovery")


def seed(root, identity, *, include_settlement, project_only=False, recovery_account=None, settlement_count=0):
    storage = RunnerStoragePaths(root)
    project = "HubActions" + identity[10:22]
    target = {"owner": "Project", "project": project}
    scratch = root / "temp" / project
    source = scratch / "source"
    state_root = project_state_root(root, project)
    task_repo = storage.task_repository_root(storage.task_target_directory(target))
    for path in (scratch, state_root, task_repo):
        if path.exists() or path.resolve() != path or not path.is_relative_to(root):
            raise ValueError(f"Expected a new fixture-owned path: {path}")
    scratch.mkdir(parents=True)
    record = {"identity": identity, "project": project, "target": target, "scratch": str(scratch),
              "source": str(source), "stateRoot": str(state_root), "taskRepo": str(task_repo)}
    dump_json(scratch / "fixture.json", record)
    source.mkdir()
    (source / "a.txt").write_bytes(b"base\n")
    initialize_git(source)
    closed = ClosedSettlementFixture.__new__(ClosedSettlementFixture)
    closed.native = native = TaskFixtureLifecycle()
    closed.root = scratch
    closed.remote = scratch / "remote.git"
    subprocess.run(["git", "init", "--bare", str(closed.remote)], check=True, capture_output=True)
    git(source, "remote", "add", "origin", closed.remote.as_uri())
    git(source, "push", "-u", "origin", "main")
    native.owner = source
    native.runtime_root = root
    native.storage = storage
    native.target = TargetSpec("Project", project, "", "", "")
    native.namespace = storage.task_target_key(target)
    closed._configure_git_project_transport()
    registration(root, project, source)
    record["registered"] = True
    dump_json(scratch / "fixture.json", record)
    if project_only:
        return record
    for index in range(settlement_count or int(bool(include_settlement or recovery_account))):
        closed.state, payload, _ = native.start(identity if not index else f"{identity}-{index}")
        worktree = Path(payload["worktree_path"])
        location = storage.new_task_workload_location(
            payload["repository_namespace"], payload["task_number"], payload["task_workload_id"],
            target_key=Path(payload["task_root"]).parent.name)
        closed.store = TaskWorkloadStore(storage, location.identity, runner_session_id=payload["session_id"],
                                         location=location)
        if recovery_account:
            seed_task_recovery(closed, payload, source, recovery_account)
        else:
            closed.close()
            (worktree / "a.txt").write_bytes(b"disposable settlement content\n")
        record.update(task=payload["task_number"], workload=location.identity, worktree=str(worktree),
                      targetFolder=location.target_key)
        if settlement_count:
            record.setdefault("tasks", []).append({key: record[key] for key in ("task", "workload", "worktree", "targetFolder")})
        dump_json(scratch / "fixture.json", record)
    if recovery_account or settlement_count:
        return record
    original = create_issue_run(storage, target, source, 1)
    record["original"] = original.name
    dump_json(scratch / "fixture.json", record)
    paths = IssueRunPaths(original)
    paths.artifacts_root.mkdir(exist_ok=True)
    (paths.artifacts_root / "approved_requirements.md").write_bytes(b"Report the disposable probe identity.\n")
    # The unavailable model bounds the probe at provider admission after canonical allocation.
    configuration = {"model": "unavailable-" + project.lower(), "reasoning_effort": "high"}
    reasoning_path = scratch / "reasoning.json"
    dump_json(reasoning_path, {})
    snapshot = freeze_settings(original.name, reasoning_path, ReasoningPair(**configuration))
    state = load_json(paths.state_path)
    state["origin_selection"]["source_revision"] = git(source, "rev-parse", "HEAD")
    state["worker_reasoning"] = asdict(snapshot)
    dump_json(paths.state_path, state)
    record["configuration"] = configuration
    return record


def seed_issue_retry(issue_root, target, *, incomplete=False):
    from runner.configuration.target_scm import TargetScmIdentity
    from runner.issue_run.owners import IssueRunArtifactStore, IssueRunPathAuthority
    from runner.issue_run.state import digest_json, load_issue_run_state
    from runner.issue_run.state_codec import encode_issue_run_state
    from runner.issue_run.state_model import IssueRunArtifactRef, IssueRunLease, IssueRunRoleInvocationRecord, IssueRunWorkGroup
    from runner.issue_run.worker_reasoning import resolve_groups

    state = load_issue_run_state(issue_root)
    state.lifecycle.stage, state.lifecycle.status = "work_groups_audited", "work_groups_ready"
    state.front_end.phase = "WORK_GROUPS_READY"
    state.persistence.state_revision = 1980
    groups = state.work_group_collection.work_groups
    for index in range(1, 23):
        group = IssueRunWorkGroup(f"WG{index}", worker_reasoning_tier="medium", target=TargetScmIdentity(**target))
        group.instruction_digest = "a" * 64
        groups.append(group)
    authorities = resolve_groups(state.worker_reasoning, groups)
    for group in groups:
        group.worker_reasoning = authorities[group.work_group_id]
    execution = groups[2].execution
    if incomplete:
        from runner.issue_run.lifecycle_engine import PHASE_WORK_GROUP_BLOCKED
        execution.phase = PHASE_WORK_GROUP_BLOCKED
        dump_json(IssueRunPaths(issue_root).state_path, encode_issue_run_state(state))
        assert load_issue_run_state(issue_root).work_group_collection.work_groups[2].execution.phase == PHASE_WORK_GROUP_BLOCKED
        return
    control = execution.stage_control
    control.status = "retry_in_progress"
    payload = {"schema_version": "issue-run-stage-suspension-v2", "issue_run_id": issue_root.name,
               "work_group_id": "WG3", "candidate_generation": 1, "operation": "candidate_review",
               "cause": "network_transport", "classification": "network_transport",
               "execution_terminal_evidence": {"failure_detail": "Connection reset"}}
    control.suspension_id = payload["suspension_id"] = digest_json(payload)
    payload["authority_digest"] = digest_json(payload)
    store = IssueRunArtifactStore(issue_root, IssueRunPathAuthority())
    path, digest = store.write_json("hub/WG3.json", payload)
    control.suspension_path, control.suspension_digest = path, digest
    state.artifact_registry.artifacts["issue_run_stage_suspension:" + control.suspension_id] = IssueRunArtifactRef(
        "issue_run_stage_suspension", path, digest, payload["schema_version"])
    execution.persistence.state_revision = 116
    action = execution.action_authority
    action.work_group_id, action.candidate_generation = "WG3", 1
    action.status, action.action, action.action_id = "reserved", "INVOKE_REVISION_REVIEW", "review"
    active = execution.active_operation
    active.active_invocation_id, active.active_role = "prepared", "reviewer_revision"
    active.active_owner_id = "issue-run-mutation:" + issue_root.name
    active.active_lease_stage, active.active_lease_token = "role_invocation:prepared", "token"
    active.leases[active.active_lease_stage] = IssueRunLease(
        stage=active.active_lease_stage, token="token", owner_id=active.active_owner_id, holder_id="prepared")
    state.ownership.lineage.append({"claim_id": "prior", "event": "released", "runner_session_id": "historical-issue-1"})
    state.role_execution.role_invocations.append(IssueRunRoleInvocationRecord(
        "v1", "prepared", "reviewer_revision", "reviewer_revision", work_group_id="WG3",
        delivery_action_id="review", delivery_claim_id="prior", candidate_generation=1,
        prepared_state_revision=116, lease_stage=active.active_lease_stage,
        lease_holder_id="prepared", fencing_token="token"))
    dump_json(IssueRunPaths(issue_root).state_path, encode_issue_run_state(state))
    restored = load_issue_run_state(issue_root)
    assert len(restored.work_group_collection.work_groups) == 22
    prepared = restored.role_execution.role_invocations[-1]
    assert not prepared.delivery_admitted and not prepared.started_at


def seed_issue_pause(issue_root, session_id):
    from runner.issue_run.aggregate import claim_issue_run, release_issue_run_claim
    from runner.issue_run.mutation import IssueRunMutationAuthority
    from runner.issue_run.state_model import IssueRunUserPauseContext
    from runner.issue_run.user_pause import IssueRunUserPauseService

    claim, _ = claim_issue_run(issue_root, runner_session_id=session_id)
    try:
        owner_id = f"issue-run-mutation:{issue_root.name}"
        with IssueRunMutationAuthority(issue_root, owner_id, claim) as mutation:
            state = mutation.require_state(operation="seed_hub_pause")
            action = asdict(state.front_end.action_authority)
            pause = IssueRunUserPauseContext(
                status="paused", request_id="hub-fixture-pause", operation_id="hub-fixture-operation",
                operation="discussion", runner_session_id=session_id, claim_id=claim.claim_id,
                lifecycle_stage=state.lifecycle.stage, lifecycle_status=state.lifecycle.status,
                reserved_action=action, settled_action=action, settlement_kind="operation_boundary",
            )
            IssueRunUserPauseService._persist(mutation, state, pause)
    finally:
        release_issue_run_claim(issue_root, claim, reason="hub_fixture_paused")


def seed_recover_warning(root, identity):
    from runner.workload_management.actions import WorkloadActionDiscovery

    record = seed(root, identity, include_settlement=False)
    storage = RunnerStoragePaths(root)
    original = record["original"]
    paths = IssueRunPaths(storage.canonical_issue_run_root(original))
    load_json(paths.index_path)
    paths.index_path.write_bytes(b"{")
    rows, diagnostics, complete = WorkloadActionDiscovery(storage).recover("issue_runs", None, None)
    record["recover"] = {
        "complete": complete,
        "candidate": any(row["workload"]["identity"] == original for row in rows),
        "diagnostics": [item for item in diagnostics if f" {original}:" in item],
    }
    return record


def verify_reissue(storage, record, fresh):
    paths = IssueRunPaths(storage.canonical_issue_run_root(fresh))
    catalog = load_json(paths.artifacts_root / "reissue_evidence.json")
    if fresh == record["original"] or catalog["original_issue_run_id"] != record["original"]:
        raise ValueError("Fresh allocation does not belong to the selected fixture")
    state = load_json(paths.state_path)
    origin = state["origin_selection"]
    if state["identity"]["issue_run_id"] != fresh or origin["target"] != record["target"]:
        raise ValueError("Fresh IssueRun identity or Target crossed")
    if Path(origin["source_root"]) != Path(record["source"]):
        raise ValueError("Fresh IssueRun source crossed")
    if not any(ref["artifact_type"] == "approved_requirements" and ref["availability"] == "present"
               for ref in catalog["references"].values()):
        raise ValueError("Fresh IssueRun did not retain the historical requirements reference")
    return {"original": catalog["original_issue_run_id"], "fresh": fresh, "target": origin["target"],
            "source": origin["source_root"], "sourceRevision": origin["source_revision"]}


def retire_reissue(storage, record, fresh):
    from runner.workload_management.discussion_cleanup import capture_reference

    verify_reissue(storage, record, fresh)
    issue = storage.canonical_issue_run_root(fresh)
    allocation = IssueRunPaths(issue.parent).process_lock_path("allocation")
    with workload_lock(allocation, session=False):
        evidence, selection = capture_reference(issue, storage)
        container = discussion_source_container(evidence, storage.discussion_sources_root)
        descriptor = load_json(Path(evidence["path"]))
        # This repository and its Git pins have the same disposable fixture owner.
        if Path(descriptor["object_store"]) != Path(record["source"]) / ".git" / "objects":
            raise ValueError("Fresh IssueRun source uses a different Git object store")
        with discussion_source_cleanup_claim(container, storage, evidence=evidence, selection=selection):
            failures = remove_residue(issue)
            if failures or issue.exists():
                raise ValueError(f"Fresh fixture removal did not settle: {failures}")
            remove_discussion_source(evidence, storage)
    return str(container)


def cleanup(root, storage, record, fresh):
    source = Path(record["source"])
    owned = [Path(record["scratch"]), Path(record["stateRoot"]), Path(record["taskRepo"])]
    if "original" in record and storage.canonical_issue_run_root(record["original"]).exists():
        original = storage.canonical_issue_run_root(record["original"])
        owner = load_json(IssueRunPaths(original).state_path)["origin_selection"]
        if owner["target"] != record["target"] or Path(owner["source_root"]) != source:
            raise ValueError("Original fixture ownership changed")
        failures = remove_residue(original)
        if failures or original.exists():
            raise ValueError(f"Historical fixture removal did not settle: {failures}")
    discussion = retire_reissue(storage, record, fresh) if fresh else None
    for path in owned:
        if path.resolve() != path or path == root or not path.is_relative_to(root):
            raise ValueError(f"Fixture cleanup path escaped its owner: {path}")
    if record.get("registered"):
        registration(root, record["project"], source, remove=True)
    for path in owned:
        failures = remove_residue(path) if path.exists() else ()
        if failures or path.exists():
            raise ValueError(f"Fixture path remained after cleanup: {path}: {failures}")
    return {"removed": list(map(str, owned)), "originalIssueRemoved": record.get("original"),
            "projectRegistrationRemoved": record["project"] if record.get("registered") else None,
            "freshIssueRemoved": fresh, "discussionSourceRemoved": discussion}


def run(root, identity, operation, args):
    existing = operation == "selected-actions" and args in (["workload-existing-recovery"], ["isolated-issue-tab"], ["isolated-incomplete"])
    if operation == "seed-settlement-batch" or existing:
        import os
        from runner.configuration.runner_settings import capture_agent, persist_agent, runner_settings_path
        from runner.configuration.telegram_credentials import telegram_credentials_path
        from runner.workload_management.actions import WorkloadActionDiscovery

        credentials = telegram_credentials_path()
        if (credentials != root / "local/integrations/telegram/credentials.json" or credentials.exists()
                or os.environ.get("GIT_ALLOW_PROTOCOL") != "file"):
            raise ValueError("Expected an isolated Runner with absent Telegram credentials and file-only Git transport")
        registry = root / PROJECT_REGISTRY_PATH
        if not registry.exists():
            dump_json(registry, {"projects": {}})
        # The typed settlement owner needs a selected provider. No provider
        # account is needed for these local, conflict-free Git candidates.
        persist_agent(capture_agent(runner_settings_path(root)), "codex")

        if existing:
            (root / "local/profiles/codex/accounts/fixture").mkdir(parents=True)
            case = {"isolated-issue-tab": "issue-tab-detach", "isolated-incomplete": "issue-tab-incomplete"}
            return run(root, identity, operation, [case.get(args[0], "workload-issue-recovery")])
        record = seed(root, identity, include_settlement=True, settlement_count=2)
        rows, _, _ = WorkloadActionDiscovery(RunnerStoragePaths(root)).settle(record["target"])
        selections = {row["workload"]["identity"]: row["selection"] for row in rows if row["eligible"]}
        for task in record["tasks"]:
            task["selection"] = selections[task["task"]]
        print(json.dumps(record))
        return
    if operation == "check-settlement-notifications":
        status = TelegramNotificationTransport().send(source_checkout_root=root,
            diagnostic_root=root, message_text="", validate_only=True)
        print(json.dumps({"configured": status["telegram_final_state"] == "SUCCESS"}))
        return
    if operation == "selected-actions":
        record = seed(root, identity, include_settlement=args == ["workload-actions"])
        if args == ["workload-issue-recovery"]:
            issue = RunnerStoragePaths(root).resolve_issue_run_root(record["original"])
            seed_issue_pause(issue, identity)
            (issue / "terminal_history.txt").write_bytes(
                "".join(f"Earlier diagnostic {index:03d}\n" for index in range(100)).encode())
        if args in (["issue-tab-detach"], ["issue-tab-neighbor"], ["issue-tab-incomplete"]):
            from runner.recovery.lifecycle import observe_lifecycle
            from runner.workload_management.actions import WorkloadActionDiscovery

            storage = RunnerStoragePaths(root)
            issue = storage.resolve_issue_run_root(record["original"])
            if args != ["issue-tab-neighbor"]:
                seed_issue_retry(issue, record["target"], incomplete=args == ["issue-tab-incomplete"])
            else:
                seed_issue_pause(issue, identity)
            rows, diagnostics, complete = WorkloadActionDiscovery(storage).recover("issue_runs", None, None)
            candidate = next((row for row in rows if row["workload"]["identity"] == record["original"]), {})
            reference = candidate.get("reference") if candidate.get("eligible") else None
            lifecycle = observe_lifecycle(storage, reference) if reference else {}
            record["recovery_readiness"] = {
                "reference": reference,
                "disposition": lifecycle.get("disposition"),
                "ownership": lifecycle.get("ownership"),
                "unavailable": candidate.get("unavailable"),
                "diagnostics": [item for item in diagnostics if record["original"] in item],
                "complete": complete,
            }
        print(json.dumps(record))
        return
    if operation == "notification-project":
        print(json.dumps(seed(root, identity, include_settlement=False, project_only=True)))
        return
    if operation == "paused-task":
        if len(args) != 1 and args[1:] != ["completed-turn"]:
            raise ValueError("Expected the owned Runner's observed Codex profile")
        print(json.dumps(seed(root, identity, include_settlement=False, recovery_account=args)))
        return
    if operation == "seed-recover-warning":
        print(json.dumps(seed_recover_warning(root, identity)))
        return
    project = "HubActions" + identity[10:22]
    marker = root / "temp" / project / "fixture.json"
    if operation == "cleanup-actions" and not marker.exists():
        print(json.dumps({"fixtureCreated": False}))
        return
    record = load_json(marker)
    if record["identity"] != identity or record["project"] != project:
        raise ValueError("Fixture identity changed")
    storage = RunnerStoragePaths(root)
    result = (verify_reissue(storage, record, args[0]) if operation == "verify-reissue"
              else cleanup(root, storage, record, args[0] if args else None))
    print(json.dumps(result))
