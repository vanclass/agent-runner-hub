# Task Report

## Task Info
- Task Number: 914
- Task Title: Verify Issue Run resubmission and forward supported Runner input
- Task Title (KR): Issue Run 재전송 검증과 Runner 지원 입력 전달
- Summary: The original image reached one Discussion after Target selection. Hub now preserves later input during Product confirmation, forwards assigned configuration requests and isolates draft files during Task admission.
- Summary (KR): Target 선택 후 원본 이미지로 Discussion 한 건을 시작했습니다. Product 확인 중 후속 입력과 배정된 Runner의 설정 안내 요청을 전달하고 Task 접수 중에는 별도 초안 파일을 보호합니다.

## Purpose
- Users previously became unable to deliver instructions after submitting an image without an Issue Run Target and subsequently selecting a valid Target. The attachment repair was verified through Task Run, but the original Issue Run sequence remains unverified. Conflicting admission tests also expose potentially obsolete Hub-side blocking assumptions.

## Work
- Rechecked reports 909 and 910. The shared attachment owner already retires confirmed tiles independently of Work. A partial failure returns only unregistered files to the draft. Issue uses the session Target and fresh Task instructions keep their leading Target block. Neither composer rewrites input or retries it automatically.
- 909·910의 첨부 소유권을 확인했습니다. 등록된 타일은 지시 결과와 무관하게 사라지고 미등록 파일만 복구됩니다. Issue는 세션 Target을, 새 Task는 선두 Target 블록을 사용합니다. 문구 변경이나 자동 재전송은 없습니다.
- Single Entry mistook an assigned Runner's configuration guidance for changed ownership. It now forwards the original request. Visible tab reuse still needs fresh eligibility. Assignment tokens, pending-reference isolation, authenticated connection, settings, destination and receipt checks prevent cross-session delivery or ambiguous retries.
- Single Entry가 배정 후 설정 안내를 소유권 변경으로 오인하던 차단을 없앴습니다. 재사용 자격과 배정 토큰, 대기 참조, 인증 연결, 설정, 목적지 및 수신 결과를 확인해 다른 세션으로의 전달과 중복 전송을 막습니다.
- A later refusal could hide an earlier unbound Task admission and expose an independent file to the next submission. RunnerWork now checks all matching attempts on the connection. Design and Art confirmation also silently dropped Enter. Ordinary text and commands now join the tab FIFO. Duplicate Run, changed Product or Advisor checkpoint, missing Language checkpoint, role handoff and foreground input retain their dedicated guards.
- 후속 거절이 접수 중인 Task를 가려 별도 파일이 등록될 수 있어 같은 연결의 접수 기록을 확인합니다. Design·Art 확인 중 무시되던 Enter도 탭 대기열로 전달합니다. 중복 실행, Product·Advisor 확인점 변경, Language 확인점 누락, 역할 인계 및 전용 응답 입력은 계속 구분합니다.
- The native bridge retains the Work blocker and next command. Shared receipts keep separate Work causes, actions, registration details, staged Brief transport errors and local assignment errors. Runner publication suppresses a duplicate Hub card. Only explicit submissions dispatch. Reservations do not veto ordinary tab input.
- 네이티브 브리지는 차단 원인과 다음 명령을 보존합니다. 공통 결과에는 개별 실패 사유, 권장 조치, 등록 상세, Brief 전송 및 배정 오류가 남습니다. Runner가 표시한 사건은 Hub가 중복 표시하지 않습니다. 예약 중에도 명시적인 일반 탭 입력을 전달합니다.
- AgentRunnerHub, Product root `.`, revision `33d5542aa71a5d8b87043ae815bad467eb8fab57`, has no registered web-app-ui purposes or concepts. Consumers include both composers, shared keyboard and attachment flows, Product actions, Quick Settings Target selection, activity and notifications. No shared visual resource changed. Updated runner_terminals.md and native_automation.md. Runner source and admission contracts are unchanged.
- 해당 Product의 web-app-ui에는 등록된 목적이나 콘셉트가 없습니다. 두 입력창과 공통 키보드·첨부 경로, Product 실행, 빠른 설정의 Target 선택, 활동 및 알림을 확인했습니다. 공유 시각 자원과 Runner 소스·접수 규약은 그대로 두고 관련 구현 명세를 갱신했습니다.

## Validation
- Windows native probe `7e237241-52eb-40e8-ba03-e36bd323324c` passed all four isolated Issue cases with desktop Hub, native bridge, Runner `8c616445` and scripted App Server. In `runner-issue-unbound-references`, “Discuss this before choosing a project.” registered one PNG on the unset tab. Runner rejected request 11 with RUNNER_NOT_IDLE, target and /target. No execution or duplicate card appeared. Text and tile cleared.
- Windows 데스크톱 Hub와 네이티브 브리지, 실제 Runner, 제어된 App Server로 격리한 Issue 네 사례가 모두 통과했습니다. 미선택 탭에서 PNG 한 건이 등록되고 요청 11이 Target 미지정으로 거절됐습니다. 실행이나 중복 알림 없이 입력문과 타일이 사라졌습니다.
- On session 1, generation 2, Quick Settings selected Project alpha. Request 18 submitted “Discuss the fixture goal.” unchanged without a block. Discussion ir-1 started at event 12 and committed a response. The one registration ID `32635827bc4247ee8b158e05b208d9c9` matched the sole input bundle and consumption batch, leaving zero pending. No approval, restart or replay occurred.
- 같은 세션의 빠른 설정에서 Project alpha를 선택한 뒤 요청 18이 블록 없는 원문으로 전달됐습니다. 이벤트 12에서 ir-1 Discussion이 시작되고 응답이 확정됐습니다. 등록·입력·소비 ID가 일치했고 대기는 0건이었습니다. 승인, 재시작, 자동 재전송은 없었습니다.
- Without files, requests 10 and 17 produced the same rejection and start with zero registrations. Adding a PNG registered only that new file and request 19 consumed both IDs in order. Ctrl+Enter separately committed one Brief with the original image and started invocation 19 with matching authority. Browser tests for unsent and uncertain invocations confirmed no replay.
- 파일 없이도 요청 10과 17에서 거절 후 시작을 확인했습니다. PNG 추가 시 새 파일만 등록하고 두 ID를 순서대로 한 번 소비했습니다. 별도 Ctrl+Enter 검증에서는 원본 이미지가 담긴 Brief 한 건과 실행 권한이 일치했고 요청 19가 시작됐습니다. 브라우저에서도 실행 실패·불확실 시 재전송이 없었습니다.
- Task evidence is separate. Native `d16aba89-7044-4c2f-b5c2-ecf084b36c00` verified TARGET_REQUIRED, a leading block, matching PNG bytes and empty pending references. In `a9681dc8-aed3-4975-ba99-6089d3c27384`, task-instruction-routing rejected 14, admitted 18 and dispatched 21 then 22 before binding. Both additions received RUNNER_NOT_IDLE with zero starts. Only 18 started at event 13. task-interrupted-recovery recovered the same paused workload with no executions or replay.
- Task는 별도로 선두 블록 필요성과 PNG 원본 일치, 대기 0건을 확인했습니다. 접수 중 21·22번을 순서대로 전달한 뒤 Runner가 각각 거절했습니다. 18번만 이벤트 13에서 시작됐습니다. 중단 복구 사례에서는 동일한 작업이 실행 및 재전송 없이 일시 중단 상태로 복구됐습니다.
- Chromium used simulated transport. The 120-second batch stopped after 42 passes. The remaining 32 passed separately. Focused groups passed 33 routing and isolation, 13 attachment outcomes and 16 Product cases. Final checks passed 10 submission cases and the corrected partial-registration fixture. Coverage included FIFO, invalid commands, reservations, late duplicate suppression, removal, preview, cancellation, uncertain outcomes and independent drafts. TypeScript, five focused probe tests and diff checks passed.
- Chromium 모의 전송 검사에서 제한 시간 전 42건, 분리 실행으로 나머지 32건이 통과했습니다. 경로·격리 33건, 첨부 결과 13건, Product 16건과 최종 전송 10건 및 부분 등록 사례도 통과했습니다. 명령 순서, 잘못된 명령 전달, 예약, 중복 알림, 삭제·미리보기·취소와 불확실한 결과를 확인했습니다. 타입 및 프로브 단위 검사와 변경 형식 검사도 통과했습니다.

## Findings
- Runner reads the same committed Discussion input in two provider turns. The peer recorded the original SHA-256 once for `8f862ea368174746852681cadb4629e5-investigation-selection` and once for the corresponding Discussion ID without the suffix. Runner derives the selection invocation from the same frozen input in issue_run/role_execution.py. Tests now check both identities and exact bytes, with no extra turns carrying images. This proves one Hub delivery and one consumption. No live model was used.
- Discussion 한 건의 고정 입력을 Runner가 조사 대상 선택과 본 대화에서 각각 읽습니다. 제어된 제공자의 두 호출 ID별로 원본 해시가 한 번씩 일치했습니다. Hub 전송과 참조 소비는 각각 한 번이며 실제 모델은 호출하지 않았습니다.
- Old native checks expected two requests, retained submitted text and two dismissible Hub admission notices. The held fixture also stopped servicing input. It now services the normal consumer and verifies four IDs, cleared text, untouched draft.txt, independent recovery text and no such notices. Earlier setup failures were resolved by separating the observer from the input worker and awaiting fixture readiness. The registration fixture now sets details before publishing its receipt.
- 기존 네이티브 검사는 요청 두 건과 제출문 유지, 접수 대기 알림 두 건을 전제했고 고정 장치가 입력 처리까지 멈췄습니다. 실제 소비 경로로 네 요청과 입력 초기화, 별도 파일·복구 초안 보존 및 중복 알림 부재를 확인했습니다. 관찰 함수 충돌과 준비 시점, 모의 등록 상세 게시 순서도 수정했습니다.
