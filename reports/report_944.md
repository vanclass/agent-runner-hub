# Task Report

## Task Info
- Task Number: 944
- Task Title: Settle Runner diagnostics and verify stopped workload controls
- Task Title (KR): Runner 진단 알림 해소 및 중지된 워크로드 제어 검증
- Summary: Scoped timeout, detach and recovery notices to the evidence that settles them. All three focused Windows probes passed, including the reconstructed stopped IssueRun and Resume on disposable work.
- Summary (KR): 관측 시간 초과, 분리 및 복구 경고를 해당 확정 근거로 해소하도록 수정했습니다. 중지된 IssueRun 재구성과 별도 작업 재개를 포함한 Windows 검사 3건이 통과했습니다.

## Purpose
- The Hub retained multiple timeout and recovery warnings after subsequent successful operations, including a recovery-unverified banner alongside a successful recovery message. Present accurate current diagnostics while preserving genuine failures and unresolved incidents.

## Work
- RunnerControl and RunnerSession present transient observation notices by connection and request. The status store excludes forwarded copies of the localized timeout from durable feedback. Process transfer drops the old observation source. The native observation owner already clears failure on an accepted observation and rejects stale deliveries.
- RunnerDetach classifies each delivery once. runnerTabWork reuses that decision and RunnerRecovery's validated intent instead of rechecking workload fields. Only the same active intent can refine the notice after ownership inspection. Release receipts, authenticated slot reconciliation and exact Task settlement retire release uncertainty.
- RunnerRecovery tags current lookup, startup adoption and manual recovery uncertainty with workload identity. Exact adoption settles the applicable notices across tab restoration and process replacement. Late completion checks feature, operation, request, generation and continuing ownership, including receipts already delivered during reconciliation. Rejection reports failure. Updates cannot insert missing IDs. Dismissal of an older failure does not retire a newer failure's target.
- RunnerStatusStack retains disclosure and order. RunnerWorkspace restores the optional fields through statusIncidents. Hub Log, replay evidence, execution guards, Runner and the original Revision Reviewer failure were outside the change. Legacy notices without usable identity remain visible rather than guessing from wording or error codes.
- Applied the Workspace AgentRunnerHub PROJECT_POLICY_INDEX and runner_information_retrieval_policy. Reused existing observations and in-flight requests. Updated docs/implementation_specs/runner_terminals.md through its existing index route to distinguish current notices from retained evidence. No Project component changes.
- 관측 요청과 연결별로 일시 경고를 관리하고, 분리와 복구는 해당 워크로드의 확정 결과로만 해소합니다. 지연 응답과 복원된 알림의 소유권을 확인하며 별개 오류, 로그 및 실행 보호를 유지했습니다.

## Validation
- TypeScript no-emit, native frontend build, English and Korean timeout interpolation and git diff --check passed. npm run test:i18n still flags the existing DesignSelection.tsx minigame attribute and 19 unrelated unused Godot, project and worker status keys.
- Simulated Hub, npm run test:e2e. The final focused batches passed 24, 15 and 7 checks with overlap (1fb17f45, 3686bc1f, d30806dc). An earlier combined run hit the suite limit and one Single Entry disclosure lookup failed once. Split reruns passed without changing disclosure.
- Observation timeout disappeared on authoritative refresh. Dismissal did not suppress the next request with the same code. Rendered combinations preserved unrelated failures, pending release and other workload diagnostics through restoration.
- Detach uncertainty cleared on confirmed release. Delayed rejection reported failure, and a crossed connection could not settle the original request. Manual and startup recovery cleared only matching uncertainty. Dismissal survived late delivery. Saved cards, tab independence, replacement and newer failures were checked separately.
- Running and mixed IssueRun presentation and protected Restart passed in simulated Hub cases. Runner task 7488 timing and task 942's paused workload were supporting evidence only. Native probes did not inject timeout races or rerun mixed execution.
- 모의 Hub 검사에서 관측 회복, 분리 확정, 같은 워크로드 복구 시 해당 경고만 사라졌습니다. 지연 거부, 닫기, 연결 교체, 탭 복원과 실행 중 재시작 보호를 확인했습니다. 타입 검사와 새 번역 인수 검사는 통과했고 전체 번역 검사는 기존 항목으로 실패했습니다.
- Windows Tauri/WebView2, npm run test:native:probe, temp/native-probe/459e5ee6-b208-4889-b19d-a96b55b0959f, issue-tab-detach passed. Isolated ir-1 used revision 1980, 22 groups, WG3 retry_in_progress, a registered suspension and a prepared unstarted review. The interactive Runner returned to command input with suspended activity and absent execution ownership. This reconstructed the checkpoint, without original history volume or actual ir-200 execution.
- Restart was immediate before detach. Request 56 confirmed release and idle in 507 ms from confirmation, subscription 2 advanced from serial 13 to 16. No observation starvation appeared in this run. This measures the end-to-end interval, without a separate concurrent observe latency measurement.
- Recent Export retained ir-1. Recover Last Workload restored the exact reference on tab fe333038, session 1, generation 2. Serial 25 showed suspended, with no observation failure. Resume was available. Restart then replaced the process and restored ir-1. A later ir-2 detach survived Hub reopen and manual recovery.
- Earlier setup failures required a complete isolated producer and a supported terminal environment. The ba8f477f run reached the same WG3 result but failed scrollback on the fourth detach. Sampling committed history at confirmation after preceding output passed all four comparisons on rerun.
- Windows에서 22개 그룹과 WG3 재시도 상태를 재구성했습니다. 즉시 재시작, 507ms 내 분리와 유휴 전환, 최근 내보내기 유지, 프로세스 교체 없는 동일 탭 복구, 일시 중지 표시와 재시작 후 복원을 확인했습니다. 원래 ir-200 작업은 실행하지 않았습니다.
- Windows task-suspended-observed passed after reproducing task 942's cold guidance timeout. Runner preserves the capacity suspension under Auto Resume and omits a manual action prompt. The probe now checks recovery complete, TASK_SUSPENDED/capacity_rate_limit, /resume and monitoring guidance after history. Replay matched 900,882 bytes, 885 ranges and 2,396 ordered markers. Styling and resize passed. No Hub recovery failure was established.
- 콜드 복구 시 자동 재개 감시 상태에서 표시되지 않는 수동 조치 문구를 기다리던 검사 오류를 고쳤습니다. Windows에서 실제 안내와 이력 순서, 크기 변경을 재검증했습니다.
- Windows task-menu-resume passed using a disposable scripted Task. Earlier broad task-activity runs timed out in TASK_STARTING before continuation. The focused case reused the existing execution-start evidence and compared live ownership, sidebar, published activity and inventory. Observations 16, 27, 42 and 49 showed Running, Suspended, menu Resume to Running and interrupted back to Suspended on the same workload. The broader activity sequence remains unverified here.
- 별도 검증용 Task에서 메뉴 재개로 일시 중지에서 실행 중으로 전환한 뒤 다시 중단했습니다. 앞선 전체 활동 검사는 준비 중 시간 초과로 완료되지 않았습니다.

## Findings
- No original workload or provider Turn was resumed. The three Windows probes released their resources. Automatic approval review blocked recursive cleanup by policy, leaving the ignored isolated producer directory temp/hub/944/p1 outside the submitted changes.
- 원본 워크로드를 재개하지 않았습니다. Windows 검사 자원은 해제했으나 자동 승인 정책이 재귀 삭제를 차단해 버전 관리에서 제외된 임시 Runner 복사본이 남았습니다.
