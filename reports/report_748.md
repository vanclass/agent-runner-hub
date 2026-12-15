# Session Report

## 1. Task Info
- Task Number: 748
- Task Title: Restore Hub terminal history after restart
- Task Title (KR): 허브 재시작 후 터미널 기록 복원
- Summary: Coordinate Runner recovery and completed work selection across four run modes and verify page ownership on restart.
- Summary (KR): 네 가지 실행 모드에서 러너 복구와 완료 작업 선택을 조정하고 재시작 후 페이지 구성을 확인한다.

## 2. Work Plan
- Trace storage, startup, receipt and terminal delivery through the current page owners.
- Separate recovery from completed selection, coordinate replay and reject empty or stale history.
- Exercise targeted regressions and distinguish native replacement, cold startup and live attachment evidence.

## 3. Work Summary
- Traced RunnerWorkspace and RunnerSession storage, RunnerSessions membership, RunnerTabRestoration admission, RunnerRecovery receipts, native successor hello, PTY provenance, RunnerPages opening and RunnerWork history. Existing storage already separates the reference from lastPage. A live member skips startup adoption. Replacement carries the presentation forward.
- Reproduced a Direct startup boundary without a turn binding. Runner records generation output and can emit a work start for the initial session and again for its successor. The page opener previously rotated and erased the terminal before it had an authenticated turn. Windows reproduced two unbound records with the prior turn headings gone. The original user's installation and trace were unavailable, so that particular session cannot be attributed conclusively.
- A second defect allowed an idle recovered Direct generation to qualify for work.history. Unsupported or rejected reads still pushed a completed record without text or cells. The viewer then supplied only the unverified warning. The previous fixture explicitly expected that page.
- RunnerRecovery owns exact adoption and replay negotiation. RunnerPages keeps generation output on the interactive terminal, checks bindings before rotating on startup, and uses the existing cell capture and viewport for retained reads. The history owner excludes overlapping identity, preserves independent completed work and warns on broken coverage. Failed reads use tab diagnostics. Updated the terminal specification and regression probes. No new history store or historical renderer was added.
- Checked AgentRunnerHub PROJECT_POLICY_INDEX.md and applied runner_information_retrieval_policy.md. Startup waits on recovery ownership before the optional completed read. Equivalently scoped reads share RunnerWork's cursor chain. The terminal remains usable while retrieval is pending. No independent scheduling benchmark or startup latency target was used.

## 4. Validation Evidence
- Focused Chromium checks used simulated PTY and Local Control. The 78-case run 6169b2e9 passed for all four modes across tabs and reloads, startup boundaries, recovery and failed receipts, late reads, stream and tab changes, unsupported and empty history, unreadable continuation, partial output, rich bindings, navigation, scroll, deletion, retention and idle account/status/help interactions. Issue recovery and continuation use browser evidence. Independent completed Task history with a recovered Issue and after retired Task discovery also passed.
- Native reattachment was exercised through the simulated attachment contract in Chromium. No second dispatch occurred. Running-Hub replacement coverage included repeated exact and crossed identities and semantic turn scope. A separate 57-case pass covered explicit submission and rotation. An earlier combined run exceeded the suite deadline. Focused runs corrected stale diagnostic retirement and a deletion fixture that bound a different control from the one publishing settlement.
- Native Windows probes use nonactivating Tauri, WebView2, ConPTY and authenticated Runner Local Control from staged revision 70f303ccb. Workload setup, account data and historical transcripts are fixtures. No external provider was contacted for these conversations.
- Windows run 1bb1da13 passed task-suspended-cold and task-suspended-restart. Cold startup changed the Hub PID and recovered the same suspended workload. Visible output included execution, the usage-limit failure and capacity guidance once on page 1. Replacement changed the native Runner and retained the same heading at row 0 while the bottom advanced from 60 to 89. Replay was suppressed. Selection copy succeeded. A prior setup timeout and an initial visibility check were resolved by isolating the launch from compilation and scrolling each expected row into view.
- Windows run 9c630127 exercised Direct (Hub PID 7208 to 38084) and Pure Direct (10868 to 7480) with seeded saved references and two prior turns in canonical isolated generations. The native successor adopted the exact session, thread, generation and source execution. Both turn headings were present exactly once in the buffer and checked in displayed rows. Each remained on page 1 of 1. Plain terminal history was delivered without correlated journal provenance, so Hub preserved the unverified coverage notice outside the page.
- In each running Hub, Restart changed PTY identity from 0 to 2, preserved the same generation and both headings, and reported recovered with replay skipped because retained output was intact. The reading marker and top row stayed at 62. An earlier run shifted to 56. The fix synchronizes the xterm scrollbar before restoring the marker on fit. Both stages accepted /status and added terminal output. These probes validate interaction and continuity through actual transport with fixture data, without a live model turn.
- The first Direct probe a683534a exposed two startup records and lost headings. Its teardown timed out and the owner retained staging. The owned PIDs subsequently exited. Subsequent probes used the ordinary interactive input reader and settled normally.
- Both suspended Task checks passed again on the same Windows build as the two Direct modes. The Task fixture supplied the execution line, capacity error and suspension guidance in the existing Runner terminal history. The Hub restored the three rows on the interactive page with no extra page.
- Windows run 9c630127, runner-page-history-9 passed with five separate restored tabs. Direct, Pure Direct, Task, Issue and Subagent each opened on page 1 with only the latest eligible record on page 2. Issue showed the final Reporter and Task showed the publication revision. Progress arrived while browsing. On the first tab a Quick Settings account change, /status and /help each returned to page 1 with visible output, zero new work attempts and unchanged history when revisiting page 2.
- Earlier completed-only probes 3, 6, 7 and 8 could not switch accounts. The isolated Runner reported no profiles despite both fixture directories existing. Initializing its startup runtime snapshot made the original account selection and command assertions pass. No product account logic changed.
- Automatic approval review blocked recursive removal of the ignored test copy at temp/producer748. The copy remains outside the change set.

## 5. User Verification Message
- Windows checks restored a suspended Task and two turns in each Direct mode on page 1, preserving the reading position across Runner replacement. Completed-only tabs kept usable history on page 2 while account and status output appeared on page 1. Desktop checks used controlled transcripts and local commands. Active Issue recovery and live attachment were verified with simulated transport.

<!-- TASK_RUNTIME_VISIBLE_SECTION_BEGIN {"schema_id":"lifecycle_runtime_visible_section/v1","section_id":"merge_attempts"} -->
## Merge Resolution Evidence

<!-- TASK_RUNTIME_VISIBLE_ENTRY_BEGIN {"content_digest":"sha256:569b7dcc7c162203b2b05fc4a8287ccff821287ad702f54955bdf58538aed2dd","entry_id":"merge-attempt-1","schema_id":"merge_attempt_entry/v1","section_id":"merge_attempts"} -->
### Merge Attempt 1
- Conflict scope: `src/hub/RunnerTerminalPresentation.ts`, `tests/native/webdriver/task-recovery-bootstrap.py`
- Resolver outcome: RESOLVED
- Resulting revision: `b20dc860ddc03f784aaaf6ff4697d6640329e491`
<!-- TASK_RUNTIME_VISIBLE_ENTRY_END {"content_digest":"sha256:569b7dcc7c162203b2b05fc4a8287ccff821287ad702f54955bdf58538aed2dd","entry_id":"merge-attempt-1","schema_id":"merge_attempt_entry/v1","section_id":"merge_attempts"} -->
<!-- TASK_RUNTIME_VISIBLE_SECTION_END {"schema_id":"lifecycle_runtime_visible_section/v1","section_id":"merge_attempts"} -->

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"748","task_workload_id":"28d5601c09554a71ab7379488813c7ec"}
<!-- TASK_END_RUNTIME_METADATA_END -->
