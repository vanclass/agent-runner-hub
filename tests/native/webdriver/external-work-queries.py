"""Gate responses from genuine queries in the isolated Windows Hub fixture."""
import sys
import time
from pathlib import Path

ROOT = Path(sys.prefix).resolve().parents[2]


def wait_for_release(method):
    marker = ROOT / "temp" / ("hold-" + method)
    deadline = time.monotonic() + 60
    while marker.is_file():
        if time.monotonic() >= deadline:
            raise TimeoutError(f"Native fixture did not release {method}")
        time.sleep(0.01)


def observe_management(frame, event, _):
    if event != "call" or frame.f_code.co_name != "serve_management":
        return
    if frame.f_globals.get("__name__") != "runner.runtime.management_transport":
        return
    sys.setprofile(None)
    # Install the gate after Runner has activated the fixture's verified generation.
    from runner.project_management.management import Management
    from runner.workload_management.management import WorkloadManagement

    project_dispatch = Management.dispatch
    workload_dispatch = WorkloadManagement.dispatch

    def project_query(self, method, arguments):
        result = project_dispatch(self, method, arguments)
        if method == "projects.list":
            wait_for_release("project-query")
        return result

    def workload_query(self, method, arguments):
        if method == "cleanup.start":
            wait_for_release("cleanup")
        result = workload_dispatch(self, method, arguments)
        if method == "inventory":
            if (ROOT / "temp" / "exit-workload-query").is_file():
                raise SystemExit(23)
            wait_for_release("workload-query")
        return result

    Management.dispatch = project_query
    WorkloadManagement.dispatch = workload_query


if sys.argv[1:2] == ["manage"]:
    sys.setprofile(observe_management)
