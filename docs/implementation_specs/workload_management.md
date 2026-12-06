# Workload Management in Hub

## Window and process

Workloads opens the single Windows management WebView directly on click or keyboard activation in both application menu layouts. The first open from the application menu starts at Workload List. Closing the window hides it, and reopening preserves the current page, filters, selection, decisions, management log, and active operation observers. Workload List, Recover, Reissue, Settle, Export Artifacts, and Clean Workloads are available inside the window. Hub appearance and language apply live.

[Workload Management's native entry points](../../src-tauri/src/workload_management.rs) use the [shared native management host](../../src-tauri/src/management_desktop.rs) with the verified installed Runner's `workloads manage` entry and `runner.workload-management.v1` handshake. The Hub can connect to the same native process for an export without creating, activating or navigating the management WebView. Runner owns busy admission, archive publication and the accepted operation IDs.

## Inventory and artifact decisions

The [inventory cache](../../src/hub/useWorkloadInventory.ts) loads each inventory view or candidate action for the selected workload kind and applicable Project or role on first use. The [window](../../src/hub/WorkloadManagementWindow.tsx) filters and selects from those observations locally and retains them when hidden. Refresh repeats discovery for the current scope. Incomplete observations and failures keep their own diagnostics. The cleanup view can include historical rows omitted from export inventory. Runner Sessions expose export and folder opening.

Advertised methods and scope capabilities govern which controls the window offers. Runner decides eligibility at submission, including workload usage, reservations, bulk policy, and export occupancy. The GUI shows cleanup consequences and opens Runner-returned paths through the native desktop opener. Manual export preparation displays the exact ZIP path. A collision requires an explicit replace or numbered-copy decision. Runner reads the export preferences and returns the published ZIP path in the settled result.

Open Export Folder remains available in the management toolbar and with applicable export results. Opening either an export or workload folder successfully leaves the management log unchanged. Native opener errors remain visible and are recorded in the log.

The [Runner tab action](runner_terminals.md#recent-workload-export) sends a captured identity to the [shared export workflow](../../src/hub/useWorkloadExport.ts). Task Run resolves its frozen Target and task number to a unique canonical export inventory row, including `target_folder`, and reuses that exact selector in memory. Other modes pass the exact selector directly. Manual export passes its selected inventory row and asks for confirmation before starting.

Tab export submits directly to Runner. A collision response opens the [shared export dialog](../../src/hub/WorkloadExportDialog.tsx) in the initiating WebView. Overwrite and numbered copy apply to the original selector and connection. Closing the dialog abandons the decision without publishing an archive.

## Selected actions

Recover, Reissue, and Settle show the ordered discovery results and also resolve exact candidates from historical inventory rows. Each eligible candidate with a matching delivery has its own action. Blocked, unavailable, and incomplete evidence remains visible with the supplied reasons. The selected `delivery.operation` and `delivery.fields` cross intact to the main Hub and its [Runner session owner](../../src/hub/RunnerSessions.ts).

The Korean UI labels Settle as 강제 게시 in navigation, controls, and history. The operation still uses `workload.settle`.

The [action flow](../../src/hub/RunnerWorkloadAction.ts) reserves a destination and checks its advertised Local Control capability. Settle requires a Runner already in Task Run mode and sends the candidate's exact Target in the typed request. Reissue delegates historical binding and execution to Runner's fresh IssueRun owner. Recovery uses Runner's adoption operation. Hub sends no configuration requests to prepare these operations. A returned new IssueRun ID establishes allocation, with execution status reported independently.

When the submitted action reaches a foreground interaction, the management window displays Runner's structured prompt, choices and consequences. Input is scoped to the exact action, Runner connection and interaction ID. The final receipt comes from the original action request. Recovery selects the actual adopted Runner tab and leaves instruction submission and resume to the user. Recover and Reissue destination tabs follow [Runner navigation placement](runner_navigation.md#execution-history-and-domain-affinity). Direct recovery keeps the original request through the [native successor handoff](runner_terminals.md#durable-workspace-and-recovery).

## Progress, results, and connection loss

The [observer](../../src/hub/useWorkloadOperations.ts) tracks accepted operation IDs on their originating connection. Runner's FIFO queue accepts consecutive cleanup requests. Individual operation receipts carry queue position and cancellation availability. Bulk cleanup also uses the reservation list to show waiting members. Cancellation acknowledgment and the final operation outcome are independent. Workload Management retains activity in its log. Tab export shows progress, cancellation, and failures in the Hub. Both entry points route final results through Hub Log and notification sounds. Successful exports pass the published ZIP path, operation identity, and any source request ID and tab name to [Desktop Notifications](hub_preferences.md#desktop-notifications).

Cleanup history shows the overall outcome. The selected result uses Runner's `primary_removed` to show successful primary removal independently, and lists each Discussion and Git source entry from `secondary_outcomes`. Already absent is a normal completion. Retained resources have existing references, while resources marked not evaluated have unverified reference status. Secondary warnings or failures remain visible beside successful primary removal. If primary removal was not confirmed, its reported status remains visible. Failure codes, paths, details, and recommended actions are available under Result details.

A selected action displays destination preparation, Runner progress, the authoritative outcome, and retained diagnostics. Confirmed cleanup removes the exact workload from all cached inventories and candidate lists, including each applicable bulk result and primary removal with secondary failures. Confirmed tag writes update matching cached rows. Successful recovery or settlement removes its exact consumed candidate. Export, cancellation, and unresolved results leave inventory rows as observed. A lost connection leaves unresolved effects with an unknown outcome. Refresh reads the current scope and operation progress remains bound to the original connection. Hub Exit settles both native management hosts under the existing Hub lifecycle.

## Evidence

The [active Issue Run probe](../../tests/native/webdriver/runner-issue-submission.mjs) uses the normal Hub composer and tab menu to check the installed Runner's ZIP result while Workload Management is absent.

The [Windows native probe](../../tests/native/webdriver/workload-management.mjs) uses the installed Runner with disposable workload paths. The `workload-actions` case checks historical IssueRun Reissue and native Task Settle through the main Hub, including the exact destination Runner and the final result in Workload Management. The `workload-recovery` case covers Direct confirmation, cancellation and tab adoption. The `workload-issue-recovery` case checks the selected IssueRun and its sidebar domain. [Renderer checks](../../tests/e2e/workload-management.spec.mjs) exercise exact candidate delivery, incomplete inventory, waiting cleanup cancellation, and unknown outcomes across reconnection. [Native receipt checks](../../src-tauri/src/desktop_terminal/recovery_tests.rs) exercise the authenticated action envelope and crossed selection rejection.

The Settle probe requires an installation without active Telegram delivery because a successful settlement can send a completion notification. The `workload-reissue` case runs Reissue independently on an installation with Telegram configured.
