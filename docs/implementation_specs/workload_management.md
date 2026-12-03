# Workload Management in Hub

## Window and process

The Windows Workloads menu opens one management WebView at the chosen destination. Closing the window hides it and retains its selection, decisions, management log, and active operation observers. Reopening the same destination preserves its status filter. Opening another destination reuses that window. Hub appearance and language apply live.

[Workload Management's native entry points](../../src-tauri/src/workload_management.rs) use the [shared native management host](../../src-tauri/src/management_desktop.rs) with the verified installed Runner's `workloads manage` entry and `runner.workload-management.v1` handshake. Workloads has its own process, pipe requests, and window state. These requests do not allocate or route to a Runner tab or Single Entry. Each call is bound to a native process identifier for the connection. An accepted operation is observed and cancelled with the exact identity returned by that process.

## Inventory and artifact decisions

The [window](../../src/hub/WorkloadManagementWindow.tsx) projects Runner's ordered inventory for the selected workload kind and applicable Project or role. It keeps the Runner selectors intact for effect requests. Status filtering is local. A scope's retained observation is reused until explicit refresh or a relevant confirmed effect, and incomplete discovery keeps its rows and diagnostic details visible. The cleanup view can include historical workload rows that Runner omits from export inventory. Runner Sessions expose export and folder opening.

Runner's advertised methods, row actions, and scope controls govern which artifact actions are available. The GUI shows cleanup consequences, including the scope and policy for bulk cleanup. Export preparation displays the exact ZIP path. Unknown collisions are handled through Runner's start response, and an existing ZIP requires an explicit replace or numbered-copy decision. The export preferences in effect are read by Runner. The GUI opens Runner-returned folders through the native desktop opener and displays the published ZIP path from the settled result.

Recover, Reissue, and Settle views display Runner discovery results. Resolving a historical workload displays every matching candidate with its exact selection or reference, eligibility, and the supplied reason for unavailability. Candidate inspection does not issue an execution request.

## Progress, results, and connection loss

The [observer](../../src/hub/useWorkloadOperations.ts) requests operation state and live cleanup reservations while accepted work is active. A cancellation acknowledgment and the final operation outcome are shown independently. The collapsible management log shows result details, available cancellation, and diagnostics. The main Hub receives result summaries through Hub Log and notification sounds using existing preferences.

A lost connection leaves unresolved effects with an unknown outcome. Refresh may reestablish a connection and read inventory. Old operation IDs remain associated with their original process, and effects are never automatically replayed. Hub Exit settles both native management hosts under the existing Hub lifecycle.

## Evidence

The [Windows native probe](../../tests/native/webdriver/workload-management.mjs) uses the installed Runner with disposable workload paths to exercise menu routes, window reuse, tags, ZIP export, cleanup, and both themes. [Renderer checks](../../tests/e2e/workload-management.spec.mjs) exercise incomplete inventory, multiple candidates, waiting cleanup cancellation, and unknown outcomes across reconnection.
