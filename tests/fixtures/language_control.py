"""Opt-in adapter for Runner's disposable Git Product and private-pipe fixture."""
import json
import os
from pathlib import Path
import sys
import time
from threading import Thread
from unittest.mock import patch

from tests import test_language_proposal, test_language_run, test_subagent_run
from tests.test_local_control_language import LanguageControl


class HubControl(LanguageControl):
    worker = None
    consultation = None

    def bind(self, product):
        # The rendered Hub issues both Product calls.
        self.product = product

    def dispatch(self, data, native):
        method = data.pop("operation")
        if method == "restart":
            self.assertFalse(self.worker or self.consultation)
            previous = self.fixture.state.identity.session_id
            self.fixture.restart()
            self.assertNotEqual(previous, self.fixture.state.identity.session_id)
            self.attach(self.fixture, True)
            return {"session": self.fixture.state.identity.session_id}
        if method == "peer":
            from copy import copy
            peer = LanguageControl()
            self.addCleanup(peer.doCleanups)
            peer.fixture = copy(self.fixture)
            peer.fixture.restart()
            peer.attach(peer.fixture, True)
            peer.send("language.subject", action="new", domain="system", name="Beta", choice="yes")
            owner = peer.fixture.app._design_discussion
            owner.show(test_language_run.draft(owner.plan), "READY\nBeta")
            return {"peer": peer.refresh()["concept"]["name"]}
        if method == "work.status" and self.consultation:
            self.consultation.join(300)
            self.consultation = None
        if method == "work.submit" and not native:
            example = test_language_proposal.ProposalTests()
            example.setUp()
            plan = self.fixture.app._design_discussion.plan
            self.fixture.lease.response_text = (example.render(**test_language_run.draft(plan))
                + "\nLANGUAGE_REVIEW\nREADY\n검토 완료" + "한🚀" * 1700)
        if method.startswith("interaction."):
            reply = self.client.completed(self.client.send(method, **data))
            if method == "interaction.respond" and reply["status"] == "accepted":
                print(f"{time.time_ns() // 1000000} interaction accepted for {self.pending}", file=sys.stderr, flush=True)
                # The original request owns publication and can outlive the confirmation by minutes.
                remaining = max(0, self.deadline - time.time())
                reply["original"] = self.client.completed(self.pending, timeout=remaining)
                self.worker.join(120)
                self.worker = None
            return reply
        number = self.client.send(method, **data)
        queued = self.client.read()
        if queued.get("phase") != "queued":
            return queued
        request = self.queue.pop()
        worker = Thread(target=self.controller._consume_local_control, args=(request, self.fixture.state, None))
        worker.start()
        reply = self.client.wait_phase(number, "awaiting_interaction", timeout=240)
        if reply["phase"] == "awaiting_interaction":
            self.worker = worker
            self.pending = number
            self.menus.wait_active(self.client)
        elif method == "work.submit":
            self.consultation = worker
        else:
            worker.join(240)
        return reply


def main():
    test = HubControl()
    test.deadline = int(sys.argv[1]) / 1000
    native = bool(os.environ.get("RUNNER_LANGUAGE_NATIVE"))
    if native:
        os.environ["RUNNER_ART_NATIVE_ROOT"] = os.environ["RUNNER_LANGUAGE_NATIVE"]
    try:
        if not native:
            from tempfile import TemporaryDirectory
            from tests.test_language_library import fixture, git
            scratch = Path(__file__).resolve().parents[2] / "temp"
            scratch.mkdir(exist_ok=True)
            folder = test.enterContext(TemporaryDirectory(dir=scratch))
            library = fixture(Path(folder) / "library", "sample")
            test.enterContext(patch.dict(os.environ, LKL_REFERENCE_ROOT=str(library)))
            revision = git(library, "rev-parse", "HEAD").strip()
            test.enterContext(patch.object(test_language_proposal, "PIN", revision))
        with patch.object(test_subagent_run, "ROOT", Path(__file__).resolve().parents[2]):
            test.prepare(native=native)
        for line in sys.stdin:
            result = test.dispatch(json.loads(line), native)
            print(json.dumps(result), flush=True)
    finally:
        if test.worker and test.worker.is_alive():
            test.menus.respond(test.client, test.menus.wait_active(test.client), "back")
            test.worker.join(120)
        if test.consultation:
            test.consultation.join(300)
        test.doCleanups()


if __name__ == "__main__":
    main()
