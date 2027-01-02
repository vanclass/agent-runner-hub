# Task Report

## Task Info
- Task Number: 1017
- Task Title: Restore partial IssueRun completion notifications
- Task Title (KR): IssueRun 부분 완료 알림 복구
- Summary: Verified one localized Windows card and one selected completion sound in WebView for a controlled partial result. Group counts remain unavailable.
- Summary (KR): 부분 완료 관측값으로 Windows 알림 카드 한 장과 WebView의 완료음 1회 재생을 확인했습니다. 그룹 수는 제공되지 않습니다.

## Purpose
Restore the missing desktop popup and completion sound when an IssueRun finishes with partially completed work.
Make the final outcome clear to users who are waiting for a long-running IssueRun to finish.

## Work
- Ordinary Work previously required terminal success. Typed /run required issue_run_finalized. Both excluded partial completion before dispatch, suppressing both channels.
- RunnerWork now admits terminal issue_lifecycle Work with admitted Issue identity and incomplete state and outcome. HubWorkNotifications also accepts a verified started, terminal finalized receipt with issue_run_partial and known outcome. Both use the existing Issue key, completion tracking, tab checkpoint and replacement slots. Incomplete stays distinct from success and keeps its attention state.
- 일반 Work와 /run이 부분 완료를 제외해 팝업과 소리가 모두 누락됐습니다. 두 경로가 같은 이슈 ID로 완료를 한 번만 처리하고 미해결 상태를 유지합니다. 기존 카드와 작업 완료 소리 설정을 재사용했습니다.
- Checked AgentRunnerHub/PROJECT_POLICY_INDEX.md. No request or retrieval path changed, so no project leaf applied. Updated the existing notification contract in docs/implementation_specs/hub_preferences.md. IMPLEMENTATION_SPEC_INDEX.md already points to src/hub/HubWorkNotifications.ts, tests/e2e/work-notifications.spec.mjs and tests/native/webdriver/notification-sounds.mjs.
- The ir-204 reproduction used the supported terminal projections. The four published and one unresolved groups cannot be displayed or independently verified from them. 게시 4개·미해결 1개는 Hub 수신 데이터에 없어 표시하지 않았습니다.

## Validation
- npm run build passed with a bundle size warning. The isolated Windows partial-issue-notification probe injected duplicate Work into a connected Hub. With the main window hidden, the visible desktop window contained one Work Partially Completed card.
- Sound dispatch selected Work Completed. After the separate selector preview, WebView started one unmuted 36505577-smooth-simple-notification-274738.mp3 buffer with nonzero samples. It ended after 1.101 s for 1.097 s of audio. Physical speaker output was not measured. This was a controlled observation, not a live five-group execution.
- Chromium covered both arrival orders, duplicate and delayed receipts, group interruption replacement, foreground and background, history, reconnect, unread clearing, rejected and uncertain inputs, suspension, all four preference combinations, unavailable playback and Korean rendering. Regression checks included full completion, Direct and Pure Direct, Task publication and interruptions.
- Of 19 focused browser cases, three timed out at startup during native compilation and passed serially. After narrowing unread suppression to IssueRun, eight of nine checks passed including Task and Subagent regressions. Navigation destroyed the remaining test context. Switching between two Runner tabs and checking unread after a late receipt passed three consecutive runs. The guard refinement leaves the native IssueRun path unchanged.
- Windows 격리 테스트에서 팝업 1개와 미리 듣기 외 완료음 1회를 확인했습니다. 실제 스피커 출력은 측정하지 않았습니다. 한국어 카드, 설정 조합, 중복 방지, 재연결 및 회귀 테스트는 초기 시간 초과와 화면 전환 문제를 해결한 뒤 통과했습니다.

## Findings
- Runner presentation/issue_run.py completion_label computes counts for localized text. session/local_control/work.py projects the terminal outcome and run.py projects lifecycle metadata. Neither provides structured group totals. issue_reports.list counts reports and unaccepted interim reports. An authoritative per-Issue group summary available to both delivery paths is still needed for count display.
- Runner는 최종 문구에만 그룹 수를 계산합니다. 보고서 목록의 건수는 그룹 수와 다릅니다. 두 경로에서 같은 이슈의 확정 집계를 받을 수 있어야 숫자를 표시할 수 있습니다.
