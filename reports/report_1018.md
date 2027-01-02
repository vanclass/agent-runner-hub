# Task Report

## Task Info
- Task Number: 1018
- Task Title: Runner work-page retention, deletion and navigation
- Task Title (KR): Runner 작업 페이지 보관, 삭제 및 탐색
- Summary: Hub now reconciles execution evidence independently of transcript coverage and follows new work from the composer. Protected pages can still exceed the limit.
- Summary (KR): Hub가 기록 범위와 별개로 실행 종료 근거를 확인하고 입력창에서 시작한 새 작업을 표시합니다. 보호 대상 페이지는 보관 한도를 넘을 수 있습니다.

## Purpose
Restore reliable work-page retention, deletion and navigation when completed Runner tabs retain excessive pages or present stale historical output after a new submission.
Prevent uncertain historical evidence from unnecessarily disabling page management while preserving live work and recoverable workloads.

## Work
- Retention overflow. A saved reference without a current lifecycle could override a terminal result. Detach can replace the owner of a finalized partial Issue, and later observations can lose the original evidence. Restored false flags waited for selection. In src/hub/runnerPageHistory.ts and RunnerPages.ts, matching starts, terminal outcomes and exact recovery dependencies now govern the retained inventory. Capacity changes and delayed settlement retire the oldest eligible records. Existing history v2 reads reconcile unresolved overflow and visible restored records once per connection when safe.
- 보관 한도 초과. 현재 수명 주기 정보가 없는 저장 참조가 종료 결과를 무효화하거나 분리 후 부분 완료의 소유자가 바뀌어 이전 근거를 잃을 수 있었습니다. 복원된 미확정 페이지는 선택 전까지 확인되지 않았습니다. 이제 실행 시작 순서와 종료 결과, 해당 복구 의존성을 대조하고 설정 변경 또는 종료 확인 시 삭제 가능한 가장 오래된 기록부터 정리합니다. 한도 초과분과 화면에 복원된 미확정 기록은 안전할 때 기존 기록 조회로 확인합니다.
- Delete Page used that same lost flag. Delete All Earlier Pages found no eligible older member when all flags were false. PageNavigation.tsx now explains disabled actions. RunnerPages owns both operations, numbering and fallback. Removal only changes Hub pages and their presentation resources. Active, recoverable, detached and unresolved work stays protected. An idle terminal can add one visible position without consuming execution capacity.
- 개별 삭제는 사라진 종료 표시를 따랐고 이전 페이지 모두 삭제도 대상이 없었습니다. 메뉴는 비활성 사유를 표시하며 같은 목록에서 보호 대상을 남기고 번호와 선택을 갱신합니다. Hub 페이지만 정리하고 실행 중이거나 복구 또는 분리 상태이거나 소유권이 불명확한 작업을 보호합니다. 대기 터미널은 실행 한도에 포함되지 않아 한 칸 더 보일 수 있습니다.
- Selection. Sealing a scrolled page could turn off following after the composer requested it. RunnerTabSubmission.ts now signals an independent instruction. A new opening follows page 1 unless the user selects a page. Coverage warnings belong to the selected occurrence. Failed retrieval indicates uncertainty, and incomplete coverage does not prove missing output.
- 페이지 선택. 입력 후 이전 화면의 스크롤 위치 때문에 새 작업 추적이 풀릴 수 있었습니다. 독립 작업을 제출하면 사용자가 다른 페이지를 선택하지 않는 한 새 페이지 1을 표시합니다. 조회 실패와 범위 불완전 경고는 해당 기록에만 표시하며 출력 누락으로 단정하지 않습니다.
- RunnerReports and retained search now subscribe to page controls separately. Their bookkeeping no longer keeps the viewport subscribed or triggers restored-menu reads on inactive tabs.
- 보고서와 보관 기록 검색은 페이지 제어 변경만 구독합니다. 비활성 탭을 표시 중인 화면으로 간주하여 복원 기록을 조회하는 문제를 막았습니다.
- Applied AgentRunnerHub/PROJECT_POLICY_INDEX.md and runner_information_retrieval_policy.md. Updated docs/implementation_specs/runner_terminals.md under the existing IMPLEMENTATION_SPEC_INDEX.md route to explain restored settlement and navigation. Checks live in tests/e2e/work-pages.spec.mjs and page-history.spec.mjs.
- 위 프로젝트 정책에 따라 기존 조회를 재사용하고 기존 명세 경로에 복원 판정과 탐색 동작을 반영했습니다.

## Validation
- Chromium with simulated Runner transport. At capacity three, all five unresolved starts displayed both actions disabled on every page. After delayed confirmation, pages 1–3 showed executions 11, 10 and 9. Delete Page worked on the oldest, selecting the next newer page. Delete All Earlier Pages was enabled on pages 1 and 2, disabled on 3, and removed the remaining earlier page from page 1. Separate tests replaced observations after each success or partial completion and checked mixed protection, retention reduction, reconnect and workspace persistence.
- 모의 Runner를 연결한 Chromium에서 한도 3일 때 미확정 작업 5개 모두의 두 메뉴가 비활성임을 확인했습니다. 종료 확인 후 11, 10, 9번 작업이 1~3페이지에 남았습니다. 가장 오래된 페이지를 삭제하면 바로 다음 작업이 선택됐습니다. 이전 페이지 모두 삭제는 1·2페이지에서만 활성화됐고 1페이지에서 실행해 이전 기록을 제거했습니다. 관찰 교체, 부분 완료, 혼합 보호, 한도 축소, 재연결 및 저장 복원도 확인했습니다.
- The rendered composer submitted a period after completed ir-204. Scrolling the prior output before the next simulated PTY opening still selected page 1 with the new Issue output. Page 2 retained the prior result and warning. Complete, incomplete and broken reads, selection during delayed delivery, retries and preserved output passed.
- 완료된 ir-204에서 실제 입력창으로 마침표를 제출했습니다. 다음 모의 PTY 시작 전에 기존 출력을 스크롤해도 새 Issue 출력과 1페이지가 표시됐습니다. 2페이지에 이전 결과와 경고가 남았습니다. 정상·불완전·실패 조회, 지연 중 선택, 재시도와 출력 보존도 통과했습니다.
- Focused Playwright batches passed 61, 10 and 33 cases with overlap. They cover reports, scrolling, retained search, images, message export, attachments, drafts, foreground input, steering, discussions, resume, detachment and restart. Earlier runs exposed an obsolete expectation about the first active checkpoint, a late read replacing a captured page and a report listener counted as a viewport. Corrected and reran those checks. A suite timeout after 30 passes was rerun with a longer suite limit.
- 일부 중복되는 Playwright 검사 묶음에서 각각 61건, 10건, 33건 통과했습니다. 보고서, 스크롤, 검색, 이미지, 메시지 복사, 첨부, 초안, 응답, 작업 중 지시, 토론, 재개, 분리 및 재시작을 다뤘습니다. 최초 저장 시점에 대한 오래된 기대값, 지연 응답의 화면 덮어쓰기와 보고서 구독 문제를 수정하고 재검증했습니다. 30건 통과 후 제한 시간을 넘긴 검사는 전체 실행 시간을 늘려 재실행했습니다.
- The full locale check failed. The same checker returned the identical 81 diagnostics against the original sources and catalogs. No changed key was flagged. git diff --check passed.
- 전체 번역 검사는 실패했습니다. 원본과 변경본의 진단 81건이 동일했으며 변경한 키에는 문제가 없었습니다. 공백 검사도 통과했습니다.
- Build passed. In isolated Windows Hub, runner-work-pages passed twice. The expanded run opened each of five visible menus. Only active page 1 blocked individual deletion. All five had eligible earlier work. Deleting page 6 selected page 5, preserved across WebView replacement. Reducing capacity to three retained Tasks 8, 7 and 6. Bulk deletion left Task 8 with the same PTY and session.
- 빌드와 격리된 Windows Hub 페이지 검사 2회가 통과했습니다. 확장 검사에서 표시된 메뉴 5개 중 실행 중인 1페이지만 개별 삭제가 잠겼고 다섯 곳 모두 이전 기록 삭제가 가능했습니다. 6페이지 삭제 후 선택된 5페이지는 WebView 교체 후에도 유지됐습니다. 한도를 3으로 줄이면 작업 8, 7, 6이 남았고 일괄 삭제 후 동일한 PTY와 세션에 작업 8이 남았습니다.
- Isolated Windows runner-page-history passed live and restart checks for all eight modes, including the Issue Reporter output. The first run exposed empty artifact fields rejected by Runner. Corrected the Hub fixture path and digest. A second run timed out waiting for a settled Subagent transcript. Added diagnostic fields and reran successfully. The timeout cause remains unknown.
- 격리된 Windows에서 8개 모드의 실행 중 및 재시작 후 기록 검사와 Issue Reporter 출력 확인을 통과했습니다. 첫 실행에서 Runner가 거부한 Hub 테스트 자료의 빈 경로와 요약값을 수정했습니다. 두 번째 실행에서 종료된 Subagent 기록을 기다리다 시간이 초과됐습니다. 진단 항목 추가 후 재실행은 통과했으나 시간 초과 원인은 확인되지 않았습니다.
- The original ir-204 session was unavailable. The desktop probe used isolated workloads. The specific period sequence and five disabled menus were reproduced in Chromium. Without matching terminal evidence or a readable committed Runner result, Hub cannot safely retire an unresolved page. Such pages can keep the count above capacity. No Runner source or workload deletion path changed.
- 원본 ir-204 세션은 제공되지 않았습니다. 데스크톱은 격리된 작업으로 확인했고 마침표 제출과 메뉴 5개 비활성 상황은 Chromium에서 재현했습니다. 종료 근거나 조회 가능한 Runner 확정 결과가 없는 페이지는 안전하게 삭제할 수 없어 한도를 넘겨 보존할 수 있습니다. Runner 소스나 작업 삭제 경로는 변경하지 않았습니다.
