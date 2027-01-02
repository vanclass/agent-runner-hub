# Task Report

## Task Info
- Task Number: 1037
- Task Title: Runner stop indicators and recovery across session changes
- Task Title (KR): Runner 중단 상태 표시 및 세션 설정 변경 후 작업 복구
- Summary: Aligned the sidebar and root Activity with current Work evidence. Runner decides recovery and supplies the effective settings.
- Summary (KR): 탭과 실행 활동이 동일한 작업 근거를 사용하도록 수정하고, 최근 작업 복구와 실제 설정 결정을 Runner에 맡겼다.

## Purpose
Correct misleading Runner tab status, inconsistent top-level execution activity and unavailable recovery actions for unfinished workloads.
Allow Hub users to recover supported workloads after changing Run Mode, Provider, account, Project or other session settings without manually reconstructing the workload's original execution context.
Use the authoritative recovery and execution capabilities already provided by Runner.
Eliminate unnecessary Hub-side recovery restrictions while preserving accurate operation identity, user feedback and failure diagnostics.

## Work
- Applied PROJECT_POLICY_INDEX.md and runner_information_retrieval_policy.md. Traced authenticated Local Control and Work through the native bridge, session, sidebar, Activity and notifications. Runner and Agent contracts are unchanged.
- 프로젝트 정책 색인과 Runner 정보 조회 정책을 적용했다. 인증된 관측이 네이티브 브리지에서 탭, 실행 활동, 알림까지 전달되는 경로를 확인했다. Runner와 Agent 계약은 변경하지 않았다.
- Idle after restoration arose because Hub required an interruption incident and ignored suspended Work with an incomplete outcome. The root also kept its pending label. Matching current Issue evidence now shows a stopped state, freezes the root clock and includes Runner’s reason and command when supplied. Separate groups retain their own states.
- 복원 시 중단 이벤트가 없으면 미완료 작업을 무시해 탭은 유휴, 최상위 활동은 대기로 표시됐다. 동일한 Issue의 최신 중지 근거로 상태와 시간을 표시하고 제공된 사유와 명령을 함께 보여 준다. 그룹별 상태는 유지한다.
- Resume could show unknown because Hub required equal revisions across independent Issue projections. The authenticated aggregate now survives revision skew for the same Issue. Work joins still check revision and identity. Conflicting identities and lost coverage remain uncertain.
- 재개 시 독립 관측의 리비전이 달라 상태 불명으로 표시되던 문제를 수정했다. 동일 Issue의 집계 상태를 사용하며 Work 연결 시 식별자와 리비전을 확인한다. 식별자 충돌이나 관측 누락은 불명으로 유지한다.
- The menu and click each required recovery.observe and allowed incomplete only for Task. Both probes and that disposition filter are gone. Recent recovery requires a distinct retained reference, negotiated operation, available session, current connection and no conflicting delivery. Account setup alone no longer hides it. Outstanding reads, exact receipts and late reconciliation still guard against duplicate submission.
- 메뉴와 클릭에서 각각 조회하고 Task에만 미완료를 허용하던 조건을 제거했다. 내보내기와 별개인 복구 참조, 지원 연산, 세션 및 연결 상태와 중복 요청만 확인한다. 계정 설정 필요만으로 막지 않으며 기존 조회와 지연 응답을 조정한다.
- Native recovery now retains recover receipts alongside adopt and requests a fresh session observation after verified success, excluding older replies. Existing configuration controls consume it. Rejections keep Runner codes, diagnostics and remedies. No terminal output filtering or automatic resume was added.
- 복구 응답을 보존하고 성공 후 세션을 새로 관측해 기존 설정 화면에 반영한다. 이전 응답은 제외하고 거절 코드, 진단 및 해결 안내를 유지한다. 터미널 출력 필터나 자동 재개는 추가하지 않았다.

## Validation
- Chromium protocol fixtures passed focused sets of 58, 25, 31, 15 and 9, plus 35 of 37 with both setup timeouts passing unchanged alone. Sets overlap. Earlier fixture selection, unsupported-mode retention and suite deadline failures were corrected and rechecked. TypeScript and Vite built with a chunk-size warning.
- Chromium 모의 계약 검사 58건, 25건, 31건, 15건, 9건 묶음이 통과했다. 37건 중 설정 시간 초과 2건도 단독 재실행에서 통과했다. 중복 검사를 포함한다. 초기 탭 선택, 미지원 모드의 근거 보존 및 전체 제한 시간 문제는 수정 후 재확인했다. TypeScript와 Vite 빌드에서 청크 크기 경고가 있었다.
- Rendered tests showed Suspended and Blocked at 00:35 for incomplete Issue Work without an incident, then Running and an advancing clock across different ownership and action revisions. Covered attention, mixed groups, pause, failed group resume, stale updates, tab switching, control loss, late receipts, retirement, idle reuse, close, termination and restart.
- 렌더링 검사에서 이벤트 없는 미완료 Issue는 중지 및 차단 상태로 00:35에 멈췄다. 소유권과 사용자 동작 리비전이 달라도 실행 중으로 전환하고 시간이 증가했다. 사용자 입력, 혼합 그룹, 일시 정지, 그룹 재개 실패, 지연 관측과 응답, 탭 전환, 연결 손실, 종료 및 재시작도 확인했다.
- Task and Issue used exact recovery.recover across modes and interactive Task recovery.adopt with the retained Project. Simulated Codex and Claude sessions displayed Runner’s Codex second, Exact, s2 and high. Occupied, missing, unavailable profile, cancellation, uncertain and retry paths preserved details and applicable references. Workload Management placement, adoption, Reissue and Settlement remained distinct.
- Task와 Issue 간 전환 후 정확한 참조로 복구했고 Task 채택은 저장된 프로젝트와 확인 절차를 사용했다. 모의 Codex 및 Claude 세션에 반환된 Codex second, Exact, s2, high가 표시됐다. 점유, 누락, 계정 불가, 취소, 불확실성 및 재시도 시 진단과 유효 참조를 확인했다. 작업 관리 배치, 채택, 재발행과 정산을 구분했다.
- Direct and Pure Direct share the Direct reference and preserve the returned mode through successor handling. Subagent uses its role reference. Language resumes only the same Product discussion via language.resume. Design and Art use confirmed checkpoint adoption and restore selection alone on ordinary restart. These distinct paths used renderer fixtures.
- Direct와 Pure Direct는 참조를 공유하며 세션 교체 후 반환 모드를 유지한다. Subagent는 역할 참조를, Language는 동일 제품 토론의 language.resume을 사용한다. Design과 Art는 확인 후 체크포인트를 채택하고 일반 재시작에서는 선택만 복원한다. 이 경로들은 모의 렌더러로 검사했다.
- Windows Rust recovery checks passed 29 across runs with desktop-terminal and native-io. Initial locked and featureless builds lacked a lockfile and Tauri permissions. Installed recovery.current passed after waiting for ready. One replacement test exceeded its shared deadline and passed separately. The installed exact lifecycle test requiring a supplied reference was excluded.
- Windows Rust 복구 검사 29건은 재실행을 포함해 통과했다. 초기 잠금 파일 및 Tauri 권한 문제 후 지원 기능으로 빌드했다. 설치된 Runner의 recovery.current는 준비 완료 후 통과했고 세션 교체 제한 시간을 넘은 한 건은 단독 통과했다. 별도 참조가 필요한 설치본 수명 주기 검사는 제외했다.
- Windows desktop with a disposable current Runner and scripted Worker failed validation twice. Both times the same Work showed Suspended and Work interrupted with frozen clocks (01:25, 01:31), Runner’s failure code and remedy. /resume restored Running (01:27, 01:35). A transient unknown without a revision cleared on the next sample. Finalized revision 112 returned to idle and retired Activity. The separate foreground assertion failed when the test window activated. Captures are under temp/native-probe/issue-interruption-vdLlGo.
- Windows 데스크톱에서 임시 최신 Runner와 모의 Worker의 검증 실패를 두 번 재현했다. 동일 작업의 중단 상태, 정지 시간, 오류 코드와 안내를 확인했고 매번 재개 후 실행 중으로 돌아왔다. 리비전 누락 시 잠시 불명이었고 다음 관측에서 해소됐다. 리비전 112 완료 후 유휴로 전환하고 활동이 사라졌다. 테스트 창이 활성화되어 별도 비활성 창 검사는 실패했다.
- Windows Hub with disposable Runner d72e70bc passed issue-tab-detach and issue-sidebar-lifecycle (temp/native-probe/838a5bad-c8de-4d10-b7dd-fb99206da36c). Verified idle, Running, Discussion attention, Running and attention again at revisions 7, 9, 13 and 15 after idle. The older pinned producer had returned an unknown action and failed the same Discussion assertion.
- Windows Hub와 임시 Runner의 분리 및 사이드바 검사가 통과했다. 유휴 후 리비전 7, 9, 13, 15에서 실행, 토론 응답 필요, 실행, 응답 필요를 확인했다. 구 버전 고정 검사에서는 응답 상태가 불명으로 나와 동일 검사가 실패했다.
- The retry checkpoint detached to idle. After switching to Task Run, Recover Last Workload submitted one exact recovery.recover and no recovery.observe. Issue Run returned stopped with Codex, fixture, gpt-5.4-mini, medium and the disposable Project. Runner restart restored the suspension and /status guidance. Hub restart retained a later detached target for manual recovery only. See temp/native-probe/issue-recovery-0SrmDW.
- 재시도 체크포인트 분리 후 유휴로 전환했다. Task Run에서 최근 작업 복구 시 사전 조회 없이 정확한 참조로 한 번 요청했다. Issue Run과 표시 설정이 복원됐고 실행은 멈춰 있었다. Runner 재시작 후 중지 표시와 /status 안내를 확인했다. Hub 재시작 후 분리한 다음 작업은 수동 복구용으로 유지됐다.
- Windows issue-tab-incomplete passed (temp/native-probe/81583e8a-4f0e-4a23-b444-9909f9b9fbbc). A blocked Work Group with lifecycle incomplete survived detach, Task mode, one exact recovery, Runner restart and further detach. Screenshots in temp/native-probe/issue-recovery-mSQeWn show idle after detach, then Suspended, Blocked and /status after recovery and restart. The retry-only seed had no visible root. Earlier fixture attempts retained an unsettled lease, collided on a shared directory or hit Windows executable and build locks. Used a stopped group, separate directories and serial builds.
- Windows 미완료 Issue 검사도 통과했다. 차단된 그룹을 분리하고 Task 모드에서 한 번 복구한 뒤 Runner 재시작과 재분리를 확인했다. 화면에는 분리 후 유휴, 복구와 재시작 후 중지, 차단 및 /status 안내가 나타났다. 재시도 전용 예시에는 최상위 행이 없었다. 초기 임대 미해제, 폴더 중복 및 빌드 잠금 문제는 중지된 그룹, 별도 폴더 및 순차 빌드로 해결했다.
- This exposed a separate deferred Restart after recovery. The rebound issue admission looked live despite suspended activity, absent ownership and matching revision 1980. Allowed immediate process restart only under verified absence for that suspended admission. All 17 Issue restart checks passed after correcting a test that tried to regress the control revision. Live ownership, newer Work and existing reservations remain protected.
- 복구된 issue 접수 기록이 실행 중으로 잘못 해석되어 재시작이 예약되던 문제도 발견했다. 리비전 1980에서 중지 및 실행 소유자 부재를 확인했다. 이 조건에 맞는 접수 기록만 즉시 재시작을 허용했다. 리비전을 역행시키던 테스트를 수정한 후 관련 17건이 통과했다. 실행 중인 소유자, 더 최신 작업과 기존 예약은 보호한다.

## Findings
- No Runner defect was confirmed. Windows tests used disposable projects and profiles without live Provider services. A model setup diagnostic and unavailable account metadata remained visible. Live account, Provider, Project and execution preference changes, real specialist checkpoints, reverse Task recovery, correction exhaustion and failure combinations were not independently verified on desktop. No macOS or Linux host was available. No raw execution envelope or empty review was seen in sampled output. Other Agent content was not exhaustively audited.
- 확인된 Runner 결함은 없다. Windows 임시 프로젝트와 계정은 실제 제공자 서비스에 연결하지 않아 모델 설정 진단과 계정 정보 불가 표시가 남았다. 실계정, 제공자, 프로젝트 및 실행 설정 변경, 실제 전문 역할 체크포인트, 반대 방향 Task 복구, 교정 횟수 소진 및 실패 조합은 데스크톱에서 개별 검증하지 못했다. macOS와 Linux 호스트가 없었다. 확인한 출력에는 내부 실행 데이터나 빈 리뷰가 없었으며 전체 Agent 출력을 전수 검사하지는 않았다.
