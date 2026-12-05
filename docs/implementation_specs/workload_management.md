# Workload Management in Hub

## Window and process

Workloads opens the single Windows management WebView directly on click or keyboard activation in both application menu layouts. The first open from the application menu starts at Workload List. A recent Workload export opens or reuses this window on Export Artifacts. Closing the window hides it, and reopening preserves the current page, filters, selection, decisions, management log, and active operation observers. Workload List, Recover, Reissue, Settle, Export Artifacts, and Clean Workloads are available inside the window. Hub appearance and language apply live.

[Workload Management's native entry points](../../src-tauri/src/workload_management.rs) use the [shared native management host](../../src-tauri/src/management_desktop.rs) with the verified installed Runner's `workloads manage` entry and `runner.workload-management.v1` handshake. Inventory and artifact calls stay on that management connection. The management process owns observation and cancellation of its accepted operation IDs.

## Inventory and artifact decisions

The [window](../../src/hub/WorkloadManagementWindow.tsx) projects Runner's ordered inventory for the selected workload kind and applicable Project or role. It keeps the Runner selectors intact for effect requests. Status filtering is local. A scope's retained observation is reused until explicit refresh or a relevant confirmed effect, and incomplete discovery keeps its rows and diagnostic details visible. The cleanup view can include historical workload rows that Runner omits from export inventory. Runner Sessions expose export and folder opening.

Runner's advertised methods, row actions, and scope controls govern which artifact actions are available. The GUI shows cleanup consequences, including the scope and policy for bulk cleanup. Export preparation displays the exact ZIP path. Unknown collisions are handled through Runner's start response, and an existing ZIP requires an explicit replace or numbered-copy decision. The export preferences in effect are read by Runner. The GUI opens Runner-returned folders through the native desktop opener and displays the published ZIP path from the settled result.

Open Export Folder remains available in the management toolbar and with applicable export results. Opening either an export or workload folder successfully leaves the management log unchanged. Native opener errors remain visible and are recorded in the log.

The [Runner tab action](runner_terminals.md#recent-workload-export) supplies a one-shot request ID, the originating tab name, and either an exact selector or a frozen Task Target and task number. The management window processes each ID once after its own connection is ready and uses its existing diagnostic path when busy. For Task Run it takes the canonical identity, including `target_folder`, from the exact row of the Target-scoped export inventory. The exact row can be used from an incomplete inventory when `export.prepare` validates it. Other modes pass the supplied identity directly to preparation. The shared prepare/start path starts an automatic request immediately when there is no collision and uses the existing explicit replace or numbered-copy decision when required.

## Selected actions

Recover, Reissue, and Settle show the ordered discovery results and also resolve exact candidates from historical inventory rows. Each eligible candidate with a matching delivery has its own action. Blocked, unavailable, and incomplete evidence remains visible with the supplied reasons. The selected `delivery.operation` and `delivery.fields` cross intact to the main Hub and its [Runner session owner](../../src/hub/RunnerSessions.ts).

The Korean UI labels Settle as 강제 게시 in navigation, controls, and history. The operation still uses `workload.settle`.

The [action flow](../../src/hub/RunnerWorkloadAction.ts) uses the existing pool and session reservation and verifies the advertised Local Control operation on that destination. The typed operation owner returns the admission result. A request that reaches confirmation needs the structured interaction capability on its own connection. Runner's configuration owner prepares the destination when required. Settle uses Task Run mode and binds the operation to the candidate's explicit Target independently of session Target selection. Reissue delegates historical binding and execution to Runner's fresh IssueRun owner. A returned new IssueRun ID establishes allocation, with execution status reported independently.

When the submitted action reaches a foreground interaction, the management window displays Runner's structured prompt, choices and consequences. Input is scoped to the exact action, Runner connection and interaction ID. The final receipt comes from the original action request. Recovery selects the actual adopted Runner tab and leaves instruction submission and resume to the user. Recover and Reissue destination tabs follow [Runner navigation placement](runner_navigation.md#execution-history-and-domain-affinity). Direct recovery keeps the original request through the [native successor handoff](runner_terminals.md#durable-workspace-and-recovery).

## Progress, results, and connection loss

The [observer](../../src/hub/useWorkloadOperations.ts) requests operation state and live cleanup reservations while accepted work is active. A cancellation acknowledgment and the final operation outcome are shown independently. The collapsible management log shows result details, available cancellation, and diagnostics. The main Hub receives result summaries through Hub Log and notification sounds using existing preferences. Successful manual and destination-driven exports send the final archive path and operation identity, with the request ID and tab name when present, to [Desktop Notifications](hub_preferences.md#desktop-notifications).

Cleanup history shows the overall outcome. The selected result uses Runner's `primary_removed` to show successful primary removal independently, and lists each Discussion and Git source entry from `secondary_outcomes`. Already absent is a normal completion. Retained resources have existing references, while resources marked not evaluated have unverified reference status. Secondary warnings or failures remain visible beside successful primary removal. If primary removal was not confirmed, its reported status remains visible. Failure codes, paths, details, and recommended actions are available under Result details.

A selected action displays destination preparation, Runner progress, the authoritative outcome and retained diagnostics. Applicable results invalidate the affected inventory scope. A lost connection leaves unresolved effects with an unknown outcome. Refresh reuses ordinary inventory discovery and does not move original operation IDs to a replacement connection. Hub Exit settles both native management hosts under the existing Hub lifecycle.

## Evidence

The [Windows native probe](../../tests/native/webdriver/workload-management.mjs) uses the installed Runner with disposable workload paths. The `workload-actions` case checks historical IssueRun Reissue and native Task Settle through the main Hub, including the exact destination Runner and the final result in Workload Management. The `workload-recovery` case covers Direct confirmation, cancellation and tab adoption. The `workload-issue-recovery` case checks the selected IssueRun and its sidebar domain. [Renderer checks](../../tests/e2e/workload-management.spec.mjs) exercise exact candidate delivery, incomplete inventory, waiting cleanup cancellation, and unknown outcomes across reconnection. [Native receipt checks](../../src-tauri/src/desktop_terminal/recovery_tests.rs) exercise the authenticated action envelope and crossed selection rejection.

The Settle probe requires an installation without active Telegram delivery because a successful settlement can send a completion notification. The `workload-reissue` case runs Reissue independently on an installation with Telegram configured.
