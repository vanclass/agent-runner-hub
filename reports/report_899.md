# Task Report

## Task Info
- Task Number: 899
- Task Title: Manage Runner termination problems from the tab menu
- Task Title (KR): 탭 메뉴에서 러너 종료 문제 관리
- Summary: Retained and standby entries now support copying diagnostics, eligible retries and independent dismissal. Original tab settings and completion URLs remain available after failed cleanup.
- Summary (KR): 기존 탭과 예비 러너의 종료 문제 메뉴에서 진단 복사, 가능한 경우 종료 재시도, 탭 닫기를 지원합니다. 종료에 실패해도 원래 탭 설정과 완료 URL을 유지합니다.

## Purpose
- Users cannot open the context menu on some termination-problem entries, encounter redundant retained-log buttons, and report losing the configured completion URL after unsuccessful termination. Make unresolved Runner entries identifiable and manageable while preserving their original context and process ownership.

## Work
- Sidebar previously required a retired tab snapshot to open the menu. RunnerTabMenu now uses the invoking session for copy, retry and confirmed Close Tab. Only the original tab snapshot supplies Duplicate and eligible Export. The shared menu keeps its normal groups and final Close Tab. Removed terminal buttons, FailureActions and canDismissFailure. ConfirmationDialog still uses the button styles.
- RunnerPool owns retry eligibility and dismissal. RunnerSessions keeps the existing removal checkpoint and deferred releases. Dismissal hides the row without sending a close, releasing the process or clearing the domain block. A dismissed session reattaches for settlement only. RunnerProcess retains native settlement and joins concurrent requests.
- Visible tabs already captured the configured URL and trigger before removal in RunnerSelectionCopy. No stored-value loss reproduced. WorkCompletionUrlSettings disabled Open Page in read-only mode. It now allows Open and Copy. Standby entries had no URL owner, yet Workspace rendered a blank bookmark for every session. Only Single Entry and live or retired tabs now supply that context.
- Checked AgentRunnerHub/PROJECT_POLICY_INDEX.md and applied runner_information_retrieval_policy.md. Used in-memory evidence and the existing attachment checkpoint. No additional retrieval or failure store. No design domains were registered for AgentRunnerHub. Updated the existing runner_terminals.md, runner_navigation.md and hub_preferences.md specifications under docs/implementation_specs. IMPLEMENTATION_SPEC_INDEX.md already routes to these owners.
- 종료 실패 항목의 공통 메뉴에서 재시도와 탭 닫기를 분리했습니다. 탭을 닫아도 프로세스 정리와 도메인 삭제 제한은 종료 확인까지 유지됩니다. 기존 탭은 URL과 트리거를 보존했고 읽기 전용 화면에서 차단됐던 열기를 허용했습니다. URL 설정이 없는 예비 러너에는 빈 북마크가 표시되지 않습니다.

## Validation
- npm run build passed with a chunk-size warning. The final focused npm run test:e2e selection passed all 43 Chromium cases. The updated native menu probe passed node --check. Git whitespace, UTF-8/LF and changed specification link checks passed.
- Reproduced both runner-tab-races failures before editing. Failed and unconfirmed removal expected Duplicate before Retry. Corrected both to check Runner Management before Tab Management and a separate Close Tab. Both reached and passed late exit, menu retirement, neighbor selection, storage and reload assertions.
- Rendered pointer, ContextMenu and Shift+F10 checks verified grouping, focus, localized actions, retained export, standby restrictions, diagnostic-only copy and absence of terminal action buttons. Retry success removed the entry. Concurrent retry requests produced one close. Two failed retries retained name, account, model, selections, scrollback, URL and trigger while updating diagnostics. Read-only copy, open and duplication used the original values. Ordinary Runner and Single Entry editing passed.
- Cancel restored focus without a close. Confirmation hid the row, including during pending cleanup. Pool and reattachment checks verified deferred release on late exit, no repeat close or restored tab, and domain blocking until settlement. Late exit retired an open confirmation. Settled standby restart failures produced no row. Operation logs opened, closed, copied and dismissed independently. Corrected a new test that initially selected the domain deletion dialog instead of Close Tab.
- Browser tests used the project transport fixture. They verified clipboard and open requests, process events and rendered results. No installed WebView2, live native process termination, system clipboard or external Chrome launch was exercised. npm run test:i18n failed with the same 23 diagnostics as the original revision.
- 빌드와 Chromium 집중 테스트 43건이 통과했습니다. 기존 순서 오류 두 건 모두 지연 종료와 재로드까지 검증했습니다. 재시도 실패 후 설정 유지, 탭 닫기 취소와 확인, 종료 후 정리 및 작업 패널 로그 동작을 확인했습니다. 네이티브 연동은 모의 전송으로 검증했고 번역 검사에는 기존 진단 23건이 남았습니다.

## Findings
- The catalog checker reported the same list on HEAD and the edited source using tools/i18n/check.mjs. It flags the minigame attribute in DesignSelection.tsx and 22 keys in project, restart.workerStatus and executionActivity. No changed label was flagged. Review the existing attribute and dynamic key detection separately.
