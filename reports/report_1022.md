# Task Report

## Task Info
- Task Number: 1022
- Task Title: Windows Hub verification of page retention, deletion and IssueRun navigation
- Task Title (KR): Windows Hub 페이지 보존 및 삭제와 IssueRun 탐색 검증
- Summary: All three symptoms passed focused Windows checks. Hub retired eligible pages, protected unresolved work and opened the independent IssueRun on page 1. No production change was necessary.
- Summary (KR): Windows에서 세 증상을 모두 검증했다. Hub는 정리 가능한 페이지를 제거하고 미확정 작업을 보호했으며 독립 IssueRun을 1페이지에 열었다. 제품 코드 수정은 필요하지 않았다.

## Purpose
Close the remaining Windows desktop verification gaps from Task 1018 for the reported page-retention, disabled deletion and independent IssueRun navigation symptoms.

## Work
- Task 1018 covered five disabled menus and period submission in Chromium with simulated transport. Its desktop runs used different settlement conditions. Reused its supplementary continuation, resume and recovery evidence. No affected code changed.
- Used disposable Windows Tauri/WebView2 processes and existing native WebDriver, work-page, history and IssueRun fixtures with temporary case inputs. Exercised the displayed composer, terminal, page controls and menus. Runner supplied controlled lifecycle inputs and a scripted discussion peer. No original session, external provider, Hub completion override or Runner data deletion was used.
- Checked AgentRunnerHub/PROJECT_POLICY_INDEX.md. No retrieval or request path changed, so no project leaf applied. Only this report changed.
- 작업 1018의 Chromium 모의 검증과 달리 Windows의 격리된 Hub에서 당시 빠진 종료 조건을 재현했다. 기존 네이티브 도구로 입력창, 터미널, 페이지와 메뉴를 조작했다. Runner 수명 주기 입력과 토론 응답은 통제했다. 원본 세션이나 외부 서비스 없이 완료 여부를 덮어쓰거나 작업 데이터를 삭제하지 않았다. 조회 경로 변경이 없어 프로젝트 색인에서 추가 정책을 선택하지 않았다. 기존 이어가기, 재개 및 복구 검증을 활용하고 이 보고서만 수정했다.

## Validation
- Windows native build and ordinary library check passed on Hub 31af27bd. Five focused cases passed. Local evidence and renderer captures under temp/native-probe/027f8cc9-cc80-4f8d-bbcc-4242290af1b0 (delayed, restored, Runner 95159451) and de5cca1f-1188-42c3-a22c-ac93a7a1d934 (issue-3 and issue-choice-4, Runner a0a0e0f7, and all-5, Runner 83da6848).
- Retention passed. Limit 3, page 1 selected. Pages 1–5 held task-16 through task-12 in descending order. Five started records lacked settlement, protecting two excess records. Both Delete Page and Delete All Earlier Pages were disabled on each. Matching task_termination_aborted events yielded terminal interrupted outcomes. With all five settled, pages 1–3 automatically retained 16, 15, 14 with 1 selected. No execution overflow remained.
- Deletion passed. All three allowed individual deletion. Only 1 and 2 allowed bulk deletion. Removing 3 selected 2 (15). Bulk from 1 left 1 (16), individually removable. In the mixed run only 12, 14 and 15 settled. Hub retired 12 and 14. Pages 1–3 held 16, 15, 13 and allowed bulk only, individual only, neither respectively. Bulk from 1 kept 16 and 13 on pages 1–2 with 1 selected. Both still had execution_started evidence only.
- Restoration passed. The same tab persisted five unresolved selectors. After process restart, history v2 reconciled committed results without selecting each page. Idle page 1 allowed bulk only. Pages 2–4 displayed Tasks 16, 15, 14 and allowed individual deletion despite limited transcript coverage. Only 2 and 3 among those allowed bulk. Deleting 4 selected 3 (15). Four positions before deletion represented three executions plus idle.
- Navigation passed. Controlled ir-204-exec on page 1 showed groups 1–4 published and 5 unresolved. Runner mapped finalized issue_run_partial to terminal true, state and outcome incomplete, owner issue_lifecycle, start event 3 and terminal event 4. The result was partial, with no actual publication attempted. PageUp moved the viewport from 86 to 62 with the history warning present.
- The rendered composer submitted "." (request 27). Independent ir-1, fixture-turn-30360-3, start event 13, showed “Checking 1” and “Answer 1 with detail” on page 1 without the prior warning. Page 2 showed the ir-204 partial result and “Terminal history restoration could not be confirmed.” Returning to 1 restored the new answer. In a separate run (request 28, fixture-turn-41108-3), selecting ir-203 on 2 during held PTY delivery kept it selected on 3 after insertion. Pages 1 and 2 remained accessible.
- Two preliminary Issue checks failed in the fixture. A case-sensitive Temp/temp comparison rejected the owned release path. Resolved the real path and checked containment. Waiting for retrospective Work start before releasing the scripted peer stalled the check. Observed live output first, released the peer and verified the committed turn. Both corrected sequences passed.
- Windows 네이티브 빌드와 일반 라이브러리 검사 및 집중 검증 5건이 통과했다. 보존 한도 3에서 1페이지를 선택한 상태로 1~5페이지에 작업 16~12가 표시됐다. 종료 근거가 없어 2건 초과가 허용됐고 모든 페이지에서 두 삭제 메뉴가 비활성화됐다. 모두 중단 종료로 확인되자 16, 15, 14만 자동으로 남았다.
- 세 페이지 모두 개별 삭제가 가능했고 이전 페이지 일괄 삭제는 1, 2에서만 가능했다. 3을 삭제하자 2(15)가 선택됐고 1에서 일괄 삭제하자 1(16)만 남았다. 12, 14, 15만 종료된 경우에는 16, 15, 13 순으로 각각 일괄만, 개별만, 둘 다 불가였다. 일괄 삭제 후 시작만 확인된 16과 13은 보호됐고 1이 선택됐다.
- 재시작 후 같은 탭에 저장된 미확정 5건을 기록 조회로 자동 정리했다. 1은 일괄 삭제만 가능한 대기 터미널이고 2~4는 16, 15, 14로 실행 수는 3이었다. 출력 기록이 불완전해도 세 건 모두 개별 삭제가 가능했고 이 중 2와 3에서 일괄 삭제가 가능했다. 4를 삭제하자 3(15)이 선택됐다.
- 통제된 ir-204는 4개 그룹 게시와 1개 미해결을 표시했다. 실제 게시는 하지 않았다. Runner가 부분 종료를 issue_lifecycle 소유의 최종 상태와 결과 모두 incomplete로 판정했다. 1페이지 경고를 유지한 채 출력 위치를 86에서 62로 올리고 입력창에 마침표를 제출했다. 독립 ir-1의 진행 메시지와 답변이 경고 없이 1에 표시됐다. 2에서 이전 결과와 복원 미확인 경고를 확인하고 1로 돌아갔다. 전달 지연 중 2의 ir-203을 선택한 경우 삽입 후에도 3에서 같은 결과가 유지됐다.
- 초기 두 검사는 임시 경로 대소문자 비교와 응답 전 시작 이벤트 대기로 실패했다. 실제 경로의 소속을 확인하고 실시간 출력 확인 후 응답을 허용해 시작 이벤트를 검증하자 모두 통과했다.
