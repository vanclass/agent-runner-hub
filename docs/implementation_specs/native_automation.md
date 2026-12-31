# Native Tauri automation

## Test build and driver boundary

The project-owned standalone entry is `npm run test:native:probe`, implemented by
[`tools/native-probe/hub.mjs`](../../tools/native-probe/hub.mjs) through the npm
smoke wrapper. It supplements the
managed headless Playwright entry and existing Rust acceptance paths; it does not
replace their fixtures, schedule suites or authorize desktop input.

## Windows foreground fixture setup

[`tests/native/foreground/fixture.mjs`](../../tests/native/foreground/fixture.mjs)
exports `createForeground(root, { expectedHead, synthetic, signal })` for a fresh Windows process.
Its `close()` requires normal root exit and an empty kernel-owned process job before
removing invocation-owned profiles. Unverified launch or descendant exit preserves
the attempt. The root joins its job while suspended, covering children born before
renderer inspection and during teardown. Consumers create their own fixture; no process
or input authority transfers between runs. The setup smoke is:

```text
node tests/native/foreground/smoke.mjs --project-root <absolute checkout> --expected-head <revision> --evidence-dir <new absolute evidence directory>
node --test tests/native/foreground/foreground.test.mjs
node --test tests/native/foreground/ownership.test.mjs
node --test tests/native/foreground/source.test.mjs
node --test tests/native/foreground/evidence.test.mjs
node tests/native/foreground/validate.mjs
```

The entry reuses managed preparation, build ownership and backend staging with the
ordinary desktop features. It embeds the checked-out frontend plus a staged-only
bootstrap, copies and hashes an invocation-owned launch image under the build lease,
and starts hidden but focusable. The explicit checkout and expected revision are
checked before staging. The [frontend source owner](../../tests/native/foreground/source.mjs)
compares effective source, public assets and build-configuration bytes with that
revision before and after the build; changed, missing or untracked inputs block setup.
Each mode retains this input inventory alongside its packaged assets and executable.
The smoke checks both retained inventories against the admitted checkout again at
handoff, after process/profile settlement. Changed renderer inputs reject the pair;
a metadata-only revision can reuse observations when all effective input bytes match.
The repeatable `validate.mjs` entry binds to its executing checkout and revision,
records a fresh pair in a unique task-local evidence directory, and verifies it
without rewriting earlier records. Integrated validation must execute this entry
on reconciled content when renderer inputs have changed; earlier smoke success
does not establish readiness of that content.
The owner locks and checks that image before launch;
another invocation may rebuild the shared cache without replacing a retained image.
The Windows owner presents only its own HWND without activation. Plain startup
and optional synthetic image list/read readiness are separate setup observations;
the bootstrap preserves unrelated IPC, installation verification and authentication.
Setup markers use the existing Hub log IPC, without a WebDriver/debug listener or
production command. Evidence distinguishes setup failures and clean settlement.
These checks issue no native input and establish no product gesture acceptance.
Focus-required Candidate acceptance uses its separately authorized host input owner;
ordinary WebDriver cases and default launch remain nonactivating. The opt-in probe
mode below can combine authenticated observation with separately owned native input.

## Reusable environment and cases

[`suite.mjs`](../../tools/native-probe/suite.mjs) composes explicit case definitions
under `node:test`. [`case.mjs`](../../tools/native-probe/case.mjs) defines the stable
contract: path-safe `id`, explicit `background`, `nonactivating` or Windows-only
`focus-required` presentation,
`ready(browser)`, `run(browser)` and a displayed-case `observe(browser)` assertion.
Cases own application readiness and feature assertions; they contain no OS window
operations. Adding a case changes composition, never a feature branch in the executor.
[`dom.mjs`](../../tools/native-probe/dom.mjs) provides selector-based synthetic
interaction and state queries for the existing driver.
[`hub-actions.mjs`](../../tests/native/webdriver/hub-actions.mjs) composes those
primitives for installation, Runner navigation, requested settings and composers.
Composer attachment operations target the mounted Single Entry or selected Runner
composer. Scripted path drops enter the existing Tauri event listener. Simulated
paste uses event-local text or image bytes and preserves the composer as the draft
and attachment owner. Ordinary submission still performs authenticated reference
registration and Work admission. Single Entry checks assignment isolation before registration. Generated-image
operations use the existing list/read and viewer paths. Synthetic image fixtures
establish consumer behavior, while genuine provenance requires an authenticated
Runner item. Both local and generated previews use the same background viewer
operations for state, wheel zoom, and closing.
`Dom` and `HubActions` are importable from arbitrary cases. See the
[native probe usage guide](../../tools/native-probe/README.md#add-or-select-a-case)
for API and example code. Verify trusted OS interaction through its existing native
input owner.
On Windows a displayed case may request `windowWidth`; the existing placement
adapter sizes only its owned HWND while retaining rear, nonactivating placement.
The responsive activity selection in `tests/native/activity.test.mjs` uses the
installed-Runner readiness and owned-session helpers to observe actual localized
selection guidance in Single Entry and Runner tabs. Its displayed checks cover
sentence/composer alignment, clipping and context-roundtrip geometry. It does not
submit work or claim verified settings application from guidance text.

[`environment.mjs`](../../tools/native-probe/environment.mjs) builds once per suite,
starts a new process with cleared invocation-owned profile directories for each case,
and retains staging until suite teardown. A focus-required invocation opts into a
focusable staged main window and the allowlisted `HUB_NATIVE_PRESENTATION` test
mode together. Mixed ordinary/focus-required suites are rejected; ordinary builds
stay unfocusable. No Cargo feature, dependency graph or production IPC is added.
[`lifecycle.mjs`](../../tools/native-probe/lifecycle.mjs)
orders process/listener readiness, driver connection, case readiness/actions,
presentation/observation and driver/process/profile settlement. Focus-required
cases finish readiness and nonactivating placement before providing the owned PID and HWND.
The Windows owner can post a native Close request to that exact main HWND and independently
observe visibility afterward. Computer Use owns focus acquisition and trusted keyboard or pointer input.
The case's mandatory `settle(browser)` must verify input release and any submitted
Discussion authority before driver deletion. Failure preserves driver/process/profile
resources and records a non-pass result. Ordinary no-activation assertions remain
through teardown; focus-mode evidence retains activation samples and HWND/PID checks.
Driver configuration
belongs to [`driver.mjs`](../../tools/native-probe/driver.mjs); native evidence checks
belong to [`observations.mjs`](../../tools/native-probe/observations.mjs).

Installed presentation acceptance allocates through Add Runner before connection
observation; background pool readiness is not an admission prerequisite.
The mounted terminal and active tab bind the existing RunnerSession PTY identity,
then authenticated native observations and receipts verify its generation.
`single-entry-work` and `semantic-work` use normal UI handlers while hidden
and check authoritative work start, completion, release and draft clearing.
Each has a separate `-presentation` case for output and composer geometry. See
[`runner-flow.mjs`](../../tests/native/webdriver/runner-flow.mjs) and
[`semantic-work.mjs`](../../tests/native/webdriver/semantic-work.mjs).

The Windows background [single-entry-issue-location](../../tests/native/webdriver/single-entry-issue.mjs) case uses the [disposable IssueRun producer](../../tests/native/webdriver/issue-sidebar-lifecycle.mjs) with `--producer-source` pointing to a local Runner repository. It compares a deliberately invalid combined plan with a Custom display submission to an eligible Issue tab. The plan impact, rendered mode, submitted instruction and reference bundle in the receiving Discussion input establish separate properties. The peer is scripted and the image enters through the composer paste handler.

The background `single-entry-fresh-continuation` variant requires a new tab and checks its mounted status stack for a continuation incident during active Pure Direct work and after successful release.

The explicitly selected [Single Entry role cases](../../tests/native/webdriver/subagent.mjs) use the installed Runner and a real Provider. `single-entry-role` checks a single matching dialogue submission. `single-entry-report` checks Versioning navigation and cancellation before submitting a later-page report. The retained Turn and accepted attempt establish execution identity independently of the current command list.

Each case records its identity, invocation, host, architecture, presentation and
observations independently. Prerequisite blocks, failures and unverified observations
are distinct outcomes; cleanup failures prevent a pass. The suite cannot continue
with another process when a prior owned process has not settled.

The probe reuses managed environment preparation, checkout build ownership, native
staging and applied desktop features through [`build.mjs`](../../tools/native-probe/build.mjs).
Only staged configuration receives [`tauri.test.json`](../../tests/native/webdriver/tauri.test.json),
embedded frontend assets, isolated application directories and the nondefault
`native-webdriver` Cargo feature. Original configuration, Cargo lock resolution
behavior and ordinary build entry points remain unchanged. The staged lock is used
with `--locked`; the existing native infrastructure resolves it per invocation.

[`src-tauri/src/lib.rs`](../../src-tauri/src/lib.rs) registers the optional
`tauri-plugin-wdio-webdriver` only for supported desktop test builds. Release builds
reject the feature. Test startup requires an explicit nonzero port, application
directory override and initially unfocused windows. The default is hidden and
unfocusable. The debug-only Windows guard also admits an explicit focusable main
window, with a separate opt-in for visibility at creation. Ordinary builds do
not compile/register the optional server. The probe checks the ordinary active
dependency graph and compiles the ordinary library without the feature.

The published `@wdio/tauri-service` 1.5.1 embedded provider was evaluated against
Tauri 2.12.2 / tauri-build 2.7.1. Its embedded Rust plugin 1.5.1 and standalone
WebdriverIO 9.31.9 client are used directly: the probe owns process creation rather
than handing it to the service launcher, whose environment merge/logging would
require additional isolation. No frontend WDIO extension, `withGlobalTauri`,
`wdio:default` permission grant or production IPC command is added. The embedded
plugin's default permission set is empty; HTTP script execution is unauthenticated
and is secured here by test-only compilation and local runtime isolation, not ACLs.

The Windows [mixed-resize case](../../tests/native/webdriver/work-pages.mjs) uses the isolated work-page producer with `--producer-source`. Its [fixture](../../tests/native/webdriver/task-recovery-bootstrap.py) registers synthetic saved PNGs through the producer observer and publishes its reference spans with the Markdown and separate completions. The case exercises ordinary document and image links through native previews using files outside the fixture Runner installation. The displayed WebView2 check compares image positions and decoded URLs, retained Markdown structure, and scroll position across fitted ConPTY sizes, including OS maximize and restore. It checks the displayed status lines after scrolling them into view because offscreen Markdown can skip layout. Live Provider provenance requires separate evidence.

The Windows `runner-page-history` case drives authenticated history v2 after a full Hub restart. The isolated producer exercises Direct, Pure Direct, Subagent, Task, Issue, Design, Language and Art selector paths, including advisory results without a divider. `runner-art-history` isolates the inspection selector and advisory end. `runner-image-history` checks generated images at their inline and figure placements, plus an ordinary local image reference. The producer supplies scripted input and results through Runner's presentation and retained image owners. [Restart case](../../tests/native/webdriver/page-history.mjs), [producer fixture](../../tests/native/webdriver/page_history_fixture.py)

The focused Windows `runner-task-history` case uses the same isolated producer with a styled command spanning three history responses. It checks the active command across physical row wraps, the completed viewer and the historical page after restart. The fixture records continuation use and fragment counts without retaining request bodies. Pass `--producer-source` with the local Runner source checkout.

## Windows file-drop acceptance boundary

The debug WebDriver build has no OLE source plugin or source-startup command.
Windows file-drop acceptance uses ordinary Explorer drags into non-composer Hub
content with Runner and Single Entry active separately. Exercise a single item and
a mixed selection of multiple files and folders. Compare the WebView2 native
reply with the selected absolute paths, verify one staged entry per distinct path
and confirm inactive selections stay isolated. Shell IDList Array-only sources
are outside this ingress contract.
Authenticated preflight is a separate evidence status. Scripted event emission
establishes only fixture integration and cannot establish either native transfer.
Historical OLE source/capture failure evidence remains in the retained task reports;
it does not establish Hub-window ingress or attachment delivery.

Video Editor acceptance uses a native file drag from Explorer or a trusted OS file
source into the owned Hub fixture with its normally installed Runner. Observe
playback after the drop, replacement in windowed and fullscreen presentations,
rejected input preserving the source and timeline, and hover clearance without
layout movement. Check attachment isolation while the editor is open and ordinary
Hub routing after closure. The [editor renderer tests](../../tests/e2e/video-editor.spec.mjs)
emit scripted Tauri events and cover the renderer routing and feedback boundary.

For log text, perform browser-native drags from both log surfaces in the owned
Windows Hub. Observe the exact caret insertion, history and retained source selection.
Check external plain-text transfer, drag image readability, native cursor feedback
and Escape cancellation separately from scripted renderer interaction.

## Windows process, window and observation

[`owner.mjs`](../../tools/native-probe/owner.mjs) selects a platform adapter;
[`protocol.mjs`](../../tools/native-probe/protocol.mjs) owns its stdio session.
The [Windows adapter](../../tools/native-probe/platforms/windows.mjs) starts hidden PowerShell
with an environment allowlist. Application/WebView profile and scratch remain
invocation-owned. User home is isolated by default; an explicit Windows
`createEnvironment` option, `preserveUserHome`, retains the normal `USERPROFILE`,
tool-search `PATH` and OpenSSH's required `ProgramData` for installed-Runner
acceptance. It copies no credentials and leaves application data isolated.
Inherited Runner credentials and WebView debugging arguments remain excluded.
The adapter launches the test executable and retains its
original process handle. Window discovery additionally matches the test main-window
title. It never adopts an existing Hub/Runner or changes a user-owned window.

Before HTTP connection, the adapter verifies the exact owned process exposes only
the selected `127.0.0.1` listener. Port reservation is released before launch; a race
fails ownership verification instead of adopting another listener. Startup, driver
connection and actual renderer readiness are separate checks.

Windows restart and teardown deliver the Hub's explicit Exit event through the
existing main WebView. Teardown simulates the confirmation's window presentation
and selects Exit in the DOM if the Hub asks for confirmation. The actual workspace
save and native destruction still run, and the process handle verifies normal
exit and WebDriver listener release. The teardown stays nonactivating and works
with either Close Button Behavior. The instance-storage case also uses the
native close request directly to check the default exit and the tray hide path.
Actual Windows tray interaction needs trusted input on the fixture's tray icon.
If graceful exit fails, the owner reports forced cleanup of its exact process
handle as a failed teardown.

The ordinary main window starts hidden and unfocusable. After a hidden DOM observation/action,
Windows `SetWindowPos` places only that HWND on the primary monitor at `HWND_BOTTOM`
with `SWP_NOACTIVATE`, `SWP_SHOWWINDOW` and `SWP_NOOWNERZORDER`. The probe verifies
visibility, stable HWND and that the foreground window is above it. Foreground PIDs
are sampled from before process creation through teardown; checkpoints also record
the foreground HWND. Sampling can miss shorter activation transients and is not a
universal no-activation guarantee across hosts. No foreground restoration is attempted.

[`probe.mjs`](../../tests/native/webdriver/probe.mjs) observes the actual native asset
origin, Tauri runtime, installation dialog and fresh profile. A scripted DOM click
runs the real React theme handler; DOM state, pressed state and persisted preference
must agree. A renderer screenshot and visible DOM check follow nonactivating display.
This establishes background DOM and displayed nonactivating observation for the
exercised path. Scripted DOM events do not prove trusted keyboard/mouse input,
terminal routing, clipboard, OS dialogs or focus-required feature acceptance.

[`language.mjs`](../../tests/native/webdriver/language.mjs) independently exercises
the language selector's React handler, document language and persisted preference,
then observes those values after nonactivating display through the same lifecycle.
Windows cases start hidden by default. Background cases never display a native
window. The visible-at-creation opt-in verifies the PID, HWND and visibility
before native input, without a delayed show.

The background `semantic-work` case observes the installed Runner through a fresh
Hub session. It submits one read-only Provider instruction through the Runner
composer, correlates the original Work start and completion, and records sidebar
transitions through Running and settled Idle. An Unknown transition between two
Running samples leaves the active-work sidebar check unverified.

The Windows `task-recovery-toast` case stages the supplied producer's committed HEAD in a disposable installation. A controlled Provider capacity failure suspends a Task. The case restarts the Hub with its saved tab reference and waits for automatic recovery through Local Control. The recovered Runner selects Auto Resume at reset time. Both sessions must reach weekly capacity waiting with the same Task workload. The Hub must observe the recovered suspended Work without submitting another instruction.

After controlled renewal, the case compares the first nonterminal publication in the Hub with the settled local Git receipt. It checks the visible native Task Published card and originating tab, captures the card's copy request before it reaches the system clipboard, and checks configured audio playback and inactive-tab unread clearing. No Work or notification is injected into the Hub.

The Windows `desktop-work-toast-claude` case uses the configured Runner and Claude account in an owned Hub profile. Pass `--direct-root <absolute directory>` to check a specific existing Root against Runner's Pure Direct requirements. Without that option the probe tries a valid saved Direct Root or the checkout directory. If applying a different directory would update the shared preference, choose Pure Direct Run in Hub Quick Settings and apply an existing directory you want to keep. If Pure Direct Run is already selected, use the Direct Root field.

The case enables popups through Settings, submits one read-only instruction, and checks for successful Work settlement and a visible native popup with the originating tab's card. Select it with `--case desktop-work-toast-claude --runner-root <installed-root>`.

The displayed Windows [task-activity case](../../tests/native/webdriver/task-activity.mjs) uses `--case task-activity --producer-source <local-Workspace-repository>`. It stages the producer's committed HEAD. The scripted App Server holds completion while Hub submits Task instructions and interruption and continuation commands. Runner owns interruption, state transitions, detach and observation publication. The probe compares the event feed, native activity and tray, WebView observation serial and sidebar, and records per-transition screenshots under `temp/native-probe`. It also operates a background tab from its context menu while a second Task runs. The companion `--case task-supervision` seeds a validated Task under recovery supervision. An isolated fault after claim release exercises the explicit reconciliation dialog, return to idle and manual recovery. The `--case task-detach-recover` sequence admits a second Task in the released tab and waits for settlement before recovering the original workload by its recorded identity. These cases use disposable workloads and do not contact a live provider.

With `--producer-source <local-Workspace-repository>`, the [Issue submission cases](../../tests/native/webdriver/runner-issue-submission.mjs) use isolated Runner sessions and the scripted App Server. `runner-issue-unbound-references` starts without a Target, registers an image, checks Runner's rejection and selects Project alpha through Quick Settings. One ordinary instruction starts Discussion in the same tab. The case compares registration and consumption with one committed input and response. It matches the peer's image hashes to the separate investigation selection and Discussion invocations for that action. `runner-issue-unbound` omits the image. `runner-issue-unbound-additional` adds a second image after selection. `runner-issue-unbound-brief` uses Ctrl+Enter and checks one committed Brief and its matching Run authority.

The isolated `--case task-reference-resubmission` registers a PNG on an unset Target, observes `TARGET_REQUIRED`, selects Workspace and submits a fresh instruction with the required leading Target block. It checks the original reference ID during Runner consumption, the remaining pending set and the bytes passed to the scripted App Server.

The companion `--case task-instruction-routing` uses two completed fixture pages, a prefixed Target rejection and a corrected fresh submission. It delays the retained writer and the WebView parser separately, comparing [native subscriber cursors](../../src-tauri/src/desktop_terminal/stream.rs) with [mounted page and viewport observations](../../tests/native/webdriver/mounted-runner.mjs) and displayed rows. The [fixture](../../tests/native/webdriver/task-recovery-bootstrap.py) holds Task binding while Runner handles two more requests through the ordinary input consumer. The case checks their identities, outcomes, cleared text and untouched draft attachment. Scripted completion stays held for the execution check. The [simulated bridge](../../tests/e2e/instruction-routing.spec.mjs) also covers replacement during preflight and differing orders of Work and activity updates.

The `--case task-interrupted-recovery` branch holds the fixture writer after rejection and processes control requests at the preparation checkpoint after context creation. It checks interruption before delivery, explicit restart, the same paused workload, retained pages, an independently edited draft, absence of duplicate admission notices and the historical replay reason captured on the original control response before a subsequent read can retire it. The scripted producer controls publication timing. These observations cannot establish why a production writer stopped.

The Windows `task-cleanup-failure` case uses the same producer source and scripted peer. The [fixture](../../tests/native/webdriver/task-recovery-bootstrap.py) injects a browser return error after validation and leaves cleanup unproven to exercise restricted supervision without a real browser. Runner owns admission, failure projection, console output and Local Control publication. The case checks ordered Work events, the mounted submission, original terminal diagnostic, recovery activity and enabled Task controls in the original session. This does not exercise browser cleanup policy.

The background Windows [`task-interrupt-resume` case](../../tests/native/webdriver/task-interrupt-resume.mjs)
uses the normally installed Runner and an explicitly named disposable registered
Project with local publication. It submits TaskRun work, interrupts it, and
holds suspension past the previous 60-second completion deadline. It correlates
the scoped Resume timeout with its late final receipt. Native snapshots and
mounted sidebar and Quick Settings values are observed independently. A second
successful TaskRun must use the original tab, PTY session and control generation.
Select it with `--case task-interrupt-resume --runner-root <installed-root> --task-target <fixture-project>`.

The background Windows [deferred global restart case](../../tests/native/webdriver/task-deferred-restart.mjs)
uses an installed Runner and a disposable local Task Run Project. It schedules
one global restart during owned execution, then checks the original Work
completion, original PTY exit, same-tab replacement, retained draft and terminal
output, and retirement of the restart operation. Select
`--case task-deferred-global-restart --runner-root <installed-root>`.
The case requires an installation without external Task settlement notifications.

The Windows [Task preparation notification case](../../tests/native/webdriver/task-recovery-toast.mjs)
uses `--case task-preparation-toast --producer-source <Runner-checkout>`. The isolated
Runner fixture injects a source synchronization error during fresh Task binding
and checks that allocation was never called. The Hub submits through the Runner
composer and observes the settled Work, one visible failure card with its code
and one non-silent Web Audio playback. This checks delivery through the native
window and audio graph without requiring an Agent Turn or a working SSH account.

The case then feeds a separate synthetic suspension, Resume and publication
through the mounted Runner Work receiver. It checks that the Windows stack keeps
the independent preparation card, replaces the interruption and sends the
revision only after a WebDriver click. The fixture intercepts clipboard IPC.
This part exercises the Hub and popup without publishing a real Task.

The Windows background [suspended Task restart case](../../tests/native/webdriver/task-recovery-toast.mjs)
uses `--case task-suspended-restart --producer-source <Runner-checkout>`. It stages the
capacity recovery fixture, invokes Restart from the suspended tab and checks
original PTY exit, same-tab replacement and recovery of the exact workload.
The renderer suite separately injects the command completion timeout.

The Windows `task-control-fault` case in [Task activity](../../tests/native/webdriver/task-activity.mjs)
uses `--producer-source <Runner-checkout>` with an isolated scripted Task.
It corrupts one observation receipt in the fixture, requests a fresh observation,
then closes the inherited control channel. Each phase requests a new PTY token
after its control transition and checks the owned PID, session, native activity
and displayed sidebar. The sidebar shows Unknown during the failed observation
and after disconnection. Interrupt depends on the current command catalog.
Releasing the scripted provider separately permits exit.

The companion `task-live-output` case uses the same producer source. It checks
the active menu, in-place PTY progress and subsequent output, then releases the
scripted Turn. The fixture prints the terminal Work outcome for the displayed
output check. The case also verifies the idle marker and completed menu.

The Windows background [Task availability case](../../tests/native/webdriver/task-availability.mjs)
uses `--case task-availability --producer-source <Runner-checkout>` with an
isolated Git archive, scripted Task App Server and disabled fixture delivery.
It submits a mismatched Target, checks immediate Restart and Fast changes,
then submits valid work on the same tab at the default tier. During execution
it registers, replaces, cancels and registers a Run Mode reservation and
schedules Restart all Runners. The case joins the final run and action IDs
to released settlement and checks Work completion, original PTY exit,
same-tab replacement, draft retention and retirement of the restart operation.
The focused `--case task-scheduled-restart` accepts the same producer source.
It skips the active settings changes and independently checks global restart
reservation, completion before replacement, original exit and retained draft.
The companion `--case issue-settings-reservation` uses live Issue Discussion
and a Target reservation. See [Quick Settings](runner_session_config.md).

[`issue-sidebar-lifecycle`](../../tests/native/webdriver/issue-sidebar-lifecycle.mjs)
uses the background Windows WebView2 path to correlate the sidebar row and computed
accessible marker with authentic Local Control observations. The case stages the
accepted Runner producer revision in its own installation and uses the real Hub
resolver and inherited handles. The producer exercises ordinary Work, Discussion
commit and activity projection with the existing scripted App Server peer and a
disposable Workspace and local publication remote. The fixture submits its fixed
reply once through the existing Discussion harness after observing the same
authenticated binding in a committed wait. This procedure exercises the
fixture-provider path. Installed-provider and physical desktop input properties
require their own observations.

`issue-tab-run` uses the isolated producer's committed source. The fixture
prepares one Brief through authenticated Local Control, then opens the background
Runner tab's menu in WebView2. The case checks the typed request-accepted receipt
on that connection, the retained composer draft and the absence of a second
Brief staging receipt. The [renderer cases](../../tests/e2e/runner-tab-menu.spec.mjs)
separately check the exact argument-free request, attachments and delivery faults
using simulated transport.

Session deletion precedes native close. The Windows adapter sends `WM_CLOSE` only
to its process-owned main HWND, waits, and uses its retained process handle only if
forced cleanup is necessary. Forced exit is not a passing probe. Listener release
and removal of invocation profiles/staging are checked after process settlement.
Unsettled ownership prevents data cleanup. No process-name/tree-wide cleanup is used.

## Control loss recovery

The Windows [control loss case](../../tests/native/webdriver/control-loss-recovery.mjs) uses `--case control-loss-recovery --producer-source <local-Runner-repository>`. Its [fixture](../../tests/native/webdriver/control-loss-bootstrap.py) seeds a Design discussion in a disposable Git Product and answers each turn with a controlled Advisor reply. After several turns the fixture sends one control line above the v1 limit while its Runner stays alive. The case checks the tab status and tab menu, then exports the discussion through the menu while control is disconnected and reads the published ZIP for its manifest identity and discussion history. It then recovers and checks exit of the original process, the restored `run_id` and digest, and a following turn. Finally it types `/run` into the Runner terminal, without a Hub Run request, and checks that the tab menu changes to the registration token in the producer's journal. It cuts control again and reads the registration ZIP exported from the disconnected tab. It establishes no Provider behavior. The producer must be able to recover its own Design discussions.

## Isolated view replacement

The Windows [document and WebView case](../../tests/native/webdriver/replacement.mjs) and [controlled Task case](../../tests/native/webdriver/controlled-replacement.mjs) use the existing isolated producer staging, WebDriver and owned shutdown. A debug-only [native fixture](../../src-tauri/src/native_automation_windows.rs) on the owned process pipes can observe session activity, read the installed Windows tray menu and dispatch a command by menu ID to its own tray HWND while the document is unavailable. It can also direct this renderer to its crash page or replace the document with a blank page. [Recovery](runner_terminals.md#windows-hub-ui-recovery) always follows the production coordinator. The Windows owner verifies the current WebView2 browser handle, parent, start time and isolated profile before inducing browser loss. The production application exposes no test command for this.

For a stalled output receipt, the document case interrupts delivery in the isolated WebView and observes the native sent and acknowledged cursors. It requires a recovery request naming the same epoch, PTY and sequence, automatic reattachment, terminal replay and subsequent command completion on the original processes.

Compare process creation times, Runner session IDs, PTY bindings and control generations before and after attachment. Document reload, actual browser loss, detached output progress, active Task identity, parsed terminal history and visibly displayed rows establish different properties. The controlled producer uses a scripted Task peer and numbered fixture output. It provides no evidence of external provider execution.

The document case checks automatic renderer reload, tray recovery during a stall, and retry exhaustion with an invalid selection checkpoint. The Task case checks temporary and persistent stalls, completion during confirmed document absence, popup presentation and subsequent historical suppression. The separate [tray lifecycle case](../../tests/native/webdriver/tray-lifecycle.mjs) runs through `createEnvironment` with `focusRequired: true` and `visibleAtCreation: true` for Close, Open Hub and Exit confirmation. The native runtime must create the visible window, since placing an initially hidden HWND externally can leave its cached visibility stale. Computer Use owns foreground acquisition and settlement. Native menu command dispatch does not exercise Explorer pointer hit testing.

## Platform and follow-up boundaries

Windows uses WebView2 and the installed MSVC/SDK/Rust preparation. The same optional
embedded plugin supports macOS WKWebView without SafariDriver, external tauri-driver
or a service key. The build adapter selects the native macOS triple and a test-only
incognito store; the Rust test boundary remains shared. Xcode Command Line Tools
and Rust are prerequisites. The [macOS adapter](../../tools/native-probe/platforms/macos.mjs)
compiles its Swift owner with Xcode tools. It launches the exact executable using
`posix_spawn` and an allowlisted environment, isolated HOME/application paths and
incognito WebKit storage. The owner serializes signaling and `waitpid` for the original
unreaped child; it never adopts a discovered PID or signals after reaping.

The existing debug-only feature includes [macOS startup ordering](../../src-tauri/src/native_automation_macos.rs).
Tauri startup respects the active application. The window stays hidden through Tao's
launch hook; at Ready, an explicitly displayed case uses main-thread `NSWindow.orderBack`,
never Tauri show/focus. Background cases remain hidden. This is a startup presentation
choice, not a runtime command or privileged test API. The case evidence records whether
actions began hidden or already nonactivating; a displayed window cannot satisfy a
background case. A current foreground application is required before launch.

The Swift owner observes AppKit activation notifications and CoreGraphics window
ordering. Public `lsof` process/file records gate HTTP on the selected literal IPv4
loopback listener. Missing observation/placement capability fails explicitly, without
Accessibility, input, user-window changes or an activation fallback. Ordering is
level/Space-dependent and must be checked on the actual host.

After driver deletion, macOS requests normal quit on the retained owned
`NSRunningApplication`, waits/reaps, and checks listener release before profile cleanup.
This is application quit, not Windows WM_CLOSE equivalence; it adds no window-close
test endpoint. Forced exact-child cleanup cannot pass. The existing application
session owner retains its shutdown responsibility. macOS compilation, launch,
persistence isolation, foreground behavior and native runtime acceptance remain
unverified until exercised on macOS; Windows fixture/source checks cannot establish them.

The [Hub development workflow](../../.github/workflows/hub.yml) offers the manual
`macos_drag_probe` input on a published ref. The
[Apple Silicon probe](../../tests/native/macos_drag_fixture/run-hub.mjs)
stages the Hub with production desktop features, isolated app data, and the
AppKit input driver. The [Runner fixture transport](../../tests/native/macos_drag_fixture/hub-transport.mjs)
supplies the session and log output. The probe exercises the production xterm
drag path and checks that it uses the native WKWebView image.

The trace records posted input and trusted renderer events, including composer
hover before release and drop after release. The Actions artifact retains text
acceptance results and cropped display samples with the cursor requested.
The crop stays over the visible, unobscured fixture window. The probe uses
existing Screen Recording access and records unavailable captures without
requesting access. Compare the idle composer, held hover over the noneditable
log, and held hover over the composer. Inspect moving text readability,
translucency, and each operation badge independently of text acceptance.
Missing drag pixels are inconclusive if the capture omits transient layers.
Unavailable crops leave the display observations open. The workflow gates
native text acceptance on the retained core result.

The native driver presents the owned Hub before waiting for renderer readiness.
It waits for the real Tauri drop listener and the mounted fixture PTY, then
checks composer and selection geometry on the surface being exercised. A
readiness timeout identifies the first prerequisite still pending in the log.
The [native driver](../../tests/native/macos_drag_fixture/HubDrag.swift) maps
renderer client coordinates from the window's content layout inside the visible
WKWebView. The driver posts the Runner mouse gesture with clear modifier flags
before sending any history shortcuts. The trace checks the trusted unmodified
primary press and the drop coordinates against the existing selection and
composer targets. [Report 549](../../reports/report_549.md#4-validation-evidence)
retains the successful mixed-path and attachment ownership observations. The
regular WebDriver DOM drag supplies synthetic events and cannot establish
WKWebView default editing or native file delivery.

[Apple Silicon acceptance evidence](../../reports/report_553.md#4-validation-evidence)
verifies trusted drag initiation, insertion at the intended caret, source
selection preservation through the drop, and Undo/Redo in Single Entry. The
[Production Runner probe](../../reports/report_563.md#4-validation-evidence)
verifies the same editing behavior with the native default image on Apple
Silicon. The probe separately attempts held display crops.
The owned-window images may omit the native drag layer, and a refused crop
leaves display evidence unavailable. Readability, translucency and held
cursor badges require compositor observation. External preview, Escape
cancellation while held, and Finder ingress require separate evidence.

The production [file-only Wry patch](../../src-tauri/vendor/wry/src/wkwebview/drag_drop.rs)
is applied to vendored Wry 0.57.4 alongside the upstream licenses. The
[Cargo override](../../src-tauri/.cargo/wry-macos.toml) is selected by macOS
backend staging for the Hub native build, checks, launcher, development entry,
and drag probe. Windows staging resolves registry Wry. The
[Hub matrix](../../.github/workflows/hub.yml) compiles the staged configuration
on Windows x64, Apple Silicon, and Intel macOS.

The [portable BuildWeave CI consumer](../../.project-config/managed/web-app-desktop/ci/build.py)
passes the same override through a Cargo wrapper for macOS packaging. Its
end-to-end package build requires authorized private delivery. The Tauri staging
hook and the CI wrapper are local changes to managed resources. Both differ
from the distributed templates, and Review/Apply checks their deployed content
before allowing replacement.

For text placement, record the real instruction textarea's viewport rectangle,
the trusted drag coordinates in that rectangle's coordinate system, and the
visible insertion indicator before release. Compare the intended position
with the indicator and the resulting text. A pointer over textarea padding
can reach the textarea while missing the intended text line. A result that
agrees with an indicator at the wrong location leaves pointer targeting and
WebKit geometry to be checked before diagnosing an insertion defect.

Verify both log sources and composers, preserved selection, and Undo/Redo.
Record native fixture file transfer and actual Finder-to-Hub acceptance
separately. Only an observed drag ending in cancellation while the mouse is
still held establishes Escape cancellation. The original paths and attachment
destination follow the [shared Hub drop route](runner_terminals.md#structured-foreground-interactions).

The evaluated bounded Windows alternative is existing Playwright 1.56.1 over an
owned WebView2 CDP endpoint with a unique profile and verified loopback listener.
It has lower protocol fidelity and no stronger nonactivation guarantee. It was not
needed or implemented because the embedded provider exercised the required renderer.

## Actual Hub integration

The Windows [instance-storage case](../../tests/native/webdriver/instance-storage.mjs) launches concurrent Hub processes in one isolated application-data scope with a separate owned WebDriver listener per process. It checks legacy migration, the transient Single Entry surface and Runner allocation, native write permission, and persistent restoration while a transient process stays open. Select it with `npm run test:native:probe -- --case instance-storage --runner-root <installed-root>`. Each process uses the probe's nonactivating window and owned Exit path.

[`hub.mjs`](../../tools/native-probe/hub.mjs) composes explicitly selected native cases
through the unchanged suite/environment. Installation rejection lives in
[`installation.mjs`](../../tests/native/webdriver/installation.mjs); configuration draft
selection and authenticated read-only comparison live independently in
[`configuration.mjs`](../../tests/native/webdriver/configuration.mjs) and
[`runner-read-only.mjs`](../../tests/native/webdriver/runner-read-only.mjs).
The read-only case also opens an independent fresh Runner, checks for startup
warnings, and reselects its displayed Run Mode without a plan or apply request.
The `domain-local-add` case uses the normally configured Windows installation
and a dedicated Hub profile. It clicks Add in a Run Mode domain, checks the
new tab's placement, and correlates settlement and the assigned mode with the
new Runner's authenticated observation and completed apply receipt.
These use background presentation; adding feature cases introduces no executor branches.

The Windows [domain-work-continuity case](../../tests/native/webdriver/domain-work-continuity.mjs) reuses the isolated IssueRun producer with its scripted App Server peer and a fresh Hub process. It correlates the selected tab, authenticated PTY generation and live Interpretation across a tab move, a domain reorder and a domain merge before releasing the turn into Discussion. It uses a scripted tab drag and the ordinary domain menus. The renderer cases own detailed pointer feedback and flyout checks. Select it with `npm run test:native:probe -- --case domain-work-continuity --producer-source <local-Workspace-repository>`.

The Windows [custom-domain-deletion case](../../tests/native/webdriver/runner-read-only.mjs) uses an isolated background Hub and the installed Runner. It confirms through the domain menu, observes that the target's exact PTY has exited after the domain disappears and checks that selection moves to the surviving Runner on its original connection. Select it with `npm run test:native:probe -- --case custom-domain-deletion --runner-root <installed-root>`.

[`HubActions`](../../tests/native/webdriver/hub-actions.mjs) composes the probe
interfaces for tab management, mounted Runner and native Work observations,
xterm output and scrolling, application preferences through the header menus, and log history.
The [menu-presentation case](../../tests/native/webdriver/menu-presentation.mjs) observes the Runner menu
and captures the File Preview Guide in a nonactivating Windows WebView.
The helpers use ordinary Hub handlers and existing native contracts. Tab identity,
process-local PTY identity, configuration requests, and actual execution
observations retain their respective owners. The isolated `afterRestart`
callback reopens the same case profile after the first native owner settles.
See the [case selection and API examples](../../tools/native-probe/README.md#choose-the-evidence-method)
for background, displayed and physical-input evidence boundaries.

The Runner cases reuse the normal installed Runner runtime, explicitly selected with
`--runner-root` for the fresh Hub profile when needed. The actual installation UI/native
resolver verifies its managed runtime. The existing session owner creates a new Runner;
no running user session is adopted and no user profile or credentials are copied.
Native instrumentation observes Hub-owned PTY event IDs through the existing callback
map, forwards callbacks unchanged and retains no terminal bytes. Tauri's immutable
invoke remains untouched; synthetic fixtures retain their writable wrapper.
Cases observe unmodified Hub IPC responses and ordinary authenticated
`session_config.inspect`, including installation binding and application response validators. Native
inspection receipts correlate request ID, session and generation; transport submission
alone cannot pass. Verified available account/model/run-mode choices change only Hub
draft preferences. Unbound UI choices stay unbound; current configuration and effective
selection have distinct comparisons. The Runner configuration revision must stay unchanged.
The configuration and read-only cases use read-only native inspection.
Separate work cases submit only when explicitly selected. Missing prerequisites/capabilities block;
uncertain native effects remain unverified without replay or presentation escalation.

[`wg3.test.mjs`](../../tests/native/wg3.test.mjs) covers correlation and failure boundaries;
[`wg3.spec.mjs`](../../tests/e2e/wg3.spec.mjs) executes feature assertions using synthetic browser
transport. Neither is real Runner acceptance. macOS native/focus/integration acceptance
remains unverified; its existing Runner containment rejection is preserved.

## Evidence and operation

Use [`tools/native-probe/README.md`](../../tools/native-probe/README.md) for commands
and artifact retention. Focused environment/failed-launch checks live in
[`tests/native/native-probe.test.mjs`](../../tests/native/native-probe.test.mjs).
Per-run renderer, visibility, foreground, listener and teardown observations belong
to the invocation evidence and task report, not this specification.

Provider source references: [published setup](https://unpkg.com/@wdio/tauri-service@1.5.1/docs/plugin-setup.md),
[plugin manifest](https://docs.rs/crate/tauri-plugin-wdio-webdriver/1.5.1/source/Cargo.toml.orig),
[loopback server](https://docs.rs/crate/tauri-plugin-wdio-webdriver/1.5.1/source/src/server/mod.rs),
[service configuration](https://unpkg.com/@wdio/tauri-service@1.5.1/docs/configuration.md),
[SetWindowPos](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setwindowpos).
