"""Exercise Hub requests against a disposable Runner ProductRunTests session."""
import contextlib
import json
import sys
from unittest.mock import Mock, patch

from runner.design_run import checkpoint
from tests.test_product_run import ProductRunTests


def emit(**value):
    print(json.dumps(value), file=sys.__stdout__, flush=True)


def serve(case, mode, scenario):
    if scenario in ("concepts", "history"):
        case.prepare()
        case.enter(mode)
        if scenario == "history":
            case.agent.executor = case.session("design_advisor").executor
            case.app._subagent_execution_selection = lambda *args, **kw: case.selection()
            case.agent.select = Mock(return_value="modify")
            case.assertEqual(case.send("/subject web-app-ui main")["status"], "SUCCESS")
            result = case.app._submit_prompt_instruction("Preserve paper", case.state, None)
            case.assertEqual(result["status"], "SUCCESS", case.output.getvalue()[-500:])
            case.assertTrue(case.app._design_discussion.history)
        settled = []

        def select(*, interaction, **kwargs):
            from runner.interactive.structured_interaction import StructuredInteraction
            from runner.session.local_control.interaction import parse_request
            adapter = StructuredInteraction()

            def apply(action, identity):
                if action.action == "select":
                    interaction.selected_identity = identity
                    interaction.accept()
                else:
                    interaction.cancel()

            emit(result=dict(request_id=case.control_client.sequence, status="pending-interaction",
                             phase="awaiting_interaction"))
            while interaction.result is None:
                fields = json.loads(sys.stdin.readline())
                action = parse_request(fields.pop("operation"), fields)
                response = adapter.handle(action, interaction, apply, active=True)
                if interaction.result is None:
                    emit(input=response)
            settled.append(response)
            return interaction.result.get("value")

        case.agent.select = select if mode == "design-run" else Mock(return_value="modify")
    elif mode == "art-run":
        case.art_run(False)
    else:
        case.prepare()
        case.agent.executor = case.session("design_advisor").executor
        case.app._subagent_execution_selection = lambda *args, **kw: case.selection()
        case.enter(mode)
        case.agent.select = Mock(return_value="modify")
        case.send("/subject " + case.domain)
    request = case.control()
    key = mode.replace("-", "_")
    if scenario in ("concepts", "history"):
        listing = request("command", command="/subject --list")
        assert listing["owner_status"] == "SUCCESS", (listing.get("failure_code"), case.output.getvalue()[-600:])
    initial = request("observe")
    emit(subject=initial["observation"][key], session=case.state.identity.session_id,
         capability=initial["capabilities"]["work"])
    save = checkpoint.save_json

    def persist(path, state):
        if scenario == "persistence" and state.get("history"):
            raise OSError("controlled retention failure")
        save(path, state)

    for line in sys.stdin:
        packet = json.loads(line)
        operation = packet.pop("operation")
        if scenario in ("concepts", "history"):
            assert operation == "command" and packet["command"].startswith("/subject ")
            reply = request(operation, **packet)
            current = request("observe")["observation"][key]
            emit(subject=current, input=settled.pop() if settled else None, result={k: reply[k] for k in (
                "request_id", "status", "phase", "owner_status", "subjects", "stage", "art",
                "availability", "concepts", "failure_code") if k in reply})
            continue
        if operation in ("run.invoke", "run.status"):
            # Stop before any external creative execution.
            with patch.object(case.agent, "submit", side_effect=OSError("controlled offline executor")):
                reply = request(operation, **packet)
            emit(status=reply["status"], id=reply["request_id"], run=reply.get("run"))
            continue
        assert operation == "work.submit"
        with contextlib.ExitStack() as stack:
            stack.enter_context(patch.object(checkpoint, "save_json", persist))
            if scenario in ("processing", "interrupt"):
                error = KeyboardInterrupt if scenario == "interrupt" else ValueError("controlled display failure")
                stack.enter_context(patch.object(case.agent, "display", side_effect=error))
            try:
                receipt = request(operation, **packet)
            except KeyboardInterrupt:
                assert scenario == "interrupt"
                receipt = case.control_client.completed(case.control_client.sequence)
        original = receipt["request_id"]
        final = request("work.status", api_version=1, submission_request_id=original)["work"]
        observed = request("work.observe", api_version=1, observation_id=final["observation_id"])
        assert observed["work"] == final
        while not any(frame.get("event_type") == "work.changed" and frame["payload"]["work"] == final
                      for frame in case.control_client.messages):
            case.control_client.read()
        changes = [frame["payload"]["work"] for frame in case.control_client.messages
                   if frame.get("event_type") == "work.changed"
                   and frame["payload"]["work"]["submission_request_id"] == original]
        assert changes and changes[-1] == final, (
            [(w["event_id"], w["state"], w["discussion"]["state"]) for w in changes],
            final["event_id"], final["state"], final["discussion"]["state"], final["code"])
        current = request("observe")["observation"][key]
        if mode == "design-run" and scenario == "normal":
            before = case.output.getvalue()
            for _ in range(2):
                listing = request("command", command="/subject --list")
                assert listing["owner_status"] == "SUCCESS" and listing["subjects"]
                output = case.output.getvalue()
                assert output.startswith(before)
                delta = output[len(before):]
                print("Design listing output:", repr(delta[:240]), file=sys.stderr)
                heading = case.app._design_discussion.summary().splitlines()[0]
                assert heading not in delta and "/subject" not in delta and "/run" not in delta, delta
        emit(id=original, status=receipt["status"], receipt=receipt["receipt"],
             work=receipt["work"], changes=changes, subject=current)


if __name__ == "__main__":
    with contextlib.redirect_stdout(sys.stderr):
        fixture = ProductRunTests()
        try:
            if sys.argv[2] in ("concepts", "history"):
                from tests.test_art_concepts import ConceptTests
                ConceptTests.setUp(fixture)
            else:
                fixture.setUp()
            serve(fixture, *sys.argv[1:])
        finally:
            fixture.doCleanups()
