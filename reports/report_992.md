# Task Report

## Task Info
- Task Number: 992
- Task Title: Hub status banner accuracy and incident lifetime
- Task Title (KR): Hub 상태 알림의 정확성과 표시 수명 개선
- Summary: Removed routine submission banners, separated uncertain outcomes from failures and kept distinct diagnostics accessible.
- Summary (KR): 일상적인 제출 알림을 없애고 미확정 상태와 실패를 구분했으며 개별 진단 정보를 유지했습니다.

## Purpose
Eliminate misleading Hub error banners during normal command submission and user-response processing.
Correct inappropriate notification creation, severity, duplication and retirement across the Hub while preserving genuine diagnostics and existing functionality.

## Work
- Traced Runner tabs and Single Entry from receipts through settlement, rendering, dismissal and restore. Applied AgentRunnerHub PROJECT_POLICY_INDEX.md and runner_information_retrieval_policy.md using existing evidence. Updated existing specifications in docs/implementation_specs/runner_terminals.md and runner_session_config.md.
- 러너 탭과 단일 입력에서 접수부터 최종 결과, 표시, 닫기와 복원까지 추적하고 기존 터미널 및 세션 설정 명세를 갱신했습니다.
- RunnerCommands → runnerSubmission → RunnerTabSubmission, runnerTabWork and Single Entry. Queued answers, Run, Resume, interrupt, report, accepted pause and Work writes previously produced receipt notices. Activity continues silently in the stack. Rejection and unsent input retain errors and causes. Unknown delivery warns until settlement. Runner-published or silent results defer to Runner while independent Hub diagnostics remain eligible.
- RunnerTypedRun and GroupResumes. Unverified starts and stale or unknown group outcomes warn. Matching invocation evidence clears or replaces uncertainty. Failed starts retain codes, cancellation is a result and group progress remains in activity.
- RunnerComposer, RunnerSession and Single Entry. Mode, product and settings prerequisites use composer guidance. Stale observation and blocked input warn until ready in the owning tab. Unsent drafts and launch failures retain diagnostics.
- RunnerQuickConfig, confirmation, provider, restoration, reservations and role selection. Waiting and uncertain applications reconcile by request. Success, skipped choices and cancellation are informational, partial application warns and independent failures remain errors. Repeated setting diagnostics are consolidated.
- RunnerRecovery, replacement, selection copy and tab actions. Uncertain detach, adoption, manual recovery and connection changes warn until matching evidence or dismissal. Confirmed recovery failures remain actionable. Repeated launch evidence shares its owner.
- RunnerProcess, RunnerSession, runnerControl and RunnerTabRestoration. Normal exit is a result, abnormal exit an error, prior termination historical. Missing evidence and output loss warn. Retained output, replacement failures and truncation restore and dismiss independently.
- RunnerPages, history feedback, geometry and HubLog. Skips stay silent, empty history is a result, unverified history warns until target resolution. Geometry and malformed log feedback remain local and transient. Storage failure and uncertainty retain separate severity.
- RunnerStatusNotifications → RunnerTerminal and HubLogView → RunnerStatusStack. New notices require tone. Re-observation respects dismissal, explicit resolution releases source identity. Restored incidents start collapsed. Title-only messages now have direct dismissal and no toggle. Distinct lines, status and output remain available in English and Korean.
- 접수·대기 단계는 기존 활동 표시를 사용합니다. 결과 미확정과 출력 손실은 경고로, 실제 거절·실패는 오류로 표시합니다. 같은 사건은 갱신하고 별개 오류와 복원 기록은 독립적으로 유지합니다. 제목만 있으면 바로 닫을 수 있습니다.

## Validation
- Before editing, two IssueRun Chromium cases reproduced interaction.commandSubmitted and accepted waiting text. The supplied Korean screenshot showed the same receipt twice in red. Afterward runner-tab-menu.spec.mjs verified no queued banner, Korean PTY answer bytes, late report acknowledgement, pause and Resume settlement, and one Runner-owned failure. The original live session was unavailable.
- Mixed settings formerly showed successful or skipped settings as errors. session-config-ui now checks partial warning, separate failure, informational steps and late resolution. Run initiation checks replace an unknown warning with START_FAILED or remove it on start. Silent and published Runner outcomes still expose independent decode errors.
- Chromium via npm.cmd run test:e2e. A broad early run timed out. Focused coverage later passed 215/219. Fixed stale draft and reference fixtures and reran the startup timeout. All four passed in the 9/9 rerun. A further 48/48 passed including keyboard and layout, Hub Log retention, dismissal and scrolling, typed Run, Interrupt, Auto Resume, popup, attention and sound coverage. Counts overlap.
- runner-auto-recovery, runner-tab-races, runner-workspace, execution-activity, instruction-routing, runner-interactions, composer-submission and single-entry-work exercised crash output, launch, detach, replacement, restoration, tab isolation, operation activity, draft and attachment handling. Runner protocol and execution owners were unchanged.
- Windows npm.cmd run test:native:probe -- --case instance-storage --runner-root D:/Codex/agent-workspace passed 2/2 including the host suite. WebView tested restored failure code 31, retained output, header geometry, expansion, dismissal and replacement. Evidence in temp/native-probe/d1b87ec8-90da-4bec-8bef-0107c3e408bc/evidence.json. Later typed Run reconciliation was checked in Chromium and by tsc --noEmit. git diff --check passed.
- 한국어 답변 전송과 지연 응답에서 불필요한 알림이 사라지고 실제 실패와 미확정 경고가 구별됨을 확인했습니다. Chromium 219건 중 215건 통과 후 실패 4건을 포함한 재검사 9건과 추가 48건이 통과했습니다. Windows 네이티브 복원·출력·닫기 검사도 통과했습니다.

## Findings
- A separate report-controls.mjs:105 capacity assertion expected four slots and rendered two plus overflow at short height with no banner. Left the excluded report and bookmark layout unchanged. Live provider delivery and physical OS popup and sound playback were not verified. Browser tests observed the requests.
- 낮은 창에서 보고서 슬롯이 예상 4개 대신 2개와 더보기로 표시된 별도 검사는 실패했습니다. 제외 대상인 보고서·북마크 배치는 유지했습니다. 실제 제공자 세션과 운영체제 알림·소리 재생은 확인하지 않았습니다.
- Initial rg heading reads at D:/Codex/agent-workspace/.agent/policies/editing/encoding* and D:/Codex/agent-workspace/.agent/policies/runtime/failure* returned Windows error 123, invalid filename, directory or volume label syntax. Exact canonical files were read successfully.
