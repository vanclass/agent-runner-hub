# Session Report

## 1. Task Info
- Task Number: 687
- Task Title: Runner work pages and retention in the Hub
- Task Title (KR): Hub의 Runner 작업 페이지와 보관 설정
- Summary: Verify lossless work boundaries, integrate authenticated work observations and add per-Runner page controls and retention where the producer contract permits.
- Summary (KR): 작업별 출력 경계를 검증하고 인증된 작업 이벤트와 Runner별 페이지 탐색 및 보관 설정을 연동한다.

## 2. Work Plan
- Trace task 6805 markers from the semantic stream to queued output, physical PTY provenance and xterm. Test whether late bindings and dividers identify exact output without text matching.
- Preserve the original terminal if evidence is insufficient. Document the smallest missing producer change and implement independent adapter and preference changes.
- With verified boundaries, retain bounded records under native session ownership, reuse presentation resources, add navigation and deletion, and exercise Windows replacement. Check affected contracts with focused tests and distinguish blocked checks.

## 3. Work Summary
- Partial implementation. The Hub terminal remains continuous. There is no lossless page cut in the current producer contract. I kept the existing terminal, input, execution, replay reconciliation and native reattachment paths intact.
- Runner's TerminalHistory.begin captures a PresentationStream cursor. TerminalHistory.bind emits the exact owner and binding, omitting direct_followup_id. Later bindings can refer to the same page. The prefix after after_sequence belongs to that selector within that stream. A work_completion record ends at its final_fragment. Work outcomes still own settlement.
- The Runner output queue assigns an independent FIFO acceptance_sequence. PresentationStream.batch exposes append.sequence per presentation. Neither that value nor semantic record_id identifies a PTY cut. HistoryCapture.source_range can return null before journal binding. output_provenance.frame_output discards placement in that case. Even a known source can have no independent extent when rows are buffered or mixed. The Hub's RunnerPtyProvenance only settles placed, parsed ranges after commit. Replay coverage does not repair missing live boundaries.
- Minimum Workspace change requested. Carry a stable cut identifier linking the semantic stream and capture cursor to an ordered, committed PTY boundary before the first affected bytes, including a card emitted before binding. Bind the existing work event to that cut even on late resolution. Emit the corresponding end after the final divider fragment. Preserve order across mixed writes and provide a VT-safe split or equivalent state evidence. Indicate unavailable cuts explicitly. The boundary should wake the existing event-driven reader even for bindings without subsequent output. No new history copy is needed.
- Matching localized strings, comparing unrelated ordinals or substituting a semantic transcript would risk losing controls, uncorrelated output and styling. A second full terminal transcript would still lack exact ownership. No speculative subscription drain, per-page xterm, page inventory, navigation, deletion, eviction, reattachment or cold history was added.
- Extended the authenticated native adapter in src-tauri/src/desktop_terminal/presentation.rs to admit log plus work with optional activity. Existing log and activity requests still work. No new recurring request. Checked the AgentRunnerHub project policy index and applied runner_information_retrieval_policy.md.
- HubPreferences in src/hub/preferences.ts is the sole stored count owner. ApplicationMenu.tsx uses NumericPreferencePopover and Hub.tsx forwards the value and Apply handler. The menu shows the localized count below Hub log retention. The default is 10 and the minimum is 1. Only the count persists. It cannot yet govern page eviction. Added a Korean tuning comment for the new default and preserved existing comments.
- Updated the existing docs/implementation_specs/hub_preferences.md and runner_terminals.md through IMPLEMENTATION_SPEC_INDEX.md to describe storage and adapter coverage. The existing preference and terminal routes still identify the source and tests.

## 4. Validation Evidence
- In-memory Python probe against the Workspace PresentationStream, PresentationAPI, TerminalHistory, OutputPublicationQueue and frame_output used synthetic recording scopes for Task, Direct, Pure Direct, Subagent and IssueRun. Each emitted (sequence, after_sequence) pairs (3, 1), (4, 3), (24, 22) for late binding, same-selector continuation and a changed selector. The divider had 18 fragments with only the last final. An explicit gap returned incomplete. This exercises producer classes, not five dispatched workloads.
- Reproduced the blocking case in all five probes. The queue prepared ordinary output and then a submitted card before bind with source_ranges (None, None). Framing their sample physical projection left both lines together after the two unplaced markers, even with complete semantic coverage. No localized text parsing or inferred offsets were used. This is a writer-level counterexample, not a ConPTY capture.
- npm run build passed with a chunk size warning. Focused offline Cargo desktop-terminal and native-io library presentation_tests passed 7/7 after the initial --locked invocation found no checked-in lockfile. The two Chromium preferences.spec.mjs retention tests passed, including selection by typing, zero rejection, cancellation, focus return, minimum 1, separate days and reload.
- The background Windows hub-log probe timed out during assertions after a 10-second wait without identifying the condition. Resources were released. That broader result remains unresolved. Isolated the setting using the existing native harness and ApplicationSettings. Windows runner-page-retention passed in invocation 5e98bdf6-67d2-4e1a-9b12-79ab70baf734. The hidden real Hub read 10, saved 1 through Settings and reopened the editor with 1 after process restart. This establishes preference persistence only.
- npm run test:i18n failed. Replacing the changed Hub source and catalogs in memory with their HEAD versions returned the identical ten errors from checkCatalogs, including the Multi literal, project.adapt and eight hubLog.view keys. The two added keys produced no new errors. No unrelated edits. git diff --check and UTF-8/LF checks passed.
- No actual page operations, selected-page terminal interaction, background output separation, eviction, mode-specific workload lifecycles or WebView replacement with retained pages were verified. Existing recovery code was not changed. No claim of displayed overlay behavior.

## 5. User Verification Message
- Settings → Runner Page Retention Count saves the value. The terminal still shows a continuous log. A separate Runner change must expose ordered physical cuts before Hub can safely implement and validate work pages, cleanup and preservation during WebView replacement.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"687","task_workload_id":"99d267f694634fcb9815aae456e82175"}
<!-- TASK_END_RUNTIME_METADATA_END -->
