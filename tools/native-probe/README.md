# Native Hub probe

## 문서 목적

실제 Hub 렌더러를 독립 Windows 테스트 프로세스로 검증하는 실행 방법을 설명한다.

## Run

From this checkout on Windows x64:

```text
npm ci
npm run test:native:probe
node --test tests/native/native-probe.test.mjs
node --test tests/native/lifecycle.test.mjs tests/native/platforms.test.mjs
```

The entry reuses installed Tauri environment preparation. Rust, MSVC, Windows SDK
and WebView2 must be available; missing privileged host prerequisites are reported
rather than installed by the test. The default WG2 probe and WG3 installation-entry
case need no Runner installation or credentials. Runner-backed cases require the
explicit isolated prerequisites below.
The default Cargo cache is `local/native-probe/target`. A shorter explicit cache is
available with `npm run test:native:probe -- --target-dir <absolute-directory>`.
Builds use the checkout lease; Ctrl+C requests cancellation and owned cleanup.
Do not distribute the debug test executable or use it with production data.

The entry prints an invocation directory under `temp/native-probe/`. It contains
case-specific directories containing `evidence.json` and, after successful displayed
renderer capture, `renderer.png`. These are
local reproduction artifacts retained for up to seven days for review; remove only
the selected settled invocation directory when no longer needed. The caller owns
that retention cleanup; no global sweeper is installed. Temporary native staging
and profiles are removed automatically after process settlement. Cargo caches are
reusable local build outputs. Unsettled cleanup is a failure and leaves resources
for the existing owner rather than attempting global process cleanup.

Windows probes [request Hub Exit through the main WebView](../../docs/implementation_specs/native_automation.md#windows-process-window-and-observation)
for nonactivating restart and teardown. The process owner verifies exit and
listener release.

## Scope

[Native Tauri automation](../../docs/implementation_specs/native_automation.md)
owns the provider choice, test boundary, Windows observation/focus limitations,
macOS adapter and integration boundary. The npm entry defaults to the renderer
and language presentation smoke cases. Use explicit case selection for background
work. The same entry selects the macOS adapter on that host. It requires Xcode
Command Line Tools including swiftc and lsof.
Native macOS compilation, launch, focus behavior and cleanup are unverified here.

## Choose the evidence method

Apply the background-first Test Selection policy when choosing a Hub case.
Start with the least disruptive method that can establish the required property.
Treat a failed hidden check as a failure of that check and diagnose it in place.

| Property | Least disruptive supported path | Evidence boundary |
| --- | --- | --- |
| React state, simulated transport, response/error handling | Headless Playwright | Synthetic Runner packets; no native authentication or OS input |
| Actual Runner tabs, preferences, restart and restoration, terminal buffer, logs, configuration and submission | Background native cases | Real Tauri assets and IPC with isolated app data and the installed Runner |
| Displayed renderer/theme/language, terminal layout, image/GIF frames and log styling | Explicit nonactivating presentation cases | Owned rear window and renderer capture |
| Native correlation, handle isolation, cleanup/error contracts | Focused Rust/Node fixtures | Synthetic protocol children are not installed Runner acceptance |
| Focus-dependent terminal input, clipboard or OS dialogs | Existing authorized Computer Use | Requires its own target identity, readiness, input and settlement evidence |

Start with `npm ci` in this checkout. Browser preparation, if actually missing,
uses `npm run test:e2e:prepare`; it never requires manual DevTools interaction.

```text
npm run test:e2e -- wg3.spec.mjs installation-setup.spec.mjs --grep "WG3 simulated|installation setup:"
npm run test:e2e -- session-config.spec.mjs hub-selection-initialization.spec.mjs
node --test tests/native/wg3.test.mjs tests/native/lifecycle.test.mjs tests/native/platforms.test.mjs tests/native/native-probe.test.mjs tests/native/hub-native.test.mjs
```

## Actual Hub cases and explicit selection

Run `project-godot` twice in separate profiles. The default loads BuildWeave actions before editing the deployment. Set `HUB_GODOT_ACTIONS=after` for the second invocation to load them after correcting the path. Both runs load actions before Review and check the reopened draft.

The `project-godot` case needs a Runner that advertises Godot export template actions, Data Sheet deployments, BuildWeave and Editor Integration. Allow space for the official export template archive and its extracted files. The fixture redirects Runner’s Windows roaming data to its disposable profile. The case checks cancellation, a destination conflict and recovery, then compares Product settings and Review with fresh Runner responses. It discards the draft without exporting or publishing a Product.

On Windows, select `npm run test:native:probe -- --case project-godot --runner-root "<installed Runner root>"` to exercise both Project menus and the engine picker in Settings, New, Add Product and Link. The case needs a Runner with Godot management and Product selection. It compares the staged source trees with the installed revision, reads official releases and downloads Godot 4.5.1 Standard multiple times. Allow time and space for the downloads and extraction. The disposable profile owns all installs, moves, deletions, external copies and drafts. Git transport stays local. See [Godot engines](../../docs/godot_engines.md) for manual operation.

Use `--case design-selection --runner-root "<installed Runner root>" --task-target "<registered Project>"` to verify Design Run mode, project selection, `/subject --list` registration indicators, cancellation, list reuse, binding and implicit main reselection when available. When multiple services are available the case also checks refusal to change a bound domain. The case needs configured DKL services. It stops before Advisor execution or publication.

Select `design-advisor` separately for live Provider usage. It sends one consultation and requests a brief on the selected Project without registering a concept.

Select `subagent-run` with an installed Runner to inspect role selection, the Run Mode button and composer guidance in the native window. It selects Design Advisor, reselects it, restarts explicitly and switches to Research without submitting input.

Select `subagent-input` separately for live Provider work. It requires an unbound Target and submits one Design Advisor question, one Balance Analyst consultation and one Researcher investigation. These create real Subagent workloads and consume Provider usage.

The separate `subagent-handoff` case opens and cancels formal input and Versioning report selection. It uses the registered AgentRunnerHub Project by default. Supply `--task-target` to select another authorized registered Project. No report is submitted.

Two additional cases use real Provider work through Single Entry. Select them explicitly with `node tools/native-probe/hub.mjs --runner-root "<absolute Runner Workspace root>" --case <id>`.

- `single-entry-role` submits one Design Advisor question using the standby catalog.
- `single-entry-report` needs a registered Project with multiple pages of numbered reports. It uses AgentRunnerHub by default or the authorized `--task-target`. After exercising navigation and cancellation it submits a page-two report to Versioning. The probe checks the retained original path, digest, invocation and accepted attempt. If a check fails after submission, inspect the retained evidence before considering another live run.

To check Latest and the Provider menu against a configured installation, run

```text
node tools/native-probe/hub.mjs --case latest-settings --case provider-navigation --runner-root "<absolute Runner Workspace root>"
```

Use an authenticated Provider with Latest available, an alternate effort and
session switching enabled. `latest-settings` selects Latest, changes the effort
in its own tab, then restores the saved request through native plan and apply.
Compare `observations.intent` and `observations.next` in the case evidence with
the concrete Model and Reasoning buttons. A clock indicates a reservation.
A Runner without `latest_preference_restore` cannot perform this check.
For a controlled catalog change, run `npm run test:e2e -- --grep Latest`
and compare the saved max request with the supported and low-only catalogs.
`provider-navigation` opens `/provider`, expands Provider Selection, visits
Default Provider Settings and backs out. Check Reasoning Grades and Subagents
under Reasoning Settings and the highlighted row on return. The case cancels
the first menu, switches the session to None and restores its original Provider.
It does not edit startup defaults or send a work instruction.

Run the write check separately on Windows with a local Runner source checkout
that includes the Runner test fixtures. The probe stages its committed HEAD
under the disposable Hub profile and supplies a controlled Codex catalog.

```text
node tools/native-probe/hub.mjs --case provider-reasoning --producer-source "<absolute Runner source root>"
```

The case edits the low grade, reopens Reasoning Settings, cancels a second
edit and checks the saved file and highlighted return row. The settings file
belongs to the disposable installation. No shared settings or live inference
are needed.

`runner-pool` observes startup standby readiness in a fresh Hub profile and
checks that sidebar Add retains the original PTY and control generation. It
sends a read-only `/help` command from the promoted tab and observes a distinct
standby and its readiness event. The probe closes the verified idle tab, observes
settlement of its exact native PTY, and checks that Single Entry assigns the
independently prepared standby to a new tab.

`background-workspace` exercises Runner tab identity, rename, reorder, navigation,
global restart, removal confirmation and settlement, and application and tab
preference restoration. `terminal-commands` compares original xterm scrollback
with diagnostic canonical records for `/help` and checks retention after a read-only
invalid `/files` argument rejection. `hub-log` checks native history, live append,
pagination and restoration. These cases use the installed Runner without Provider
work. `language-preference` runs hidden without a Runner installation.

Select `semantic-presentation` for displayed terminal and composer layout,
`hub-log-presentation` for displayed log styling, or `language-presentation`
for a displayed localized setup view.

The explicitly selected background cases `semantic-work` and `single-entry-work` submit
one harmless Pure Direct instruction each through the Runner and Single Entry
composers. They require canonical work start, successful completion, execution
release and clearing of the originating draft. Both use the installed Runner's
startup account and model. The Single Entry case selects them explicitly, chooses
a different advertised reasoning effort, and correlates the assigned Runner's
completed configuration receipt with work admission. The separately selected `semantic-work-presentation`
and `single-entry-work-presentation` repeat the corresponding work to check xterm
output, instruction retention and composer layout.

Select `single-entry-fresh-continuation` with the same installed Runner to submit
one Pure Direct instruction in a new tab. It checks the mounted status stack
during execution and after release. Missing the active interval leaves that
observation unverified. Do not replay a submitted instruction to obtain it.

`single-entry-catalog` exercises all seven controls in the isolated native Hub.
It selects Reasoning and Target from the authenticated inventory, checks the
original Runner settings, then reopens the menu after that Runner exits.

On Windows, select `single-entry-settings-fresh` and
`single-entry-settings-promotion` with the same `--runner-root` argument.
Both use the authenticated startup Provider and Account. The probes select a
different Reasoning value for the startup Model when available. If only an
alternate Model is available, they select it explicitly in the Model menu.
Provider and Account remain unset in Single Entry.
Fresh allocation prefers Task Run and consumes the prepared standby with Add
before submitting during replenishment.
Promotion uses the exact authenticated standby and leaves Run Mode unset.

The Windows cases `entry-pure-promotion` and `entry-pure-fresh` require a
Task Run startup, a configured Codex account with Latest, medium effort and
Fast, and an existing saved Direct Root. Each sends one real read-only
Provider instruction and checks the assigned Runner, settings, work start
and completion. Use the same explicit `--runner-root` option.

Task Run uses the existing disposable Project fixture, a report-only
instruction and a local Git peer. The probe selects the registered Target in
Single Entry and verifies its applied ID before work dispatch. The separate
`single-entry-settings-target-mismatch` case submits unchanged metadata for a different
disposable Project and checks Runner's rejection before work starts. Registrations
and files are retired after owned process teardown. When the installation can deliver Telegram settlement
notifications, the probes verify allocation and completed settings application,
then stop at the dispatch boundary before admitting work. Work start, completion
and execution release remain unverified in that case. Direct-family work uses a
usable saved Direct Root only when that mode is exercised.

With contained notifications, the fresh probe checks that settings application
precedes Runner work admission on the newly allocated connection. The promotion
probe also checks successful work completion and execution release. Both probes
verify the settings and absence of work on unassigned connections.

`video-reference-input` uses the installed Runner and its startup account.
Pass `--attachment-video <absolute fixture MP4 path>`. The probe stages a video
and a TypeScript file, then checks full-media and ordinary reference receipts and
the original Pure Direct instruction's completion.

`attachment-tiles-presentation` on Windows stages mixed attachments in both
composers and observes the real WebView's thumbnails, icons, dimensions, filenames
and theme colors. Physical Windows drag-and-drop has separate coverage.

Presentation cases click the ordinary Add Runner action before waiting for a connection. A hidden Spare is optional. Read-only renderer inspection binds the active sidebar tab and mounted xterm to their existing RunnerSession control identity; native observations and command receipts must match that exact PTY and generation. Unavailable renderer identity is unverified, never permission to assume the first observed session is the destination.

Work cases submit their declared instruction directly after native/configuration readiness; they do not require an unrelated `/help` command to produce PTY text. The separate command case retains that observation and its own failure boundary.

```text
npm run test:native:probe -- --help
npm run test:native:probe -- --case installation-entry --case dom-interactions --case language-preference
npm run test:native:probe -- --case background-workspace --case terminal-commands --case hub-log --runner-root "<absolute Runner Workspace root>"
npm run test:native:probe -- --case runner-pool --runner-root "<absolute Runner Workspace root>"
npm run test:native:probe -- --case configuration-selection --case runner-read-only --runner-root "<absolute Runner Workspace root>"
npm run test:native:probe -- --case semantic-work --case single-entry-work --runner-root "<absolute Runner Workspace root>"
```

Repeat `--case` to compose only the required cases in one build; each still gets a
fresh owned process/profile. The direct `node tools/native-probe/hub.mjs` form
shares the same selector and defaults to the installation, configuration, and
read-only cases.
`--target-dir <absolute Cargo cache>` works with either native entry.
Installation-entry checks mandatory setup, native rejection of a relative path,
unchanged saved installation and retry availability. Configuration-selection uses
the ordinary authenticated account's catalog to edit and persist a Hub draft and
verifies that the native configuration revision stays unchanged.
`configuration-presentation` checks the displayed composer and Activity footer.
It toggles Fast twice in the displayed WebView using the current authenticated
account and model, requires both tiers, and restores the original tier. Evidence
records the progress-to-success sequence and the matching authenticated Runner
observation and apply receipt for each change.
Runner-read-only compares Hub selections and native inspection in the same
observed session/generation and verifies unchanged native revision. It then closes the exact observed
PTY and verifies removal from the native session registry.

## Isolated IssueRun sidebar case

The Windows `issue-sidebar-lifecycle` case stages a disposable producer from the
accepted Workspace Git object. Supply an absolute local repository containing
that object. The setup uses Git, Windows tar and Python with the installed Runner
Python dependencies available for local copying. It creates an independent
interpreter environment, fixture account, Workspace and local publication remote.

```text
node tools/native-probe/hub.mjs --case issue-sidebar-lifecycle --producer-source "<absolute local producer Git repository>"
```

The case checks initial authenticated idle, Work admission, early live
Interpretation, committed Discussion, and one canonical fixture reply. Its
evidence includes the exact native build, marker shape, color and computed
accessible name, IssueRun/Thread/Turn correlation, and owned settlement. Results
apply to the scripted App Server peer and background WebView2 composition.

`issue-completion-toast` uses that isolation boundary with the supplied
producer checkout's committed HEAD. It submits through the Hub Brief composer,
waits for the committed typed Run terminal receipt and reads the visible
Windows popup. Role and Reporter outputs come from the existing controlled
peers. The fixture uses local publication and records the producer revision.

`issue-completion-sound` uses the same committed receipt with a bundled sound
selected and popups disabled in the disposable Hub profile. It checks completed
playback of the nonzero audio buffer, leaves the WebView output graph intact,
and records its output timestamp. The probe does not measure speaker audibility.

Use `--case task-preparation-toast --producer-source "<absolute local producer Git repository>"`
for the Windows [pre-allocation failure check](../../docs/implementation_specs/native_automation.md#windows-process-window-and-observation).
It requires the Runner preparation result contract and Task recovery fixtures.
The case displays a desktop card and plays the configured test sound.

Run the Windows Task recovery case with a producer containing the Task
recovery contract fixtures and recovered Work support.

```text
node tools/native-probe/hub.mjs --case task-recovery-toast --producer-source "<absolute local producer Git repository>"
```

It stages committed HEAD, uses local Git peers and controlled capacity and
Provider responses, and restarts the background Hub during Auto Resume waiting.
After automatic recovery it selects waiting again, renews capacity and checks
the visible Task Published card, the revision sent to the clipboard boundary,
audio playback and unread clearing. The desktop clipboard is left untouched.

`task-interruption-toast` uses the installed Runner, real TaskRun interruption
and resume commands, and the visible Windows popup. Provide an exact disposable
Project through `--task-target` or let the probe create and retire an isolated
registration with a local Git peer. Both target paths check for external
settlement effects before submitting work. A normal user interruption skips
Telegram, while failure suspension and task settlement can still send through
the installation's configured integration.

## Existing Runner installation prerequisites

Supply `--runner-root` with the existing normally configured Runner Workspace root containing
`src/runner/__main__.py` and `local/runtime/python-env/`.
The standalone `tests/native/preview-views.mjs` and `tests/native/verified-settings.mjs`
cases read this root from `HUB_RUNNER_ACCEPTANCE_ROOT`. On Windows, run
`node --test tests/native/verified-settings.mjs` to check English and Korean
Settings, numeric preferences, Runner help and restart in a background Hub.
This case stages a disposable Runner from the installed repository's HEAD
and reuses its Python dependencies.
The fresh application profile needs its own installation
selection; no user Hub profile is copied. The actual installation form/native
resolver verifies the managed runtime before the Hub session owner launches a new
Runner. Ordinary startup account authentication and `session_config.inspect` are
required; no saved Test account or second installation is needed. Missing authentication/capability
remains blocked. Each selected work case submits through the application's normal
authentication and delivery flow from its own Hub profile and process.
Use the normally installed runtime, never an already-running Hub or Runner session.
If startup authentication or inspection is unavailable, retain the exact blocked
reason and complete independent installation/UI, fixture and headless checks.

For consecutive Task Run admission, select `runner-task-target-release` with
`--task-target` and `--task-next-target` set to distinct Targets. Use `workspace`
for the installed Workspace or the exact key of a registered Project. Choose
Targets where normal report-only Task Run settlement is authorized, including
the Runner's ordinary report publication and any configured Telegram settlement
notifications. The case uses the configured Windows user home for the installed
SCM identity and a fresh Hub profile. Disable Task Run session reuse. The case
checks that Runner reports the Target as cleared after each workload, the same
Hub tab displays it as unset, and Hub makes no automatic configuration writes.

For IssueRun composer acceptance, select `runner-issue-discussion` and
`runner-issue-brief` with this installed Runner. The Discussion case submits
three messages in one Runner tab and checks the settled Interpreter responses,
matching input receipts, consumed attachment bundles and renewed waits. The
Brief case uses a separate owned workload to check Ctrl+Enter staging and Run
initiation.

Read-only instrumentation forwards callbacks unchanged. Native Tauri has immutable
`invoke`; its existing callback map exposes the Hub-created PTY event ID without
retaining terminal bytes. The case observes that exact session with `runner_observe`.
Synthetic fixtures use their writable invoke wrapper. Neither replaces responses.
Only `session_config.inspect` feature requests are issued by the case. Evidence retains
transport admission separately from the matching completed authoritative receipt.
Account identity and credential paths are not copied into case observations.
Configuration-selection edits the isolated Hub draft with the verified catalog.
Read-only comparison respects unbound UI selections
and compares current and effective settings according to their separate contracts.

## Rust and focus-required paths

```text
node tools/hub-native.mjs --help
node tools/hub-native.mjs test --test-filter session_config_tests
node tools/hub-native.mjs test --integration-test control_handles
```

These reuse managed host preparation, staged source and checkout build ownership.
The first selects library tests by Rust substring; the second selects one integration
target. Both accept `--target-dir <absolute Cargo cache>`. They do not enable ignored
installed-Runner tests or submit work. `control_handles` uses synthetic protocol
children: its native handle/cleanup evidence is distinct from real Runner replies.

The ignored exact native-handle roundtrip additionally needs a direct Python
interpreter. After the integration build, run its exact Cargo-reported test executable
with the standard Rust harness (PowerShell example); do not discover/adopt processes:

```powershell
$env:HUB_CONTROL_PYTHON = python -c "import sys; print(sys._base_executable)"
& '<exact control_handles executable printed by Cargo>' exact_handle_allowlist_authenticated_roundtrip_and_eof_uncertainty --exact --ignored --nocapture
Remove-Item Env:HUB_CONTROL_PYTHON
```

Preserve/restore a pre-existing environment value when applicable. This ignored test
authenticates only its synthetic protocol child, not an installed Runner or account.

For focus-required checks, select a Windows case with `presentation: 'focus-required'`
and `settle(browser)`, then pass it alone (or with other focus-required cases) to
`nativeSuite`. The suite selects the existing staged build with a focusable main
window. Direct `createEnvironment` callers must explicitly pass `{ focusRequired: true }`
and use matching cases. Ordinary invocations retain unfocusable windows.
For a Windows focus-required comparison that needs visibility during creation
itself, direct callers also set `visibleAtCreation: true`. The probe checks the
same visible, nonactivated HWND at startup and immediately before input.
`ready(browser)` must finish application readiness before input and, for the
default hidden startup, before nonactivating display.
Work acceptance must also verify the intended bound Target and advertised reference/
Work capabilities before native Enter. A fresh profile's installation selection and
account readiness alone do not establish a bound Target.
`run(browser, {pid, hwnd})` receives the exact owned input target. Use the existing
Runner Computer Use tools after their
authorization and exact owned process/window readiness checks. There is no native
CLI flag that grants foreground input. Record observed effects and settle input
through that owner; do not use WebDriver focus/click fallbacks or manual DevTools.
The case must verify input release and settled Discussion authority (if submitted)
in `settle` before returning to normal driver/Runner/process/profile teardown.
Unsettled authority preserves those resources and fails the case.
Keep such checks unverified if the required ownership/capability is unavailable.
The tool sequence is `runner_computer_use.discover`, `acquire`, necessary `act`,
then `release` and `status` to confirm settlement, using each live tool's schema
and returned authorization/geometry. A pending desktop request uses that owner's
`desktop_wait`; no shell command substitutes for its authorization.

For foreground Runner composer acceptance, compose `terminalNativeText(runnerRoot, computerUse)`
from `tests/native/webdriver/terminal-presentation.mjs` through the focus-required
lifecycle. The case opens the installed Runner's `/model` menu by authenticated
command and binds its observations to the mounted Runner tab, PTY and generation.
Its `pressTwo({ pid, hwnd, composer, focus })` callback uses Computer Use to
acquire the exact Hub window and click inside the Runner composer. Convert the supplied
CSS point using the reported device scale and acquired geometry. Confirm composer
focus by calling the read-only `focus()` probe, then type `2` and press Enter.
Keep the probe invocation alive across any required desktop handoff.
The case waits for option 2 to open its reasoning submenu while the model
command remains pending.

Return the native action result from `pressTwo` and return Computer Use `status`
from `settle()` after releasing the acquired lease. The case checks native input,
presentation, desktop lease and worker settlement before teardown. Leave acceptance
unverified if any required input authorization or observation is unavailable.

## Result interpretation

Read each case's `evidence.json`, not just command exit status. The suite fails any
non-pass case: `blocked` prerequisites, `unverified` observations/unknown transport
effects and assertion `failed` outcomes remain distinct in evidence. Unsupported
capability is a blocked reason, not a pass. Cleanup errors override success. A missing
completed receipt is unverified, never permission to resubmit. Driver deletion,
Hub close and Runner shutdown remain with their existing owners; no shared-process
cleanup is permitted. Windows native evidence applies only to the executed paths.
macOS source/fixture checks cannot prove native execution, focus or integration;
the existing Runner launch owner rejects macOS detached-child containment.

## Add or select a case

Import `Dom` from `tools/native-probe/dom.mjs` for CSS-selector-based `click`,
`doubleClick`, `rightClick`, `hover`, `changeValue`, `key`, `dispatch`,
`scroll`, `drag`, `paste` and `state`. Read state for value, checked, disabled, focus,
geometry, scroll offsets and select options. `changeValue` uses the native DOM
setter and dispatches input or change for controlled React fields. `click`
invokes DOM activation, including checkbox toggling and submit buttons.
`doubleClick`, `rightClick` and `hover` deliver handler events. `key` focuses
the DOM element and dispatches keydown and keyup with supplied modifiers.
`drag` sends HTML drag events with one in-memory DataTransfer and drops only
when the destination accepts dragover. These interactions provide synthetic
handler evidence. Trusted input, CSS hover, keyboard default editing, native
menus, file transfer and dialogs need their own supported validation path.

`Dom.paste(selector, text)` dispatches an in-memory paste event. For an editable
textarea, an uncancelled event simulates replacing the current selection or
inserting at the caret. It normalizes line endings, respects the textarea length
limit, and notifies the regular input handler. Image content takes
`{ bytes, name, type }` and goes through the application's paste handler.
The return value reports `{ cancelled, inserted }` for the event and text edit.
Wait for the attachment inventory to confirm image capture. Neither form accesses
the OS clipboard or establishes trusted clipboard delivery.

Import `HubActions` from `tests/native/webdriver/hub-actions.mjs` for the Hub
installation form, Single Entry selection, Runner creation and tab selection.
`addRunner()` returns the new active tab ID. Use `field(name)` to read the
rendered choices and requested value, and `edit(name, value)` to use the
ordinary controls. Fields are `account`, `mode`, `target`, `model`,
`reasoning`, `fast`, and `directRoot`. Use catalog values as returned, including
the Provider in account and model identities. `selectProviderAccount(provider,
account)` selects a qualified account in the current effective Provider catalog.
The panel shows effective and configured startup Provider labels. `fast` takes
a boolean when the model offers both Fast and default service tiers. Mode governs
whether Target or Direct Root is rendered. Check applied settings with the
existing Runner observations after the relevant product operation.

Use `draft(surface, text)` and `submit(surface)` with `single-entry` or
`runner`. Enter follows the ordinary instruction and supported slash-command
paths, including typed `/run` where available. Pass `{ brief: true }` for the
IssueRun Control+Enter Brief action. Observe the authoritative result before
making assertions about submission, and leave uncertain effects unreplayed.

### Compose an attachment scenario

`hub.attachments` uses the mounted Single Entry or selected Runner composer.
Select the owning surface first. `dropPaths(surface, paths)` accepts explicit
absolute file and folder paths through the existing scripted native drop event.
It opens no picker and needs no physical drag. The app validates and classifies
paths during its ordinary attachment flow. `pasteText` and `pasteImage` dispatch
in-memory clipboard content to the chosen composer.

```js
await hub.selectSingleEntry();
const surface = 'single-entry';
const { attachments } = hub;
await attachments.dropPaths(surface, [absoluteTextFile, absoluteFolder]);
await attachments.pasteImage(surface, { bytes: pngBytes, name: 'sample.png', type: 'image/png' });
await hub.wait(async () => (await attachments.inventory(surface))?.items.length === 3, 'Cards missing');
await attachments.openPreview(surface, 0);
await hub.wait(async () => (await attachments.viewer.state())?.text != null, 'Text preview missing');
await attachments.viewer.close();
await hub.wait(async () => !await attachments.viewer.state(), 'Preview still open');
await attachments.remove(surface, 1);
await hub.wait(async () => (await attachments.inventory(surface))?.items.length === 2, 'Folder card still present');
await hub.draft(surface, '');
await attachments.pasteText(surface, 'Summarize the attached sample.');
await hub.submit(surface);
```

For a Runner tab, call `selectRunner(tabId)` or `addRunner()` and use
`surface = 'runner'`. Inventory reports visible card order, paths, state messages,
removability, thumbnail dimensions, and composer alerts. Read it again after edits
before using a card index. Registration happens during ordinary submission.
Correlate the resulting `references.register`, verified inventory, and original
`work.submit` observations with the owning PTY and generation.

### Inspect and open a generated image

```js
const { images } = hub;
// Use an eligible live image on the caller-verified session.
const { images: inventory } = await images.list(sessionId);
await images.openGallery(inventory.at(-1).imageId);
await images.openPreview();
await hub.wait(async () => (await images.viewer.state())?.image?.naturalWidth > 0, 'Viewer image missing');
await images.viewer.zoom(-300);
await hub.wait(async () => (await images.viewer.state())?.image?.scale > 1, 'Zoom missing');
await images.viewer.close();
```

The same viewer operations apply to local image attachments. Synthetic wheel
and dialog close establish handler behavior. Native Escape, pointer capture
and pan, physical clipboard and drag delivery, and displayed animation retain
their existing input or presentation checks.
For provenance evidence, `images.list(sessionId)` and
`images.read(sessionId, imageId)` read the existing native inventory and bytes for
an exact, caller-verified connection. Classify results from an injected image
fixture as consumer evidence. Actual generation provenance requires a genuine
item from an authenticated Runner session.

```powershell
node tools/native-probe/hub.mjs --case attachment-work --runner-root "<absolute existing Runner root>"
$env:HUB_RUNNER_ACCEPTANCE_ROOT = "<absolute existing Runner root>"
$env:HUB_PREVIEW_BACKGROUND_ONLY = '1'
node --test tests/native/preview-views.mjs
```

`attachment-work` uses the installed Runner's startup account and submits one
harmless Pure Direct instruction with a clipboard image. The background-only
preview selection checks native local file/folder paths and a synthetic
generated image with the window hidden. The existing displayed preview and GIF
frame checks require an explicit presentation invocation.

For installed Runner scenarios, use `readyInstalledHub(browser, runnerRoot)`
from `tests/native/webdriver/runner-flow.mjs` as your readiness callback.
It verifies the installation and starts observing Hub-owned connections.
Use that module's `visibleConnection` for the active Runner tab and `inspection`
for its authenticated native configuration.

### Compose Runner, terminal, and settings checks

```js
const { tabs, observations, terminal, logs, settings } = hub;
const tab = await tabs.add('runner');
const connection = await visibleConnection(browser, runnerRoot);
await tabs.rename(tab, 'Acceptance');
await hub.wait(async () => (await observations.active())?.activity === 'idle', 'Runner did not become idle');
await hub.draft('runner', '/help');
await hub.submit('runner');
await hub.wait(async () => await terminal.find('/troubleshoot') >= 0, 'Help output missing');
const { full, visible, identity } = await terminal.buffer();
await terminal.scroll('top');
await tabs.selectSingleEntry();
const { records, issue } = await logs.history();
await settings.open();
await settings.edit('retentionDays', 7);
await settings.close();
```

Use `tabs.inventory()` to find rendered domains and tab IDs. Use `tabs.reorder(id, domain, beforeId)` for a scripted Sidebar pointer gesture and assert the resulting order in the case. Trusted mouse delivery and pointer capture require the focus-required path. Use `tabs.navigate(id, 'ArrowDown')` for sidebar focus navigation. `requestRemoval(id)` follows the removal preference. Inspect `removalPrompt()` before confirming or cancelling, and verify settlement for the exact connection when termination is expected. Idle reuse can preserve the PTY after the tab is removed.

Use `tabs.restartAll()` to request global restart and `tabs.restartStatus()` to
observe pending work and failures. Wait for settlement and rebind each tab before
using its replacement connection. Tab UUIDs are durable across an isolated Hub
restart. PTY IDs and generations belong to one Hub process.

`logs.history()` returns the native ordered records and any storage issue under
the configured retention policy. `logs.rows()` reads formatted rows from Single
Entry. `logs.scroll({ top: 0 })` and `logs.scrollToBottom()` exercise the existing
viewport behavior, including pagination through the ordinary scroll handler.

`observations.active()` reads the mounted session's process status, freshness,
Runner activity, authoritative execution and attention sample, and presented
Work. Read Work's own state, outcome, request ID and terminal flag for completion,
failure, interruption or uncertainty. Use `observations.snapshot(connection)`
for a native sample fenced to the original generation, and `workSubmissions`
and `workObservations` from `runner-observations.mjs` for receipt correlation.
Submit through the existing composer using `draft` and `submit`, including
supported slash commands. Direct terminal text uses the focused Runner's PTY.
The Hub exposes no generic Work interrupt or cancel action.

`terminal.find` matches text in scrollback or, with `{ viewport: true }`, current
xterm rows. `terminal.scroll` accepts top, bottom, or a signed line count.
WebView Ctrl+F, native match highlighting, physical scroll, and physical key
delivery require separate evidence if those properties are needed.

`settings.field` and `settings.edit` take `language`, `confirmRemoval`,
`allocationPolicy`, `domainDisplay`, or `retentionDays`. Use `setTheme` for
appearance and `openShortcuts`, `captureShortcut`, and `saveShortcuts` for
chords. Edit tab-specific requests through the existing configuration panel
helpers after selecting a tab. Read `settings.savedTab(id)` for saved requests
and `visibleConfiguration` for current authenticated settings. To check
restoration, declare `afterRestart(browser, before)` on the case and reread both
the controls and saved state through the new process.

Export a `defineNativeCase` value from an application-owned module, then pass it
to `nativeSuite([myCase], { root, target })` from a node:test entry. The existing
`run.mjs` is the composition example. Use `node --test <your-entry.mjs>` for an
independent selection; there is no persistent test registry or automatic method fallback.
Use unique path-safe case IDs. `ready(browser)` owns bounded application readiness;
`run(browser)` owns assertions through existing runtime/DOM entry points.
For `presentation: 'nonactivating'`, provide `observe(browser)` for displayed checks.
For `presentation: 'background'`, the window stays hidden and no capture/display is requested.
The environment resets profiles between cases; do not depend on another case's state.

For example, save this as `tests/native/custom-installation.mjs` and run
`node --test tests/native/custom-installation.mjs` from the checkout root.

```js
import assert from 'node:assert/strict';
import path from 'node:path';
import { defineNativeCase } from '../../tools/native-probe/case.mjs';
import { nativeSuite } from '../../tools/native-probe/suite.mjs';
import { HubActions } from './webdriver/hub-actions.mjs';
import { readyHub } from './webdriver/probe.mjs';

const root = process.cwd();
const myCase = defineNativeCase({
  id: 'custom-installation',
  presentation: 'background',
  ready: readyHub,
  async run(browser) {
    const hub = new HubActions(browser);
    await hub.installationPath('invalid-relative-installation');
    const result = await hub.verifyInstallation();
    assert.match(result.rejection, /absolute path/i);
    return { rejected: true };
  }
});
nativeSuite([myCase], { root, target: path.join(root, 'local/native-probe/target') });
```

Window operations belong to the platform adapter. macOS displayed cases start
nonactivating at native Ready; Windows performs actions hidden before rear placement.
The evidence records that distinction. Missing capabilities, blocked prerequisites
and unverified observations are non-pass outcomes. Focus-required testing continues
to use the existing authorized Computer Use path; these callbacks authorize no input.
