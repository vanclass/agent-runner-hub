# Task Report

## Task Info
- Task Number: 979
- Task Title: Keep long instructions visible after the Runner composer collapses
- Task Title (KR): Runner 입력창 축소 후 긴 지시문 끝부분 표시 유지
- Summary: Windows Runner tabs now fit the expanded terminal before dispatching an instruction. In Chromium the last line moved from row 2 to row 30 of 31.
- Summary (KR): Windows Runner 탭에서 지시문을 보내기 전에 확장된 터미널 크기를 적용하도록 수정했다. Chromium에서 마지막 줄이 전체 31행 중 2행에서 30행으로 이동했다.

## Purpose
Submitting a long instruction can intermittently push the entire instruction above the visible terminal area. Work preparation then starts near the top of an otherwise empty viewport, although scrolling upward reveals the original instruction.
Preserve continuous terminal output placement across composer collapse and terminal resizing.

## Work
- The shared composer left three log rows during editing. Clearing the draft expanded the host, but delivery could beat the scheduled fit. Xterm parsed the echo at the old height. ConPTY growth kept the earlier lines in scrollback and added empty rows below the cursor. A plain CRLF echo reproduced the displacement without a clear or cursor jump.
- 긴 지시문을 편집할 때 로그는 3행까지 줄어든다. 초안을 비운 뒤 예약된 크기 조정보다 전송이 빨라지면 xterm이 기존 높이에서 지시문을 처리했다. ConPTY 설정에 따라 이전 행은 스크롤 기록에 남고 커서 아래에 빈 행이 생겼다. 화면 지우기나 커서 이동 명령 없이도 재현했다.
- `RunnerTabSubmission.ts` now waits after checkpointing and rechecks delivery ownership. `RunnerSession.ts` connects it to `runnerGeometry.ts`, which joins an active Windows fit and applies measured growth through the existing ordered transition. Only submission resumes following. PTY bytes, page rotation, detached parsing and Task 977 history retrieval and retention are unchanged.
- 전송 전 저장을 마치면 Windows에서 진행 중인 크기 조정을 기다리고 실제로 늘어난 높이를 기존 절차로 적용한 뒤 전송 권한을 다시 확인한다. 최신 위치로 이동하는 동작은 제출 시 한 번만 유지했다. PTY 원문, 페이지 전환, 비활성 탭 출력 및 Task 977의 이력 조회와 보존 처리는 변경하지 않았다.
- Checked AgentRunnerHub `PROJECT_POLICY_INDEX.md` and applied `runner_information_retrieval_policy.md`. Updated `docs/implementation_specs/runner_terminals.md` for the submission handoff. The existing `IMPLEMENTATION_SPEC_INDEX.md` routes to the same owners and tests.
- 프로젝트 정책에 따라 기존 크기 조정 요청을 재사용했다. 입력 전송 순서를 기존 터미널 명세에 반영했고 색인의 경로는 그대로 유지했다.

## Validation
- Both isolated, nonactivating Windows Hub probes passed with the installed Runner in Pure Direct mode (native evidence `beffceb7-7793-4c1b-b43f-898f1747ffd3`). Visible WebView rows first showed the multiline ending at 21/23 and wrapped ending at 23/25. Both then showed the tail at 19 and the next output at 22/23 with viewportY equal to baseY. Each full buffer and canonical stream contained the complete instruction once. Both replies rendered and both fixtures released resources.
- 격리된 Windows Hub에서 실제 Runner의 Pure Direct 모드로 두 검사가 통과했다. 화면에 처음 보인 마지막 줄은 여러 줄 입력이 23행 중 21행, 자동 줄바꿈이 25행 중 23행이었다. 준비 출력 시 두 경우 모두 마지막 줄은 19행, 다음 출력은 23행 중 22행이었다. 스크롤은 하단에 있었고 전체 버퍼와 원본 스트림에 각각 지시문이 한 번씩 남았다. 답변 표시와 자원 해제도 확인했다.
- The native baseline stopped at unbound Task Run startup. Subsequent setup attempts failed on the wrong readiness field and a premature root selection. The probe now confirms the tab mode before using the saved root. Earlier runs also checked startup text after work-page rotation and xterm visibility after mixed output took over. Corrected those checks at their actual boundaries and reran both cases. Only Chromium establishes the before/after comparison. No history timeout or restoration diagnosis was attempted.
- 수정 전 네이티브 검사는 대상 미지정 Task Run에서 중단됐다. 이후 준비 상태 필드와 경로 선택 순서를 바로잡았다. 시작 로그는 페이지 교체 전 크기 확장 시점에, 최종 답변은 실제 표시 중인 혼합 출력 화면에서 검사하도록 수정하고 재실행했다. 수정 전후 비교는 Chromium에서만 확인했다. 별도 이력 조회 시간 초과와 복원 문제는 조사하지 않았다.
- In `tests/e2e/log-viewport.spec.mjs`, early multiline and wrapped echoes failed before the fix. In the rendered 31-row grid the tail stayed on row 2 and preparation began on row 4. A delayed echo passed. After the fix the tail appeared on row 30, then advanced to row 27 with preparation on row 29, preserving the intentional blank line. All positions are one-based.
- 수정 전에는 여러 줄 입력과 자동 줄바꿈 입력 모두 먼저 도착한 출력이 31행 중 2행에서 끝나고 준비 문구가 4행에서 시작했다. 확장 후 도착한 경우는 정상이다. 수정 후 마지막 줄은 30행에 표시됐고 후속 출력이 오면 27행으로 올라가 한 줄을 비운 뒤 29행부터 준비 문구가 이어졌다.
- All 15 focused Chromium cases passed across log viewport, PTY viewport and activity resizing. The four Windows submission cases passed after adding batched preparation. Checks included Enter, Send, short input, composer limits, manual scrolling, continued output, resizing, selection, page navigation and tab return. Chromium used a simulated native transport with real xterm DOM rows.
- Chromium 집중 검사 15건이 통과했고 준비 문구를 한 번에 받는 경우를 추가한 뒤 Windows 전송 검사 4건도 통과했다. 모의 전송과 실제 xterm 표시 행으로 Enter와 전송 버튼, 짧은 입력, 입력창 높이 제한, 수동 스크롤, 후속 출력, 창 크기 변경, 선택, 페이지 이동 및 탭 복귀를 확인했다.
- The task files contained only the name `image(20261231-095250).webp`. Direct comparison was unavailable. The pre-fix Chromium screenshot showed the empty lower viewport. The local policy lookup initially passed a null Path to Get-Content for `D:/Codex/agent-workspace/.agent/policies/routing/normal_task_policy_router_rules.md`. Reading its canonical path succeeded.
- 제보 이미지는 파일명만 있어 직접 대조할 수 없었다. 수정 전 Chromium 캡처에서 화면 하단의 빈 영역을 확인했다. 정책 경로 조회에서 빈 경로 오류가 발생해 정식 경로로 읽었다.
