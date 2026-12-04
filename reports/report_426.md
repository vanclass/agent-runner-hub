# Session Report

## 1. Task Info
- Task Number: 426
- Task Title: Runner terminal recovery and tab history continuity
- Task Title (KR): Runner 터미널 복구 및 탭 기록 유지
- Summary: Integrate Runner geometry recovery and preserve each Hub tab's terminal history across process replacement.
- Summary (KR): Runner 터미널 크기 복구를 연동하고 프로세스 교체 중에도 Hub 탭의 터미널 기록을 유지한다.

## 2. Work Plan
- Trace native resize settlement, ordered xterm writes and Runner Task 6467's recovery and replay contracts.
- Move terminal presentation ownership to the logical tab and route restart, crash recovery and pool handoff through the process boundary.
- Exercise focused Windows native and controlled execution cases, update the affected specifications and record each acceptance boundary.

## 3. Work Summary
- `RunnerTerminalPresentation` owns xterm, scrollback, theme and log navigation for a logical tab. Individual and global restart and crash recovery share the replacement path in `RunnerSessions`. It waits for native close and parser drain, retires the old input, geometry and control bindings, and hands the same presentation to the successor. The first successor batch starts after the retained cells. The existing failed-process snapshot stays bounded and separate from the live terminal.
- Removed the fresh-xterm initialization on visible replacement, the separate retired-session log entry for a failed visible replacement, and the clearing sequence in allocation. The tab and restart diagnostics now carry a failed replacement's log. A verified return to the pool can reuse its PTY and input modes. Erasure belongs to the presentation owner at admission of a new tab identity, after the previous tab has closed.
- Added optional `terminal_geometry.recover` to the authenticated geometry bridge. The native PTY serializes one send per token and binds the original dimensions and control generation. A successful signal write proves submission. Settlement requires a distinct previous-to-target change observed under the exclusive Runner writer hold or a definite no-call outcome. After expiry Hub qualifies the endpoint again, fits through the same parser queue and releases suspension only on `recovered`. The PTY output and acknowledgement path continues independently.
- Updated `runner_terminals.md` and the existing specification index routes. The exact AgentRunnerHub Project index selected `runner_information_retrieval_policy.md`. Recovery observations are bounded to the original transition.

## 4. Validation Evidence
- **Original missing Activity.** Hub Task 417's displayed Windows case retained Paused Activity at 9s across two native fits. The current Chromium geometry fixture displayed Paused before fitting and again after an accepted recovery. The exact Runner Claude fixture observed Paused with Auto Resume and waited for the resumed Main Activity frame before delivering SDK messages. The original disappearance and an end-to-end displayed Claude Auto Resume run remain unverified.
- **Geometry suspension.** The nonactivating `terminal-geometry` probe used the installed Runner, Windows ConPTY, Tauri IPC and mounted xterm. It verified ordinary width and height fits, then delayed only the parser fit callback across the lease. The native owner witnessed 86 to 73 columns while applying. At expiry the displayed warning remained present and `/help` reached the buffer with one native submission. The `recovered` receipt showed the same xterm at 73 columns and 21 rows. The warning cleared, the same tab and PTY remained, and a later fit succeeded. The final renderer capture showed the help output. The Rust geometry checks and renderer fixture also tested the refusal to treat matching dimensions alone as settlement. An uncertain signal outcome or first matching sample after expiry can remain suspended. The pinned ConPTY signal protocol has no per-resize execution receipt. [Pinned resize submission](https://github.com/microsoft/terminal/blob/f88b209f1e57e1d8ca35977260c3cddacccaeb31/src/winconpty/winconpty.cpp#L273-L301)
- **Original missing output after resumption.** Runner Task 6467 traced the original Task 21 output cutoff to the boundary between FIFO acceptance and physical publication. Its cause was unavailable, and the cutoff preceded quota suspension. The exact `ClaudeTaskAutoResumeTests.test_task_6372_exhaustion_arms_reset_wait_and_rearms_at_the_configured_interval` case passed again. The controlled SDK, clock and completion result exercised the retained writer and verified ordered command output, assistant output, native Turn completion, Task progress and completion text once each. The original incident and installed Hub display through actual Claude automatic resumption remain unverified. No real quota was exhausted.
- **Tab history.** `runner-tab-menu` and `background-workspace` passed with the real installed Runner. The replacement PTYs retained the old tabs' help output once, with no cross-tab leakage. The individual case retained 45 scrollback rows and its unsent draft. `runner-pool` passed with a reused native PTY, a new tab ID and no old help text. Chromium fixtures covered same-xterm identity, preserved RGB and bold styling, scrollback and append order across individual and global restart, plus crash recovery, consecutive crashes, replacement failure, connected release and tab switching.
- **Replay boundary.** Runner's `historical_replay` receipt reports displayed or incomplete history and diagnostics. The contract lacks ordered start/end offsets on the successor PTY and stable source publication IDs tied to predecessor batches. Hub carries the same parsed cells through replacement and retains the replay bytes. Exact deduplication of overlapping Runner replay requires a Runner-owned provenance contract.
- **Artifacts.** Windows geometry and pool evidence is under `temp/native-probe/7703222c-eb83-491e-82b1-e05308a0a941/`. Individual and global restart evidence is under `temp/native-probe/3ac24805-9045-411f-9d69-6f6ab8039283/`. The first native geometry and pool attempts exposed probe issues with the flex sizing and sidebar-plus allocation. The corrected probes passed. An initial Chromium geometry fixture left a prior simulated Paused frame visible. It passed after correcting the fixture's update order. Log-search, copy, completed-tab switching and terminal-theme checks passed. The theme fixture now keeps its RGB swatches and startup line in the same 24-row viewport. Focused Rust tests, native TypeScript/Vite builds, and `git diff --check` passed.

## 5. User Verification Message
- Same-session geometry recovery and in-app tab history retention were observed in the installed Windows Hub. The controlled Claude run verified activity and output through automatically resumed execution. The earlier incident and an end-to-end displayed Hub run of automatic Claude resumption remain unverified. Runner replay overlap and native resize settlement without a qualifying witness remain explicit boundaries.

<!-- TASK_RUNTIME_VISIBLE_SECTION_BEGIN {"schema_id":"lifecycle_runtime_visible_section/v1","section_id":"merge_attempts"} -->
## Merge Resolution Evidence

<!-- TASK_RUNTIME_VISIBLE_ENTRY_BEGIN {"content_digest":"sha256:b38a5e950973e5375e621dab0cc3e3e2129554ee4b088eeaa97b4fa653755ec4","entry_id":"merge-attempt-1","schema_id":"merge_attempt_entry/v1","section_id":"merge_attempts"} -->
### Merge Attempt 1
- Conflict scope: `src/hub/RunnerSessions.ts`
- Resolver outcome: RESOLVED
- Resulting revision: `e1df6155b7375961ccc4a8ff1f05941de283c559`
<!-- TASK_RUNTIME_VISIBLE_ENTRY_END {"content_digest":"sha256:b38a5e950973e5375e621dab0cc3e3e2129554ee4b088eeaa97b4fa653755ec4","entry_id":"merge-attempt-1","schema_id":"merge_attempt_entry/v1","section_id":"merge_attempts"} -->
<!-- TASK_RUNTIME_VISIBLE_SECTION_END {"schema_id":"lifecycle_runtime_visible_section/v1","section_id":"merge_attempts"} -->

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"426","task_workload_id":"de6c331bbf65457280152cb7042caa0f"}
<!-- TASK_END_RUNTIME_METADATA_END -->
