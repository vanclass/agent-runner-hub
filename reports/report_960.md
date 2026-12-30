# Task Report

## Task Info
- Task Number: 960
- Task Title: Preserve Quick Settings across Runner restarts
- Task Title (KR): Runner 재시작 시 빠른 설정 유지
- Summary: Individual restart, bulk restart and manual Start now share duplication's selection checks. Windows verified individual and bulk restoration. Chromium verified submission blocking and partial failure feedback.
- Summary (KR): 재시작과 수동 시작에 탭 복제의 설정 확인 절차를 적용했다. Windows에서 개별 및 일괄 복원을, Chromium에서 제출 차단과 부분 실패 안내를 확인했다.

## Purpose
- Restarting a Runner tab currently loses its configured working environment even though tab duplication and manual stop/start already support substantial selection preservation. Users should be able to restart a Runner without repeatedly configuring the same tab.

## Work
- Restart copied saved defaults, omitted observed settings and Target, and only scheduled restoration for a stopped tab. Authenticated process startup could therefore finish with the new defaults. RunnerReplacement now captures before close, waits for authenticated startup and releases the successor's assignment after verification. RunnerSessions retains swap and registration. RunnerRestarts still admits tabs independently.
- 재시작은 저장된 기본값만 복사하고 중지된 탭에만 복원을 예약해 새 프로세스의 기본 설정이 남았다. 이제 종료 전 탭별로 설정을 복사하고 인증 및 적용 결과 확인까지 시작 상태를 표시하며 제출을 막는다.
- RunnerSelectionCopy shares capture and ordered application across restart, Start and duplication. Provider and Account precede Model, Reasoning and Service Tier. Run Mode precedes the applicable Target or Root. Matching values skip writes. HubSelections owns explicit requests, including empty Root. providerChoices preserves per-provider null intent. Live Runner state supplies missing values. Drafts and reservations stay separate.
- 수동 중지는 기존 중지 레코드를 사용하고 복제는 새 탭에 요청을 저장한다. 일반 재시작은 메모리에서만 설정을 전달한다. RunnerConfigRestoration은 초기 실행 시 Target을 제외한 요청을 담당하며 작업 복구와 모드 초기화는 기존 담당 코드가 처리한다.
- Updated the existing runner_session_config.md restoration section and IMPLEMENTATION_SPEC_INDEX.md route to quick-settings-restart.spec.mjs. Applied AgentRunnerHub PROJECT_POLICY_INDEX.md and runner_information_retrieval_policy.md. The shared path uses authenticated memory and existing operation readback without polling or a new persistence layer.

## Validation
- Chromium with simulated transport reproduced the individual failure before the fix. Quick Settings reverted from second / s2 / Issue Run / Exact to first / m0 / Task Run / Workspace. Afterward the replacement matched the source settings, displayed s2, Issue Run and Exact, retained the draft and issued no work or command. Bulk fixtures kept Project Exact and unset separate and restored Direct /fixture/selected and Pure Direct empty Root independently.
- 모의 Runner로 기존 설정 손실을 재현하고 수정 후 화면과 교체 세션의 값이 일치함을 확인했다. Claude 전환 후 적용 응답을 보류한 동안 시작 상태에서 제출이 차단됐다. Latest 거부 시 모드와 프로젝트는 복원됐고 Target 확인 실패 시 재시도하지 않았다. 계획 도중 탭을 닫으면 늦은 응답으로 적용되지 않았다.
- TypeScript/Vite build passed with a chunk-size warning. Focused Chromium runs passed 32, 27, 16 and 5 cases respectively, with overlap. These covered saved Latest intent, cold Target exclusion, manual Start, duplication, mode initialization, retained recovery, failure and revocation. The earlier broad run reached its 120-second limit with 120 passed, one failed and 107 unrun. Focused reruns cover the affected contracts, not all omitted cases. No startup latency comparison was made.
- The disconnected-live-tab check failed again in isolation with other focused tests (23 passed). RunnerControl.activityCurrent requires ready, so the untouched disconnected path projects unknown while the test expects idle. The test stops before its final exit check. npm run test:i18n failed on 45 unused keys. Running the catalog checker against HEAD inputs and edited inputs returned identical diagnostics. Neither discrepancy involves a restoration operation.
- 연결 해제 상태의 기존 테스트는 유휴 상태를 기대하지만 실제로는 상태 미상으로 표시되어 실패했다. 번역 검사도 원본과 동일한 미사용 키 45개로 실패했다. 두 동작은 이번 설정 복원 범위 밖이라 변경하지 않았다.
- Windows runner-tab-menu passed with the installed Runner. It confirmed a non-default mode before and after individual restart through authenticated observation and the Hub field, retained help and unsent text, and verified Project and mode on duplication. The owned process settled. Evidence is under native-probe invocation 9d07c17f-8bf4-4b3e-b0d9-cb482da6caed.
- Windows background-workspace failed twice before comparing selections. Its panel check assumes a staged attachment keeps one Runner pending. Diagnostic rerun dde48700-691b-4df8-a8c0-a963fb7b0caf found the panel gone. RunnerRestarts uses live execution ownership for deferral. Three focused restart checks passed, including both tabs restarting and the attachment staying staged. This leaves the probe's remaining panel and reload sequence unverified.
- Windows 실제 Runner의 개별 재시작에서 인증된 모드와 화면 선택이 일치했고 미제출 문구도 유지됐다. background-workspace 검사는 첨부 파일이 있는 탭이 대기 상태에 남는다는 전제 때문에 두 번 실패했다. 모의 검사에서는 두 탭 모두 재시작되고 첨부 파일은 유지됐다.

- Two extended Windows runs reported an unconfirmed standby. In 3ff104c9-ffcf-4c39-87bd-4fc2262b9444 both visible tabs already matched. The final runner-tab-menu probe waited for the pool's spare-prepared event, checked visible failures separately and recorded the aggregate. Invocation ad2a9b89-0cdd-4549-b68d-669aa4c17da2 passed with no aggregate failures, no pending item and resources released. Authenticated mode, Target, Provider, Account, model intent and next tier matched each tab's source. The visible fields showed Issue Run and Task Run with AgentRunnerHub on both tabs. Standby behavior before preparation remains outside the visible-tab change.
- 실제 일괄 재시작에서 대기 Runner의 미확인 결과가 두 차례 발생했다. 준비 완료 이벤트를 확인한 최종 검사에서는 전체 실패와 대기가 없었고 두 탭의 설정이 각 원본과 일치했다. 화면에서도 AgentRunnerHub 프로젝트와 서로 다른 Issue Run 및 Task Run을 확인했다. Direct 경로, 다른 계정 및 거부 상황은 모의 전송으로 검증했다.
- No command, discussion, consent or work replay stage was added. Native help history and unsent text survived. Fixture requests covered no command or work replay. No live discussion or confirmation was submitted. Structural review confirmed the shared application path uses the existing Quick Config checks. The former manual Target branch in startup was removed. No controller or persistence wrapper was added.

## Findings
- The standard configuration request can select a Project by Target ID. In productRun.ts a Product binding additionally requires a separate subject command and observed product identity. Language uses its own entry. The shared path cannot infer Product, domain, concept or operation from a Project ID. It also cannot silently release an already bound Target because Runner requires interactive /clear.
- 표준 설정만으로는 프로젝트 내부의 Product나 도메인, 개념, 작업을 확정할 수 없다. 기존 모드 초기화가 담당하는 명령 및 확인 절차는 유지했다. 연결된 Target 해제에도 사용자 상호작용이 필요하다.
