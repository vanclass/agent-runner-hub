# Task Report

## Task Info
- Task Number: 929
- Task Title: IssueRun interim reporting and verified clipboard transfer
- Task Title (KR): IssueRun 중간 보고서 작성 및 검증된 클립보드 전송
- Summary: Added the tab action, authenticated report discovery and exact copy and dismissal operations for WG3. Live validation covered a missing page.
- Summary (KR): 탭 메뉴와 인증된 보고서 조회, WG3용 원문 복사 및 개별 숨김 기능을 추가했습니다. 실제 Runner에서는 없는 페이지의 거부 응답을 확인했습니다.

## Purpose
- Users need to generate interim reports from interrupted IssueRuns and transfer existing interim or final Reporter results directly to another agent without manually extracting terminal output or locating Runner artifacts.

## Work
- AgentRunnerHub root, Runner tab context menu and session feedback, web-app-ui. Design discovery at 961b43d4ece376810fafebdeeaa4ec0fad8776c5 returned no registered domains or applicable concepts. Reused the English/Korean Work Control group, shared command queue and existing notifications. The final action rechecks the invoking session, connection, IssueRun and enabled catalog entry. Runner owns persisted and unfinished eligibility. A ticket tracks /report and its issue_run_id and report_id through uncertainty without resubmission or Resume.
- RunnerSession.reports.state exposes the selected page, accepted metadata, coverage, diagnostics, final status and per-report marks. WG3 can call copy(identity) and dismiss(identity). RunnerWorkspace saves only the tab's marks by page, purpose and report ID. RunnerReports refreshes on page, connection, recovery, observation and receipt changes. Shared page controls and clipboard consumers retain their existing behavior. Bookmark buttons and overflow remain with WG3.
- The Windows native adapter admits advertised issue_reports v1 operations. Discovery uses offset continuations, preserves decimal order and Runner diagnostics and restarts a shifted scan once. Copy reads only on demand, checks identity, offsets, digest and length, then decodes UTF-8 once. It writes the original text and marks success only after clipboard confirmation.
- Checked AgentRunnerHub/PROJECT_POLICY_INDEX.md and applied runner_information_retrieval_policy.md. Observations cannot supply the accepted catalog or exact body, so discovery uses event-driven lists and copy uses sequential digest-bound reads. Updated docs/PRD.md and the existing runner_terminals.md Work page specification and IMPLEMENTATION_SPEC_INDEX.md routes to src/hub/RunnerReports.ts, issueReportTransport.ts and focused tests.
- 작업 제어 마지막 항목에서 원래 작업과 별개로 보고서를 요청합니다. 목록과 복사·숨김 상태는 탭과 작업 페이지별로 관리하며 원문은 복사할 때만 검증합니다. 북마크 옆 버튼과 팝오버는 WG3 범위입니다.

## Validation
- Windows production frontend build passed after fixing the menu icon key and optional Work observation. Five focused Chromium checks passed in runner-tab-menu.spec.mjs and issue-reports.spec.mjs after closing the test menu before switching tabs. Mounted menu checks covered both languages, unavailable and foreground interlocks, background dispatch, draft, timeout, late receipt, duplicate prevention, metadata refresh and Resume.
- Simulated Runner and clipboard IPC exercised production adapters, cold list reuse, changing pagination, tied-order diagnostics, repeated interim identities, pending and failed finals, accepted final with Partial completion, empty versus incomplete, reconnect, historical selection, delayed results and workspace save/load. Clipboard input matched multiline Unicode JSON with 100,000 repeated Korean characters, CRLF, technical literals and a decimal literal across chunks. Orders above 2^53 stayed distinct. Rejection, crossed selection, interruption, digest corruption and failed writes produced no successful copy. First-use latency was not measured.
- Native Cargo tests passed with desktop-terminal and native-io after generating the missing lock offline and enabling the required plugins. Two protocol checks passed. A separate installed Windows Runner test authenticated through Hub and received REPORT_EVIDENCE_MISSING for an unknown page. No isolated interrupted IssueRun or accepted report was supplied for live creation and successful read. The desktop clipboard was shared, so no OS clipboard write or readback was performed. macOS was unavailable and pty.rs explicitly limits authenticated control to Windows.
- npm run test:i18n failed with exactly the same 20 errors against HEAD and the changed source. The unlocalized minigame placeholder and 19 unused Godot, project and restart keys are outside this change. Diff and UTF-8, BOM and LF checks passed.
- Windows 빌드와 Chromium 5건, 네이티브 프로토콜 2건 및 설치된 Runner의 인증된 조회 거부 검사가 통과했습니다. 정상 보고서 원문과 클립보드 일치는 모의 전송으로 확인했습니다. 실제 보고서 생성·복사와 macOS는 미검증이며 번역 검사 오류 20건은 기존과 동일합니다.

<!-- TASK_RUNTIME_VISIBLE_SECTION_BEGIN {"schema_id":"lifecycle_runtime_visible_section/v1","section_id":"merge_attempts"} -->
## Merge Resolution Evidence

<!-- TASK_RUNTIME_VISIBLE_ENTRY_BEGIN {"content_digest":"sha256:6ac3ae957276616f53ae9cdefaada12a461ae6072b874c10764bc529e75954b3","entry_id":"merge-attempt-1","schema_id":"merge_attempt_entry/v1","section_id":"merge_attempts"} -->
### Merge Attempt 1
- Conflict scope: `src-tauri/src/desktop_terminal/control.rs`, `src-tauri/src/desktop_terminal/tests.rs`, `src/hub/RunnerCommands.ts`, `src/hub/runnerControl.ts`
- Resolver outcome: RESOLVED
- Resulting revision: `49dfcd1bfadec919f51a8e1ae21adc0f6f246012`
<!-- TASK_RUNTIME_VISIBLE_ENTRY_END {"content_digest":"sha256:6ac3ae957276616f53ae9cdefaada12a461ae6072b874c10764bc529e75954b3","entry_id":"merge-attempt-1","schema_id":"merge_attempt_entry/v1","section_id":"merge_attempts"} -->
<!-- TASK_RUNTIME_VISIBLE_SECTION_END {"schema_id":"lifecycle_runtime_visible_section/v1","section_id":"merge_attempts"} -->

