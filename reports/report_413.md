# Session Report

## 1. Task Info
- Task Number: 413
- Task Title: Preserve Runner authority over Hub input and operations
- Task Title (KR): Hub 입력과 작업에 대한 Runner 권한 보존
- Summary: Allow composition and submission during startup, and audit Hub prerequisites against the Runner contracts that own delivery and admission.
- Summary (KR): 시작 중에도 입력과 제출을 허용하고 Hub의 사전 조건을 Runner의 전달 및 승인 계약과 대조하여 점검한다.

## 2. Work Plan
- Trace frontend and native gates to the owning Runner or Hub contract and classify each material restriction.
- Separate composer input from delivery readiness and preserve tab identity, queue order, attachments, and authoritative operation results through the existing delivery paths.
- Remove confirmed redundant gates, update affected implementation specifications, and exercise focused regressions and installed Runner acceptance where supported.

## 3. Work Summary
The Runner tab editor, file picker, drop target, and image paste accept local input during startup. The tab's existing FIFO waits for the original authenticated connection and any required mode assignment. Startup failure retains unsent entries for explicit recovery. Closing the tab cancels entries that have yet to dispatch.

| Hub location and trigger | Actual authority | Classification and disposition |
| --- | --- | --- |
| `RunnerSessions.canCompose`, `RunnerComposer`, `Hub` and `hubFileDrop` required a running or verified session | Hub owns the local draft and the selected workspace | Redundant input restriction removed. Disposal, closing, crash recovery and modal ownership remain enforced. |
| `RunnerReferenceSelection.available/select` blocked local staging during assignment; the native picker helper lacked a Runner composer entry | Hub selection owns local paths and copied PNG bytes; Runner owns registration | Local staging restriction removed and picker exposed. Selection edits, in-progress pick/preview operations and submitted bundles retain their own ownership boundaries. |
| `RunnerSessions.deliveryReady` rejected an opening PTY or expired a queued draft at the result timeout | `RunnerProcess`, authenticated `RunnerControl`, original session generation and FIFO | Converted to delivery prerequisites with owner-driven wakeup. Close, exit and disconnect settle the wait. Receipts retain their native time limits. |
| `RunnerSessions.submit` chose typed `/run` from the observation at submission; queued input could block initial mode configuration | Runner observation and plan/apply, followed by `run.invoke` or `command` | Moved routing to delivery and let the original mode assignment finish first. Failed initial assignment cannot redirect a queued mode-dependent submission. |
| `RunnerSessions.prepareInstruction`, `RunnerReferenceSelection.preflight`, `RunnerBrief` and `RunnerTypedRun` check destination, capabilities, attachment inventory and uncertain mutations | Runner's Work, reference, Brief and Run owners use separate operations and session-scoped pending references | Retained delivery prerequisites. Runner v1 has no atomic work-and-reference bundle or Direct/Task follow-up attachment input. The Hub preserves stable inventory, exact referenced IDs, exclusive lease and replay protection. |
| `RunnerControl.commandSession` rejected composer commands when the foreground observation was active; `RunnerWork.submit` repeated shape checks | Runner Local Control queues slash commands and returns canonical command and Work results; native transport owns envelope framing | Removed the foreground veto for composer commands and the duplicate frontend Work shape checks. Command framing, attachment and recovery coordination remain. |
| `RunnerInput`, `RunnerProcess`, `instructionKey` filter terminal controls, handle IME and key repeats, and fence native teardown | Hub distinguishes WebView editing and xterm parser replies. Runner consumes the terminal's negotiated input protocol | Kept encoding, input origin and write ownership. Hub's Win32 relay encodes text records. Arbitrary native terminal keys need a verified key-event contract and remain outside the supported relay. |
| `RunnerQuickSettings` and `RunnerNewTabConfig` projected the live mode availability flag; `RunnerQuickConfig` required an enabled `/clear` catalog row | Runner session configuration plan/apply and command dispatch | Removed redundant mode and Target-release eligibility checks. Kept registered catalog choices, option availability for other fields, destination Root selection, consent, receipt correlation and unclear-result fencing. |
| `RunnerQuickConfig.respond`, `WorkloadActionPresentation` and native `interaction.rs` restrict responses to a prompt and advertised choices | Runner structured interaction validates live response eligibility | Native forwards the exact observed choice even if earlier eligibility was disabled. Retained observed prompt/action/choice identity and Runner-projected presentation. Agent dialogue and the Subagent role picker lack a Hub-supported structured response contract. |
| `RunnerPool`, `RunnerSessions.safeIdle/reserve`, `singleEntry` and `runnerSubmission` check process, release, ownership, draft, account, reference and configuration state | Hub owns safe reassignment and delivery of the captured settings. Runner owns actual work admission | Retained preparation, same-owner binding and empty-reference checks for reassignment and shared configuration. The negotiated PTY and authenticated evidence remain necessary for safe reuse, restart and recovery. |
| `RunnerWorkloadAction` required an enabled slash-command projection and structured interaction for every typed action | Runner's advertised `recovery.adopt`, `workload.reissue` and `workload.settle` operation owners | Removed the slash-command veto. Structured interaction is required at a returned confirmation, with exact candidate, session, generation and result correlation retained. |
| `WorkloadManagementWindow`, `useWorkloadOperations`, `workloadManagement` and native management restrict scope, selectors, action candidates, reservations and export/cleanup/tag operations | Runner supplies inventory actions, exact candidate delivery, reservations and operation receipts. Hub owns effect confirmation, folder opening and management-window correlation | Retained Runner-projected action and capability limits and Hub operation coordination. Candidates without a delivery payload require a Runner-owned contract change. |
| `ProjectRegistrationView`, `ProjectSettingsView`, `useProjectRegistration`, `useProjectManagement` and native project pipes constrain entries, current draft, Review, window, connection and result identity | Runner owns screens, forms, Review, operation receipts and configuration effects | Retained Runner-authored entries and Hub session, transport and review identifiers. Status observation and shutdown waits settle local evidence without promoting an uncertain effect. |
| `Sidebar`, installation and native PTY/Local Control owners restrict setup, tab actions, process termination, control framing and subscriptions; image and account usage actions require their own capability and identity | Hub owns tab/workspace, process, authentication and rendering; Runner owns semantic observations and feature support | Retained destination identity, owned-process lifecycle, installation verification, native request deadlines and operation-specific capability or receipt checks. |

Project policy selection checked `AgentRunnerHub/PROJECT_POLICY_INDEX.md` and applied `runner_information_retrieval_policy.md`. Runner contracts were inspected read-only. Updated the terminal, configuration and workload management specifications.

## 4. Validation Evidence
- Chromium through the production Hub UI and a simulated native bridge verified immediate edit and text paste, native-picker selection, drop, image paste, early command and Work capture, FIFO delivery to the original fixture PTY, three associated references, subsequent draft editing, launch-failure recovery, and cancellation on tab closure. The Work fixture supplied its scripted start. Native Provider execution is a separate observation.
- Chromium also verified early typed Run, delayed explicit Issue Run assignment, Single Entry queue editing, Target release through both confirm and cancel, file-drop ownership, sidebar mode behavior and both settled and rejected typed workload receipts. The initial combined browser invocation reported nine passes and reached the suite deadline. All remaining selected cases passed in the focused follow-up.
- The current Windows Hub built successfully. The native `terminal-commands` case ran against the normally installed Runner in an isolated Hub profile. The observed tab was starting and Local Control was connecting immediately before composer entry. The original tab produced one completed and accepted `/help` receipt. Runner also returned `UNKNOWN_SLASH_BLOCKED_BY_STATE`, `COMMAND_NOT_ALLOWED_IN_STATE`, and `RUNNER_COMMAND_USAGE_INVALID` for separate later commands. The probe verified owned resource release. Evidence is under `temp/native-probe/01fd3d5c-98d5-4682-beb0-04214a0567ba/terminal-commands/`.
- Five focused native Rust interaction tests passed, including exact choice identity, pending-response delivery, outcome uncertainty, and receipt retention.
- Focused Chromium checks passed for compact editor sizing, typed Run editing while awaiting its receipt, and ordered composer commands during foreground attention. The command case now checks the existing Undo path for recovering text after a definitive unsent result.
- The installed Runner opened in Task Run with an unset Target. A real Provider execution of an instruction entered during startup, and physical OS drag/drop or native picker interaction during startup, remain unverified. The browser fixture covers those input routes and Work handoff. No replacement Runner installation was used.
- The catalog check reported the pre-existing unused `restart.failures` key. The new file-picker translations matched the source and the catalog check reported no new key or parameter errors.

## 5. User Verification Message
- Open a new Runner tab and type, paste, or select files while it connects. Enter queues the current draft. The editor is available for your next draft while the original tab waits for delivery. After a launch failure, Recover makes the retained unsent entry available through Restore failed draft.

<!-- TASK_RUNTIME_VISIBLE_SECTION_BEGIN {"schema_id":"lifecycle_runtime_visible_section/v1","section_id":"merge_attempts"} -->
## Merge Resolution Evidence

<!-- TASK_RUNTIME_VISIBLE_ENTRY_BEGIN {"content_digest":"sha256:494fea3c86536c9a0ac16c291465157023115225dee1ce861bae663a7fc669b6","entry_id":"merge-attempt-1","schema_id":"merge_attempt_entry/v1","section_id":"merge_attempts"} -->
### Merge Attempt 1
- Conflict scope: `src/hub/RunnerSessions.ts`
- Resolver outcome: RESOLVED
- Resulting revision: `872864604efedfdc2ee5105e7322c6a73d2b2ee9`
<!-- TASK_RUNTIME_VISIBLE_ENTRY_END {"content_digest":"sha256:494fea3c86536c9a0ac16c291465157023115225dee1ce861bae663a7fc669b6","entry_id":"merge-attempt-1","schema_id":"merge_attempt_entry/v1","section_id":"merge_attempts"} -->
<!-- TASK_RUNTIME_VISIBLE_SECTION_END {"schema_id":"lifecycle_runtime_visible_section/v1","section_id":"merge_attempts"} -->

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"413","task_workload_id":"2502aa695c7547bc8e9702fc1e3f29c8"}
<!-- TASK_END_RUNTIME_METADATA_END -->
