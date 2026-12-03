
# Project Management in Hub

## Process and window ownership

Project Management, New Project, Link Existing Project, and Project Operations in the Project menu open the same decorated Windows window. Closing it hides the existing WebView and preserves the selected Project, Settings page, registration draft, and logs. The main Hub can receive input, allocate Runners, and hide to the tray independently. The application keeps one lazy connection bound to the verified installation until Exit.

[ProjectManagementProcess](../../src-tauri/src/project_management.rs) uses the shared installation resolver and owns the dedicated process, Windows Job and three redirected pipes for `runner.project-management.v1`. The verified interpreter reserves the redirected input for Runner’s protocol reader and gives native child commands an independent default input handle. On explicit Exit it closes the request pipe, drains the Runner stream and settles the owned process tree before Hub destruction. The observer marks unresolved attempts unverified and submits result records to Hub Log before the main WebView exits. An unverified shutdown also produces a Hub diagnostic record.

## Runner and Hub responsibilities

Runner owns Project registration, identity, display order, Settings availability and input contracts, operation admission, effects and outcomes. The persistent management WebView owns workflow state and one [operation observer](../../src/hub/ProjectOperationObservation.ts). The main Hub consumes a projection containing counts, result identities and attention; it issues no parallel observation requests. Ordering uses a fresh Runner capture and submits the entire owner-qualified order. A baseline conflict reloads `projects.list` and leaves the next ordering action to the user.

Settings displays Runner entries, field types, and supplied dependency metadata with each setting. Runner controls enabled and editable state. Successful registration and settled Settings Apply reload `projects.list` and reconcile selection using owner-qualified identity and authoritative rename evidence.

## Registration

New Project, Link Existing Project, and Unlink Project open their Runner drafts through the existing management connection. Reconnect Project enters the Link workflow, where Runner recognizes the exact existing folder and identity and supplies the reconnect Review. The [registration view](../../src/hub/ProjectRegistrationView.tsx) displays Runner screens, phases, entries, directory controls, scalar and confirmation prompts, SSH readiness, Review, and result or recovery evidence. Navigation uses the current draft, interaction, action, and required Review identifiers. Unlink displays Runner's consequences and dispatches the supplied selection directly when selection executes.

Registration drafts and attempts belong to the current connection. The accepted response binds the exact operation to its draft and interaction. An earlier event is retained until that binding arrives. A terminal event received after bounded detail checks still settles the owning draft and triggers the appropriate Project-list refresh. A rejected input keeps the local value for the same pending field when Runner's accepted value remains unchanged. Protected inputs follow the supplied contract and are cleared on submission. On process loss, Hub preserves unverified operation evidence and offers explicit reconnection and Runner-owned recovery without resending the action.

## Operation details

The observer uses `operations.list` for membership, consumes progress and terminal operation records from Runner events, and requests `operations.get` by exact ID where current detail or terminal evidence is missing. Cancellation is sent to Runner by exact ID when available. The resizable bottom [Management log](../../src/hub/ProjectManagementLog.tsx) shows the exact attempt's incremental activity and elapsed time and offers collapse, maximize and copy. Work start or failure exposes the log while leaving the current editor selected. Settings, registration and operation details share [diagnostics](../../src/hub/ProjectDiagnostic.tsx), including actionable summaries, expandable sanitized details and links to the corresponding activity.

## Main Hub integration

The Project menu indicator prioritizes unacknowledged errors over active work. Explicit selection opens the exact operation and its log in the existing management window. Failure, partial, uncertainty and operation-required user actions use the Hub's notification queue and preferences. Actual registration receipts and Settings outcomes feed the [Single Entry Hub Log](hub_logs.md). Wizard input, navigation and Review produce no Project completion records. Overlapping response and event evidence is deduplicated by operation and outcome. Activity and diagnostics remain available after acknowledgement.

## Focused evidence

- [Native pipe tests](../../src-tauri/src/project_management_tests.rs) cover correlation, stderr isolation, startup, process exit and explicit shutdown.
- [Windows Tauri probe](../../tests/native/webdriver/project-management.mjs) separates read-only installed Runner coverage from the disposable native mutation case. The latter exercises Link, Unlink, Reconnect, New Project Create and Settings through Runner. It uses a scripted GitHub peer and a local Git remote for Create, and checks Hub Log restoration and process settlement.
- The companion `project-management-partial` case rejects a push at the disposable Git peer and checks the native Project indicator, notification and retained Hub Log result for the same Create attempt.
- [Renderer regression](../../tests/e2e/project-management.spec.mjs) exercises exact Review and operation identity, completion before acceptance and after the observation limit, progress, diagnostics, log controls and process loss with a controlled bridge. [Notification regression](../../tests/e2e/work-notifications.mjs) covers the main Hub projection and explicit operation navigation.
