# Session Report

## 1. Task Info
- Task Number: 742
- Task Title: Preserve logical Hub work pages across Runner replacement
- Task Title (KR): Runner 교체 시 Hub 작업 페이지 유지
- Summary: Separate PTY replacement from page rotation and negotiate historical replay for recovered Task, Issue and Direct work.
- Summary (KR): PTY 교체와 페이지 전환을 분리하고 작업 복구 시 기존 기록의 재출력 여부를 조정합니다.

## 2. Work Plan
- Trace transfer, startup writes, parser cuts, authenticated page bindings and recovery admission against Runner's local control contract.
- Keep the live presentation through a matching restart, use verified work identity and coverage to choose replay, and rotate on independent work.
- Carry negotiated controls and separate replay diagnostics through native and frontend recovery. Exercise the Windows probe and focused transport and renderer regressions. Update the work page specification and distinguish desktop observations from fixtures.

## 3. Work Summary
- RunnerReplacement already drained and transferred xterm. The split came from RunnerPages.begin sealing the page and clearing bindings when the PTY changed. RunnerPages now retires the old subscription separately. RunnerSession hands over the saved recovery target and RunnerTerminalPresentation fences retired streams.
- RunnerPages owns the live page, selection, bounded PageCells capture and snapshots. The ordered OSC handler joins the existing authenticated presentation read for a possible continuation. The same selector keeps the page. A new turn or unrelated work rotates, including a return after intervening work. Without a matching recovery reference the prior page becomes history and the main terminal remains available.
- The match joins committed page links with admitted Work and the full recovery reference. Task requires namespace, number and workload. Issue retains creation provenance. Direct modes retain the session, generation and semantic Work turn. An execution ID can correlate Work but never becomes the requested turn. Unresolved fragments retire with their stream. Verified inline previews stay within the existing cache until eviction or page release.
- RunnerRecovery owns the replay choice and diagnostic. The native recovery adapter and Workload Management carry optional negotiated controls for recover and adopt alongside existing admission fields. Intact coverage suppresses history. Gaps or missing evidence request replay where safe. Without precise Direct scope the Hub avoids generation replay into retained turns when suppression is supported. Legacy requests omit the fields.
- Replay status is independent from context adoption. Suppression and reconciliation skips do not raise failures. Scope, source, diagnostics and provenance qualify displayed output. No receipt clears usable records. Failed, unavailable, partial and unverified history have separate warning paths. Uncertain adoption uses connected observation. Ordered PTY processing preserves cursor and parser sequencing without speculative waits.
- Checked AgentRunnerHub/PROJECT_POLICY_INDEX.md and applied runner_information_retrieval_policy.md. Updated the existing docs/implementation_specs/runner_terminals.md work pages, recovery and image sections through IMPLEMENTATION_SPEC_INDEX.md. The same page and recovery owners remain responsible. No new history store or per-page terminal was introduced.

## 4. Validation Evidence
- Windows desktop evidence comes from the supported nonactivating Tauri WebView probes with ConPTY and a staged local Runner. The Task fixture uses controlled capacity failure and presentation records. The provider and execution transcript are synthetic. The Hub, authenticated control connection, process replacement and page rendering are real.
- Windows task-suspended-restart passed in run 8bab8b7c-35a2-439a-9800-7758b7d6fe9a after earlier probe setup and timing failures. The same tab acquired a new session. Page count remained one. The original execution heading occurred once, followed by the usage failure, suspension guidance and recovery output. The visible reading anchor stayed at row 0 as the live edge advanced from 60 to 89. Selection copy returned the original heading. Scrolling to the bottom exposed recovery progress and the composer accepted a /status draft without submitting it. The recovered Task stayed suspended. Runner returned skipped with reason suppressed, confirming replay_history=false reached it.
- The runner-work-pages case passed with separate work pages, historical navigation, resize, subscriber reattachment, reading position and completed history deletion. Task, Issue, Direct and Pure Direct restart permutations below use browser fixtures except where specifically identified as Windows observations.
- Focused Playwright Chromium runs passed in two batches of 38 and 33. Simulated PTY and control traffic covered interrupted work, idle Direct conversations, two successive replacements in each mode, separate semantic turns, a return to prior work after intervening work, mismatched references, stale streams, late events, startup cache handling, manual and automatic recovery, and independent tabs. Original rows remained once and the older selection stayed in place until follow. The subsequent unrelated occurrence added one page.
- The page and receipt fixtures exercised intact suppression, gaps, missing pages, exact Direct turn scope, unsupported capabilities, displayed, skipped, incomplete, failed, unavailable and wrong-scope results. The Markdown check preserved an earlier verified block through a successor gap. An intermittent exit resize initially retired verified image, table and chart bindings. Freezing placements at process exit fixed the failure in five repeated checks and the full focused page batch. The same batch covered navigation, search, explicit input, scrolling, deletion and retention.
- All 15 focused Rust recovery_tests passed through tools/hub-native.mjs, including negotiated recover and adopt serialization and admission. The frontend build, final TypeScript check and git diff --check passed. Checked localized text and edited files for UTF-8 integrity.

## 5. User Verification Message
- Suspend a Task with existing output and scroll to its execution records. Restart that Runner in the open Hub. Page 1 should retain the earlier output, failure and guidance. Jump to the latest output to see the recovery state and access the composer. Restart again and check for extra pages or repeated records.
- In a connected Direct or Pure Direct conversation, browse an earlier turn during restart. Return to the latest turn and submit new work. The earlier turn should remain separately readable. A new authenticated occurrence should create a page. Issue continuation should stay with its original page.
- This change targets replacement inside a running Hub. Cold Hub startup still uses the existing saved selector and completed-history retrieval. Historical viewer loading and rendering performance remain separate work.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"742","task_workload_id":"5d07089c4f174bb59732a36c020e60cb"}
<!-- TASK_END_RUNTIME_METADATA_END -->
