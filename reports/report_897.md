# Task Report

## Task Info
- Task Number: 897
- Task Title: Correct Runner termination, standby restart results and failure logs
- Task Title (KR): 러너 종료 판정과 예비 러너 재시작 결과 및 실패 로그 처리 수정
- Summary: Standby restart now uses authenticated startup evidence. Settled Runners leave the termination list, and restart details retain the diagnostic and available output.
- Summary (KR): 인증된 시작 정보로 예비 러너 재시작을 판정합니다. 종료가 확인된 러너는 종료 문제 목록에서 빼고 진단과 출력은 재시작 작업 상세에 보존합니다.

## Purpose
- A standby and external Runner restart reported two successful external Worker replacements and one unconfirmed standby restart with an unavailable fresh authenticated observation. Two generic Runner entries then appeared under termination problems despite evidence that this path can retain both successfully terminated sessions. Eliminate misleading failure states while preserving genuine cleanup responsibility and useful diagnostics.

## Work
- Reproduced a deadline expiring before buffered evidence could bind to the PTY and a restart waiting on account setup. After RunnerRestarts reserves a standby, RunnerPool confirms the original close before launch. The unchanged observation timer starts on replacement open. RunnerSession checks a running process and fresh, complete authenticated startup. RunnerPool still enforces all assignment checks.
- PTY 연결 전에 기한이 끝나는 경우와 계정 설정 때문에 재시작 판정이 지연되는 경우를 재현했습니다. 원본 종료 후 교체하고 연결 시 기존 관찰 기한을 적용합니다. RunnerSession이 인증된 시작을 확인하고 RunnerPool은 별도로 할당 조건을 검사합니다.
- Both settled sessions could enter restart-failed. Removed that state and duplicate cleanup diagnostics. RunnerPool closes only the failed replacement and retains only unresolved owners. RunnerRestartOperations projects the original outcome with bounded, parsed terminal tails in the existing panel. Cleanup and replenishment leave history intact.
- 종료된 두 세션을 탭으로 남기던 상태와 중복 진단을 제거했습니다. 교체 실패 시 교체본만 정리하고 미해결 세션만 보유합니다. 작업 패널은 재시도와 자동 보충 뒤에도 당시 결과와 두 터미널의 마지막 출력 일부를 보존합니다.
- Job accounting reconciles an empty job even after command failure. PTY Session and Stream reconcile explicit close, root exit and retry. RunnerProcess joins concurrent closes and clears termination issues on confirmed draining while keeping the binding through ordered Exit.
- 명령 실패 후에도 Job이 비었으면 종료를 확정합니다. 명시적 종료, 루트 종료와 재시도를 같은 방식으로 처리합니다. 동시 닫기를 통합하고 종료가 확인되면 문제 표시를 해제하되 순서대로 Exit를 전달할 때까지 자원을 유지합니다.
- Updated runner_terminals.md and tests. Applied AgentRunnerHub/PROJECT_POLICY_INDEX.md and runner_information_retrieval_policy.md. AgentRunnerHub root at 41ed01ea6b3a27159e87671dc5ab79b6a70397c2 had no registered web-app-ui purpose or concept for the operation panel, pool status or sidebar.
- 구현 명세와 테스트를 갱신하고 프로젝트의 러너 정보 조회 정책을 적용했습니다. 작업 패널, 풀 상태, 사이드바에 등록된 디자인 목적이나 콘셉트는 없었습니다.

## Validation
- Windows Rust checks passed (16 focused library tests and 5 runner_job tests, one child entry point ignored). Covered denied termination with zero, one and unknown active counts, descendants, retry and ordered output. Isolated parallel fixture paths after a collision.
- Windows에서 종료 명령이 거부된 빈 Job, 실행 중인 자식, 조회 불가, 재시도와 출력 순서를 검증했습니다. 임시 경로 충돌을 수정한 뒤 라이브러리 16건과 runner_job 5건이 통과했습니다.
- Desktop worker-restarts passed twice. At 2/3 only the busy Worker waited. After release both Workers changed, standby PID 29740 became 42732, visible PID 35212 kept its draft and zero termination tabs appeared. Global restart, lease protection, resize and teardown passed. Evidence is in temp/native-probe/e011a12e-9645-4512-953c-43e422c611b7/worker-restarts/evidence.json.
- 데스크톱에서 예비 러너와 유휴 워커가 먼저 완료되고 작업 중인 워커는 대기했습니다. 두 워커와 예비 러너 교체, 기존 탭과 초안 유지, 종료 문제 0건을 확인했습니다. 전체 재시작과 핸들 보호, 워커 수 조정 및 정리도 통과했습니다.
- Chromium reproduced 3/3 with Workers #7 → #9 and #8 → #10 successful and one standby unconfirmed despite a terminal ready line. Both PTYs closed. No termination tabs appeared. The panel retained both tails after replenishment and supported dismissal. Launch failure, disconnect and exact-owner retry preserved distinct outcomes.
- Chromium에서 인증 없이 준비 문구만 수신하면 워커 2건 성공, 예비 러너 1건 미확인이었습니다. 양쪽 종료 후 문제 탭은 없었고 자동 보충 후에도 패널에서 두 로그를 확인하고 항목을 지울 수 있었습니다. 실행 실패, 연결 단절, 미해결 세션 재시도 결과도 구분했습니다.
- After a combined timeout, four browser suites passed 152/154 in shards. Final focused checks passed 27/27 and pool checks 23/23 including last-line capture, cancellation, visible recovery and late settlement. Inspected test-results/web-app/43dcbf8a-f459-4a1d-bbf5-2f2914afd2ed/report/data/ffca310d21e466d79c5c17a894f8eecd310e4d22.png. TypeScript and Vite passed with a chunk warning. Git whitespace and changed specification links passed.
- 일괄 실행 시간 초과 후 분할 실행에서 154건 중 152건이 통과했습니다. 마지막 출력, 취소, 탭 복구와 지연 종료를 포함한 최종 선별 27건과 풀 23건이 통과했습니다. 화면과 명세 링크를 검토했으며 빌드는 번들 크기 경고와 함께 성공했습니다.

## Findings
- The original incident has no correlated Job count or control timeline here. The exact trigger remains unknown. The first desktop probe disconnected before restart. The injected missing observation and denied-close cases were rendered in Chromium. The native probe exercised healthy replacement.
- 원래 사건의 Job 수와 제어 연결 시계열이 없어 당시 원인은 확정할 수 없습니다. 첫 데스크톱 실행은 재시작 전 연결이 끊겼습니다. 관찰 누락과 종료 거부는 Chromium에서 재현했고 정상 교체는 네이티브에서 확인했습니다.
- Two runner-tab-races cases stop at the existing menu-order expectation on line 381. Retry appears before Duplicate. Left the menu unchanged and checked late settlement independently. The optional installed Runner test twice stopped at the raw multilingual echo assertion in desktop_terminal/tests.rs:106 before shutdown. The locale checker reported the same 23 issues against HEAD and the edited catalogs.
- 탭 경합 2건은 381행에서 재시도가 복제보다 먼저 표시돼 실패했습니다. 메뉴를 유지하고 지연 종료는 별도로 검증했습니다. 추가 설치형 테스트는 두 번 모두 다국어 출력 검사에서 중단되어 해당 경로의 종료 단계는 검증하지 못했습니다. 번역 검사 오류 23건은 변경 전후가 같았습니다.
- Corrected a PowerShell Get-Content path expansion error at D:\Codex\agent-workspace\.agent\policies\.md (FileNotFound) and read the canonical file. Automatic approval review blocked forced removal of the ignored temp/897-probe fixture. Ordinary removal stopped at a read-only Git object with PermissionDenied.
- 정책 파일 경로 확장 오류를 바로잡고 원본을 읽었습니다. 자동 승인 검토가 임시 테스트 폴더의 강제 삭제를 차단했고 일반 삭제는 읽기 전용 Git 파일에서 중단되었습니다.
