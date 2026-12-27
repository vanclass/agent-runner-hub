# Task Report

## Task Info
- Task Number: 907
- Task Title: Restore Runner status, notification recovery and restart protection in Hub
- Task Title (KR): Hub의 Runner 상태 표시, 알림 복구 및 재시작 보호 수정
- Summary: Hub now separates activity coverage from command freshness, reconciles lost delivery and defers restart through verified execution and cleanup. Superseded failures leave the status stack while diagnostics remain available.
- Summary (KR): Hub가 활동 관측과 명령 유효성을 분리하고 전송 누락을 복구하며 확인된 실행과 정리가 끝날 때까지 재시작을 보류합니다. 이전 오류는 현재 알림에서 제외하고 진단 기록에 보존합니다.

## Purpose
- Users observed unknown Runner tab status while execution remained active, persistent error banners and immediate Restart availability during publication. The Hub must preserve verified execution protection while allowing genuinely stopped work to restart immediately.

## Work
- Rechecked report_905 against Hub 6d51fa81 and WG3 Runner sources. Updated the existing runner_terminals specification and reused native subscriptions, session, Work and TaskOperations under the Runner information retrieval policy. No Runner changes or new polling.
- report_905와 현재 Hub 및 WG3 Runner 코드를 대조했습니다. 기존 명세와 구독, 세션, Work, TaskOperations 경로를 수정했으며 Runner 변경이나 폴링 추가는 없습니다.
- **H1** A failed read discarded independently covered activity. Native control now separates activity from command freshness. RunnerControl and RunnerSession use valid partial activity, preserve Mixed and Attention, and distinguish gaps, conflicts and disconnection.
  - 개별 조회 실패가 탭 상태를 지우던 문제를 수정했습니다. 명령 유효성과 활동을 분리하고 혼합 상태와 사용자 입력 대기, 동기화 중, 알 수 없음을 구분합니다.
- **H2** Replies could be overwritten by delayed pushes. Native delivery consumes every sequence but skips observation payloads through a matching connection and subscription’s observation_cursor. Other topics retain their order. Ambiguous samples use confirmation. Delivery serials reject stale snapshots, and equal Issue revisions allow new ownership.
  - 같은 연결과 구독에서 커서 이하의 관측만 건너뜁니다. 순서가 모호하면 재확인하고 오래된 스냅샷을 차단하며 같은 Issue 리비전에서도 소유권 갱신을 허용합니다.
- **H3** Discovery, partial observations and superseded reads could exhaust recovery. Native control reuses bounded retry and confirmation on renewed coverage. A qualifying replacement clears the failed read, and a new session retires prior diagnostics.
  - 탐색 실패와 부분 관측, 조회 대체 후 제한된 재확인을 복원했습니다. 유효한 후속 관측이나 세션 교체 시 이전 진단을 정리합니다.
- **H4** Queue overflow could silently drop control messages. Stream reports loss to the Windows worker for snapshots and notifications. Coverage is invalidated until reconciliation. Restored inventory retires missing pending IDs without claiming success or accepting late pending receipts.
  - 큐 초과 시 스냅샷과 알림 누락을 전달하고 재동기화합니다. 복구된 목록에서 사라진 작업은 성공으로 간주하지 않고 지연된 응답으로 다시 열리지 않게 했습니다.
- **H5** Incomplete observations and pending detach could mask execution. Shared restart decisions prioritize covered Running, owned execution, active Work, Issue ownership and the specific live-owner denial. Menu, global, scheduled, confirmation and final replacement paths share this protection.
  - 부분 관측이나 분리 대기 중에도 실행 근거를 우선합니다. 개별·전체·예약 재시작과 경고 확인 후 최종 교체 검사에 같은 보호를 적용합니다.
- **H6** Resolver gaps could release reservations early. TaskOperations correlates Finalize and Settle by authenticated session and operation ID through delegation, publication and cleanup. Submission alone does not establish execution. The restart revalidation key includes pending operations and command evidence.
  - Resolver 호출 사이에도 세션과 작업 ID로 Finalize와 Settle을 추적합니다. 위임, 게시, 정리 중 예약을 유지하며 제출만으로 실행을 표시하지 않습니다.
- **Notifications** Approved Finalize admission supersedes a completed /resume error for that connection and Task independently of Finalize outcome. History and unrelated errors remain. Timeout warnings follow the session and failed request through recovery.
  - 승인된 Finalize 제출 시 같은 연결과 Task의 이전 /resume 오류만 현재 표시에서 제외합니다. 이력과 다른 오류를 보존하고 시간 초과 경고는 세션과 요청별로 관리합니다.
- **Presentation** AgentRunnerHub (root . at 6d51fa81) has no registered design domains. Runner row and marker, activity panel, status stack and restart menus have no web-app-ui concept mapping. Shared snapshots also reach pool, recovery, exit and Quick Settings. Work and operation results feed unread markers and notifications. No shared artwork changed.
  - 단일 제품에 등록된 디자인 도메인이 없어 각 표시 영역에 적용할 콘셉트가 없습니다. 공용 관측을 사용하는 복구, 종료, 빠른 설정과 읽지 않음 표시 및 알림 경로를 확인했습니다.

## Validation
- Native control tests passed 165/165 with offline Cargo, desktop-terminal and native-io. TypeScript/Vite build passed with a bundle size advisory. Focused Chromium tests passed 34/34 across runner-status, execution-activity, runner-tab-menu, runner-restarts and work-notifications. git diff --check was clean.
- 네이티브 제어 테스트 165건과 Chromium 선별 테스트 34건이 모두 통과했습니다. 빌드는 번들 크기 안내 외에 이상이 없었고 변경분 공백 검사도 통과했습니다.
- **H1** The ir-197 fixture showed Running and one parent preparation row without a child. Mixed counts, attention, suspension and recovery stayed distinct. Conflicting and disconnected samples did not show verified idle or running.
- **H2** Native cursor tests consumed delayed observations without losing other events and confirmed ambiguous concurrent replies. Equal-revision ownership changed and older revisions or stale IPC could not reverse protection.
- **H3** Native discovery and partial repair tests exercised bounded retries. Renewed coverage restored authority. In the 7374 fixture the timeout warning cleared on recovery and the superseded resume error stayed hidden. Separate failures remained visible.
- **H4** Native backlog tests reported both loss types. Browser fixtures checked coverage loss, inventory repair, delayed outcomes and equal operation IDs in different sessions.
- **H5** Controlled replacement calls stayed blocked by active Work during incomplete observation and detach uncertainty, and by execution starting during warning confirmation. Stopped TaskRun and IssueRun targets restarted. Schedule cancellation remained available.
- **H6** The 7374 menu showed Schedule Restart through publication and Restart after cleanup. Separate global restart tests counted no replacement before authoritative release and one afterward for Finalize and independent Settle, including coverage repair.
- H1–H3에서 준비 단계 표시, 충돌과 연결 끊김, 지연 관측과 동일 리비전 소유권 교체, 재확인 및 오류 해제를 확인했습니다. H4–H6에서 전송 누락 복구, 세션 분리, 메뉴 문구와 실제 테스트 대상 교체 횟수, 경고 중 실행 시작과 정지 후 재시작을 검증했습니다.
- Initial failures exposed incomplete baseline recovery and delayed banner refresh. Fixed both, supplied ordering proof to foreground fixtures and aligned the active Work assertion with restart protection before rerunning. The checkout lacked a Cargo lockfile, so the offline run used a temporary lockfile, removed afterward.
- 초기 실패에서 확인한 부분 관측 복구와 알림 갱신을 수정하고 테스트의 순서 근거와 활성 Work 기대값을 바로잡은 뒤 재실행했습니다. 임시 Cargo 잠금 파일은 제거했습니다.

## Findings
- Hub depends on WG3 delivering current ownership, operation inventory and release. Missing cursors supply no order. The final check uses the latest delivered evidence and cannot fence a Runner transition after that check. Controlled tests did not exercise live pipes, provider execution, remote publication or historical sessions. They establish no historical cause.
- Hub는 WG3의 소유권과 작업 목록 및 종료 통지에 의존합니다. 커서가 없으면 순서를 단정하지 않습니다. 최종 검사 이후의 상태 전환은 원자적으로 차단할 수 없습니다. 실제 파이프, 제공자 실행, 원격 게시와 과거 세션 재현은 검증 범위에서 제외했으며 과거 원인을 단정하지 않습니다.
