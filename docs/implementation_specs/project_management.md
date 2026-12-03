
# Project Management in Hub

## Process and window ownership

The Project menu opens the decorated Windows Project Management window. Closing it hides the existing WebView and preserves the selected Project, Settings page, registration draft and in-progress input. The main Hub can continue to receive input and hide to the tray independently. The native application owns one lazy connection to the verified installation for the lifetime of the Hub. The active management installation stays bound until Hub exits.

[ProjectManagementProcess](../../src-tauri/src/project_management.rs) resolves the installed Python environment and Workspace through the shared installation resolver. It launches Runner Project Management with explicit arguments and three redirected pipes. The Windows Job contains the process tree from process creation. The process owner admits requests after the exact protocol ready record and drains the protocol and diagnostic streams independently. Main-window destruction on explicit Exit closes the request pipe, gives Runner a bounded interval to settle and verifies Job teardown. The current management implementation uses Windows Job containment.

## Runner and Hub responsibilities

Runner owns Project registration, identity, display order, Settings availability and input contracts, and operation admission and outcomes. Hub keeps presentation state in the secondary window. Ordering uses a fresh Runner capture and submits the entire owner-qualified order. A baseline conflict reloads `projects.list` and leaves the next ordering action to the user.

Settings displays Runner entries, field types, and supplied dependency metadata with each setting. Runner controls enabled and editable state. Successful registration and settled Settings Apply reload `projects.list` and reconcile selection using owner-qualified identity and authoritative rename evidence.

## Registration

New Project, Link Existing Project, and Unlink Project open their Runner drafts through the existing management connection. Reconnect Project enters the Link workflow, where Runner recognizes the exact existing folder and identity and supplies the reconnect Review. The [registration view](../../src/hub/ProjectRegistrationView.tsx) displays Runner screens, phases, entries, directory controls, scalar and confirmation prompts, SSH readiness, Review, and result or recovery evidence. Navigation uses the current draft, interaction, action, and required Review identifiers. Unlink displays Runner's consequences and dispatches the supplied selection directly when selection executes.

Registration drafts and attempts belong to the current connection. On process loss, an in-flight attempt remains unverified. Explicit connection recovery allows the user to reopen New or Link and discover pending work through Runner. Hub never resends a lost registration action.

## Operation details

The window reads `operations.list` for membership and uses `operations.get` with the exact ID for detail and settlement. Ordered activity events, stage, elapsed time, state and outcome appear alongside user-facing diagnostics, completed effects and available result or recovery evidence. Cancellation uses `operations.cancel` for the exact operation when Runner marks it cancellable. Hub retains activity in memory. The typed event subscription remains available for later Hub Log and main-window integration. [Operation presentation](../../src/hub/ProjectOperationDetails.tsx) · [Management client](../../src/hub/projectManagement.ts)

## Focused evidence

- [Native pipe tests](../../src-tauri/src/project_management_tests.rs) cover correlation, stderr isolation, startup, process exit and explicit shutdown.
- [Windows Tauri probe](../../tests/native/webdriver/project-management.mjs) provides read-only installed Runner coverage and a disposable installation case for order, Settings, Link, Unlink, Reconnect, New Project input and folder creation, close and reopen, tray hide and explicit Exit.
- [Renderer regression](../../tests/e2e/project-management.spec.mjs) exercises the order conflict, Settings metadata, exact Review and operation IDs, progress, partial recovery, cancellation eligibility and connection loss with a controlled bridge.
