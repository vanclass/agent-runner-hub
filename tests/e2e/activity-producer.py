"""Run the installed source's Activity API in isolation for the browser integration test."""
import io
import json
import os
import sys
import tempfile
from pathlib import Path

root = Path(os.environ["HUB_ACTIVITY_RUNNER_ROOT"]).resolve(strict=True)
sys.path[:0] = [str(root / "src"), str(root)]

from runner.issue_run.lifecycle import ISSUE_RUN_STAGE_WORK_GROUPS_AUDITED, ISSUE_RUN_STATUS_WORK_GROUPS_READY
from runner.issue_run.state_model import IssueRunIdentityContext, IssueRunRoleInvocationRecord, IssueRunState, IssueRunWorkGroup
from runner.presentation.issue_run import idle_failures, idle_work_from_state
from runner.commands.availability import CommandContext, OrderedCommandProjection
from runner.presentation.operation_activity import operation_records
from runner.presentation.stages import ActivityLabel
from runner.presentation.structured_activity import ActivityAssociations
from tests.support import prompt_toolkit_fakes, retained_interaction
from runner.presentation.session_stream import PresentationStream
from runner.session.local_control.presentation import PresentationAPI, structured_activity_capability, activity_presentation_capability
from runner.session.local_control.work import WorkEvidence
from tests.support import settings_boolean


def interrupted(directory):
    runner, _, _ = settings_boolean.command_runner(directory, io.StringIO())
    state = IssueRunState(IssueRunIdentityContext("ir-197", str(directory), "fixture"))
    state.lifecycle.stage = ISSUE_RUN_STAGE_WORK_GROUPS_AUDITED
    state.lifecycle.status = ISSUE_RUN_STATUS_WORK_GROUPS_READY
    state.persistence.state_revision = 1
    state.ownership.current_runner_session_id = 'fixture'
    group = IssueRunWorkGroup("B3-D")
    state.work_group_collection.work_groups = [group]
    action = group.execution.action_authority
    action.action, action.action_id, action.status = "EXECUTE_WORKER", "worker-9", "reserved"
    action.candidate_generation, action.work_group_id = 9, group.work_group_id
    state.role_execution.role_invocations.append(IssueRunRoleInvocationRecord(
        "v1", "worker", "worker", "worker", work_group_id=group.work_group_id, candidate_generation=9,
        status="completed", delivery_action_id=action.action_id, started_at="start", finished_at="end",
        result_digest="accepted"))
    result = dict(issue_run_id="ir-197", work_group_id="B3-D", action=action.action, status="FAILURE",
                  operation="validate_result", failure_code="NEW_OPERATION_FAILURE", relevant_path="result.json",
                  recommended_next_action="Restore the input and resume.")
    evidence = WorkEvidence("fixture")
    evidence.issue_state(state, initial_execution_digest="execution")
    evidence.issue_state(state, settled_result=result)
    work, = evidence.discover(0, 1)["works"]
    _, idle = idle_work_from_state(state, localization=runner.localization, repo_root=directory,
                                   failures=idle_failures(result))
    return work, idle, state, result, evidence


def parallel(stopped):
    group = ActivityLabel("", group_id="B3-D", group_generation="9",
                          activity_associations=ActivityAssociations(task_number="7518"),
                          group_running=not stopped, elapsed_seconds=lambda: 47,
                          semantic_status="failed" if stopped else "running")
    sibling = ActivityLabel("Execution", group_id="WG7", group_generation="1",
                            group_running=True, elapsed_seconds=lambda: 20)
    label = ActivityLabel("Execution", issue_run_groups=(group, sibling),
                          activity_associations=ActivityAssociations(run_id="ir-197", run_mode="issue-run"))
    return label


with tempfile.TemporaryDirectory(dir="temp") as path:
    work, idle, state, result, evidence = interrupted(Path(path).resolve())
    stream = PresentationStream()
    api = PresentationAPI(stream)
    backend = retained_interaction.build_retained_interactive_backend(
        is_tty=True, module_loader=prompt_toolkit_fakes.make_fake_prompt_toolkit_module_loader())
    owner = getattr(backend, "interaction_controller", backend)
    owner.bind_presentation_stream(stream)
    active = owner.active_operation_presentation()
    owner.set_command_projection(OrderedCommandProjection(CommandContext(), (), idle_work_activity=idle))
    print(json.dumps([structured_activity_capability(), activity_presentation_capability(), work]), flush=True)
    for line in sys.stdin:
        fields = json.loads(line)
        operation = fields.pop("operation")
        if operation == "presented":
            reply = active.idle_issue_presented(idle)
        elif operation == "frame":
            reply = len(owner.live_region_frame(None, 120).plain_text)
        elif operation in ("mixed", "resume", "repeat"):
            if operation != "mixed":
                evidence.issue_action_progress(state, "B3-D", result if operation == "repeat" else None)
            label = parallel(operation != "resume")
            if operation == "mixed":
                owner.set_command_projection(OrderedCommandProjection(CommandContext(), ()))
                token = active.begin(operation_identity="operation", operation_category="issue_run", phase_label=label)
            else:
                active.update_phase(token, label)
            active.observe_activity(token, tuple(operation_records(token, label, 80)))
            reply = [evidence.observe(work["observation_id"]), api.activity_notification()]
        elif operation == "retire":
            active.retire(token)
            reply = api.activity_notification()
        else:
            reply = api.handle(operation, fields)
        print(json.dumps(reply), flush=True)
    backend.close()
