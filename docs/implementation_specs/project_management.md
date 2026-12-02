
# Project Management in Hub

## Process and window ownership

The Project menu opens the decorated Windows Project Management window. Closing it hides the existing WebView, so the selected Project, Settings page and in-progress input remain available. The main Hub can continue to receive input and hide to the tray independently. The native application owns one lazy connection to the verified installation for the lifetime of the Hub. The active management installation stays bound until Hub exits.

[ProjectManagementProcess](../../src-tauri/src/project_management.rs) resolves the installed Python environment and Workspace through the shared installation resolver. It launches Runner Project Management with explicit arguments and three redirected pipes. The Windows Job contains the process tree from process creation. The process owner admits requests after the exact protocol ready record and drains the protocol and diagnostic streams independently. Main-window destruction on explicit Exit closes the request pipe, gives Runner a bounded interval to settle and verifies Job teardown. The current management implementation uses Windows Job containment.

## Runner and Hub responsibilities

Runner owns Project identities, display order, Settings availability and input contracts, draft and Review IDs, and operation admission and results. Hub keeps presentation state in the secondary window. Drag-and-drop uses a fresh Runner order capture and sends the entire owner-qualified order. The Settings view uses Runner entries and the exact returned action, draft, interaction and Review identifiers.

An accepted Apply is tracked by its exact operation ID. The presentation consumes ordered activity events and reads the retained operation for settlement and cancellation eligibility. If the connection fails, an explicit reconnect reads retained operations again. Hub does not replay effects and a new connection cannot recover drafts from a previous Runner process. [The typed event subscription](../../src/hub/projectManagement.ts) is available to both the main Hub and the management window.

## Focused evidence

- [Native pipe tests](../../src-tauri/src/project_management_tests.rs) cover correlation, stderr isolation, startup, process exit and explicit shutdown.
- [Windows Tauri probe](../../tests/native/webdriver/project-management.mjs) provides a read-only installed Runner case and a disposable installation case for ordering, typed Settings, Review, Apply, Discard, close and reopen, tray hide and explicit Exit.
