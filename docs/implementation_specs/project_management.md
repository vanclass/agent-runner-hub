
# Project Management in Hub

## Process and window ownership

The Project menu opens five destinations in order: Project Management, New Project, Link Existing Project, Reconnect Project, and Unlink Project. Each destination has its own title and content inside the same decorated Windows window. Closing the window hides the existing WebView and preserves its active destination, Settings drafts, registration drafts, and operation observations. The main Hub can receive input, allocate Runners, and hide to the tray independently. The application keeps one lazy connection bound to the verified installation until Exit.

[Project Management](../../src-tauri/src/project_management.rs) configures an independent `runner.project-management.v1` instance of the [native management host](../../src-tauri/src/management_desktop.rs). The host shares verified interpreter resolution, the Windows Job and correlated redirected pipes with [Workload Management](workload_management.md). The verified interpreter reserves redirected input for Runner’s protocol reader and gives child commands an independent default input handle. Once [tray Exit is admitted](runner_terminals.md#windows-tray-lifecycle), the host closes the request pipe, drains the Runner stream and settles the owned process tree before Hub destruction. The Project observer marks unresolved attempts unverified and submits result records to Hub Log before the main WebView exits. An unverified shutdown also produces a Hub diagnostic record.

## Runner and Hub responsibilities

Runner owns Project registration, identity, display order, Settings availability and input contracts, operation admission, effects and outcomes. The persistent management WebView owns workflow state and one [operation observer](../../src/hub/ProjectOperationObservation.ts). The main Hub consumes a projection containing counts, result identities and attention; it issues no parallel observation requests. Ordering uses a fresh Runner capture and submits the entire owner-qualified order. A baseline conflict reloads `projects.list` and leaves the next ordering action to the user.

Project Management keeps the searchable, reorderable Workspace and Project list on the left. The right pane opens on the latest activity overview. Selecting Workspace or a Project opens its Settings, with a return control for the overview. Settings displays Runner entries, field types, and supplied dependency metadata. Runner controls enabled and editable state. Successful registration and settled Settings Apply reload `projects.list` and reconcile selection using owner-qualified identity and authoritative rename evidence.

## Registration

New Project displays Project Information, Project Type, SCM, Add-ons, Review, and Create. Link Existing displays Project Information, Project Folder, SCM, Version Management, Review, and Link. Each [wizard](../../src/hub/ProjectRegistrationScreen.tsx) follows the canonical Runner phase and shows the [controls](../../src/hub/ProjectRegistrationView.tsx) for that phase. Selecting a reached earlier step issues sequential `registration.back` requests. Each request uses the current draft and interaction and waits for the exact operation and updated view before proceeding. A rejection, required decision, unavailable draft or unexpected transition stops navigation. Forward transitions and execution use the supplied actions and Review identifiers.

Reconnect has a separate destination and Link draft. Runner recognizes the exact existing folder and identity and supplies the reconnect Review, which can bypass ordinary Link phases. Unlink displays eligible connected Projects and Runner's consequences. Selecting a Project dispatches the supplied selection directly when selection executes. The return control opens Project Management and retains the Unlink draft.

Registration drafts and attempts belong to the current connection. The accepted response binds the exact operation to its draft and interaction. An earlier event is retained until that binding arrives. A terminal event received after bounded detail checks still settles the owning draft and triggers the appropriate Project-list refresh. A rejected input keeps the local value for the same pending field when Runner's accepted value remains unchanged. Protected inputs follow the supplied contract and are cleared on submission. On process loss, Hub preserves unverified operation evidence and offers explicit reconnection and Runner-owned recovery without resending the action.

## Operation details

The overview selects the highest durable Runner sequence per registered Project across Settings Apply, Project Update, and publication retry. It uses canonical identity and retained rename evidence. Dates display in local PC time as `yyyy-MM-dd HH:mm`, using completion for terminal operations, start for running operations, and acceptance for waiting operations. Missing timestamps display an unavailable marker. A newer success replaces an earlier failure in the overview.

The observer uses `operations.list` on connection and explicit activity refresh. Runner events update retained observations, and `operations.get` fills missing outcome or diagnostic evidence for the latest displayed operation, bound active work, or exact diagnostic navigation. The resizable [Management log](../../src/hub/ProjectManagementLog.tsx) shows activity and elapsed time for the selected attempt. Registration scopes it to the current draft. The current screen shows progress and exposes exact cancellation when Runner supports it. Technical evidence and logs open on request. Ordinary success uses inline status and the Hub log. Settings, registration and operation details share [diagnostics](../../src/hub/ProjectDiagnostic.tsx) for actionable summaries and expandable, copyable evidence.

Expanded and copied diagnostics use the same allowlisted projection of Runner's sanitized payload. It retains nested failure codes, child paths and details, native errors, and exception-chain evidence including Windows error codes. Credential fields and arbitrary payload fields stay outside the projection.

## Main Hub integration

The Project menu indicator prioritizes unacknowledged errors over active work. Failure, partial, uncertainty and operation-required user actions use the Hub's notification queue and preferences. Explicit selection opens the exact operation and its log in the existing management window. The [Single Entry Hub Log](hub_logs.md) records authoritative operation outcomes by operation and outcome.

An execution request can need attention before Runner supplies an operation ID. The observer retains its action, draft and diagnostic and distinguishes Runner rejection, native proof the request was unsent, and unverified delivery. These notices reach the main Hub while the management window is hidden. Selecting the notice focuses the retained diagnostic and selects the associated draft if it is available. If the connection is gone, the diagnostic remains accessible alongside connection feedback.

The observer uses matching Runner evidence to associate uncertain delivery with an operation and retire the request notice. The Hub records the operation outcome once and sends no automatic mutation retry. When Runner lacks sufficient evidence to correlate an attempt, the request remains unverified. Wizard input, navigation and Review keep their feedback on the management page.

## Focused evidence

- [Native pipe tests](../../src-tauri/src/project_management_tests.rs) cover correlation, stderr isolation, startup, process exit and explicit shutdown.
- [Windows Tauri probe](../../tests/native/webdriver/project-management.mjs) separates read-only installed Runner coverage from the disposable native mutation case. The installed case measures all five destinations in Light and resized Black layouts through normal and compact menus. The disposable case exercises Link, Unlink, Reconnect, New Project Create, and Settings through Runner. It uses a scripted GitHub peer and a local Git remote for Create, and checks Hub Log restoration and process settlement.
- The companion `project-management-partial` case rejects a push at the disposable Git peer and checks the native Project indicator, notification and retained Hub Log result for the same Create attempt.
- The focused `project-management-diagnostic` case invalidates a disposable Settings draft's Review and observes the native rejection notice and diagnostic selection without an operation ID. It uses the focus-required probe mode because notification selection activates the management window.
- [Renderer regression](../../tests/e2e/project-management.spec.mjs) exercises exact Review and operation identity, completion before acceptance and after the observation limit, progress, diagnostics, log controls and process loss with a controlled bridge. [Notification regression](../../tests/e2e/work-notifications.mjs) covers the main Hub projection and explicit operation navigation.
