# Task Report

## Task Info
- Task Number: 1013
- Task Title: Reconcile Runner mode and Quick Settings after IssueRun changes
- Task Title (KR): IssueRun 변경 후 Runner 실행 모드와 빠른 설정 동기화
- Summary: Hub now follows per-setting decisions and checks Runner readback after Apply and detach when the displayed state may be stale.
- Summary (KR): Hub가 항목별 판정을 따르고 적용 또는 분리 후 표시 상태가 오래됐을 때 Runner의 실제 설정을 다시 확인합니다.

## Purpose
Restore execution-mode switching and Quick Settings usability when an IssueRun discussion is waiting for input or a workload has been detached.
Prevent stale reservations and redundant Hub restrictions from leaving an otherwise available Runner unusable.

## Work
- Traced Quick Settings through plan, Apply, reservation settlement and tab recovery. Runner already allowed immediate changes during eligible discussions and settled detached work. Hub already excludes confirmed detached attempts from active work. Runner source was unchanged.
- 빠른 설정의 계획·적용·예약 정산과 탭 복구를 추적했습니다. Runner의 대기 중 즉시 변경과 분리 시 정산, Hub의 분리된 시도 제외 로직은 유지했고 Runner 소스는 변경하지 않았습니다.
- Fixed Provider and Account fallback precedence, scoped disabled reasons to the setting and rejected older inspection results. Reused authenticated observations and shared refreshes for missing or inconsistent evidence. Updated the existing Quick Settings section in docs/implementation_specs/runner_session_config.md without changing the index.
- Provider와 계정의 판정 우선순위, 항목별 차단 사유, 늦게 도착한 조회의 덮어쓰기를 수정했습니다. 인증된 관찰값을 재사용하고 근거가 부족하면 공통 갱신 경로를 사용합니다. 기존 빠른 설정 명세를 갱신하고 색인은 유지했습니다.

## Validation
- Windows Hub via WebDriver, disposable Runner a0b2be889 and scripted App Server. In issue-mode-clear (10e2d649), the fixture finalized an Issue. Hub submitted a period and /clear. Runner changed from reservation during execution to immediate. Task Run showed idle and ready on the same tab without a clock or pending mode. After restoring the cleared Workspace Target and switching back to Issue, a new discussion completed.
- Windows Hub와 격리한 Runner 및 모의 App Server로 확인했습니다. 완료된 이슈에서 마침표와 /clear를 보내자 실행 중 예약 판정이 즉시 적용으로 바뀌었습니다. 같은 탭에서 Task Run이 예약 표시 없이 대기·실행 가능 상태가 됐고 Workspace 대상을 복원한 뒤 Issue로 돌아가 새 토론을 마쳤습니다.
- In issue-mode-detach (131e4bc3), live Issue kept its committed mode while Task was reserved, replaced with Direct, cancelled via Issue and reserved again. Markers matched Runner. Context-menu detach at discussion input confirmed release. The same idle tab showed Task with no pending mode, allowed Issue selection and completed new work. Task execution itself was checked through fresh-work eligibility only.
- 토론 실행 중 Task 예약, Direct로 교체, Issue 재선택으로 취소, Task 재예약을 거쳐도 현재 모드는 Issue였고 표시와 응답이 일치했습니다. 입력 대기 중 탭 메뉴로 분리하자 같은 탭에 예약 없는 Task가 표시됐습니다. Issue 재선택 후 새 토론을 마쳤고 Task 자체는 실행 가능 판정까지 확인했습니다.
- Before Hub edits, three Runner idle-detach tests passed, including persisted reservation recovery, repeated detach rejection and immediate Apply after clear. The desktop Target reservation baseline also passed. No outstanding Runner contract defect was established.
- Hub 수정 전 Runner 테스트 3건에서 저장된 분리 예약 복구, 중복 분리 거부, 초기화 후 즉시 적용을 확인했습니다. 데스크톱 대상 예약 기준 검사도 통과했고 미해결 Runner 계약 결함은 확인되지 않았습니다.
- Simulated Chromium checks covered delayed reads, reconnect, tab changes, unknown delivery, independent settings, Direct and Pure Direct restrictions, Single Entry, duplication, restart, preferences, keyboard and composer retention. Of 126 cases, 124 passed initially and both Director cases passed on rerun. An overlapping 35-case check passed with two startup retries. Native build and git diff --check passed.
- Chromium 모의 검사에서 지연 조회, 재연결, 탭 전환, 전달 불확실성, 개별 설정, Direct·Pure Direct 제약, 단일 진입, 탭 복제, 재시작, 환경 설정, 키보드와 작성 내용 보존을 확인했습니다. 126건 중 124건 통과 후 Director 2건도 재검사에서 통과했습니다. 중복 범위 35건은 시작 재시도 2건을 포함해 통과했고 네이티브 빌드와 변경 형식 검사도 통과했습니다.

## Findings
- Earlier probes missed the completion precondition and once failed to find Detach. The repeat used a finalized fixture and checked the receipt. A follow-up without a Target stayed idle after /clear. Explicit Workspace selection succeeded. Build file locks interrupted two browser runs, which were repeated after linking.
- 초기 검사에서 이슈 완료 조건을 충족하지 못했고 한 번은 분리 항목을 찾지 못했습니다. 완료된 테스트 이슈로 다시 검사하고 분리 응답을 확인했습니다. /clear 후 대상 없는 후속 입력은 대기 상태에 머물렀고 Workspace 선택 후 성공했습니다. 빌드 파일 잠금으로 중단된 브라우저 검사 두 차례는 링크 완료 후 다시 실행했습니다.
