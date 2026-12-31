# Task Report

## Task Info
- Task Number: 984
- Task Title: Attachment steering and submission recovery in Hub
- Task Title (KR): Runner 작업 중 첨부 입력과 제출 결과 처리
- Summary: Hub preserves ordered attachment IDs with the original draft and separates Runner admission, delivery confirmation and diagnostic ownership.
- Summary (KR): Hub에서 초안별 첨부 ID와 원문을 보존하고 Runner의 접수·전달 확인과 진단 표시 책임을 구분했습니다.

## Purpose
Users must be able to register files and provide screenshots and ordinary files through steering while Runner is working.
Hub currently excludes attachments from follow-up submissions and does not carry the latest Runner reference selection contract through its frontend and native transport.
Hub must preserve the connection between users and Runner. Runner owns input admission, rejection, reservation and FIFO semantics.

## Work
- Traced Runner-tab and Single Entry editing, drop, folder, paste, removal, command and foreground paths through instructionRoute, RunnerTabSubmission, singleEntry, runnerSubmission, runnerWork, Tauri control and Work observations. Compared Runner session/local_control/work.py, lifecycle.py and reference registration/selection with the installed runtime. Runner was unchanged.
- 두 작성기의 드롭·폴더·붙여넣기·제거부터 명령, 전경 응답, Tauri 전송과 관찰까지 추적하고 설치된 Runner 계약을 대조했습니다. Runner는 수정하지 않았습니다.
- Removed follow-up exclusion, empty selection substitution, staging count limits and projected admission vetoes. Preserved authenticated session, destination, generation, role, product checkpoint, foreground, duplicate and uncertain delivery guards. Single Entry still assigns an independent destination. Ordinary commands leave staged files alone.
- 후속 입력 배제, 빈 선택 대체, 임의 개수 제한과 예상 접수 차단을 제거했습니다. 세션·대상·세대·역할·제품 체크포인트·전경 응답·중복 및 불확실한 전송 보호는 유지했습니다. 일반 명령은 첨부를 남기며 Single Entry는 독립 대상을 배정합니다.
- referenceSelection and RunnerAttachments bind IDs to draft items, stage PNGs, serialize registrations and use existing inventory/removal. Work v1 sends ordered reference_ids or [] for Task, Direct and Pure Direct only. Fresh and suspended submissions include unclaimed pending IDs. Other modes omit the field. The existing FIFO advances at dispatch and tracks status/observation separately.
- 초안 항목별로 ID를 보관하고 PNG 준비 후 순차 등록합니다. 세 모드만 순서가 있는 ID 또는 빈 배열을 전송합니다. 신규·중단 입력은 다른 초안 소유가 아닌 기존 대기 항목을 포함합니다. 기존 FIFO와 상태·관찰 추적을 유지했습니다.
- Updated docs/implementation_specs/runner_terminals.md. Applied AgentRunnerHub project policy on Runner information retrieval. Reused control receipts and on-demand inventories without new polling. Client diagnostics preserve available operation, path, code, details, next action and delivery evidence with credential masking. Runner-published and silent results suppress duplicate notifications.
- 구현 명세를 갱신하고 프로젝트의 Runner 정보 조회 정책에 따라 기존 영수증과 필요 시 목록을 사용했습니다. 민감 정보 마스킹을 유지하면서 원인·경로·조치·전달 근거를 표시하고 Runner 게시 및 무표시 결과는 중복 알림을 막았습니다.

## Validation
- Before the fix, the controlled Runner-tab preparing-Task case showed a drop tile but issued zero registrations and sent text alone. Afterward Task preparation, active and paused cases registered and submitted IDs. A changed owner stopped dispatch. No independent Windows shell drop failure was established.
- 수정 전 준비 중인 Task에서 드롭 타일은 보였지만 등록 요청 없이 텍스트만 전송됐습니다. 수정 후 준비·실행·중단 입력은 ID를 전달했고 소유자가 바뀌면 전송을 중단했습니다. Windows 셸 드롭 자체의 결함은 확인되지 않았습니다.
- Windows x64 Tauri WebDriver attachment-steering passed against installed Runner and live Pure Direct Codex. The mounted composer staged two entries, removed one and pasted a blue PNG. Runner registered the text file then the PNG. Submission 60 / api:60 progressed from uncertain to delivered pending confirmation to confirmed. The original execution 0253afa3b0924e0ca0fb2fa387da8ca0 and turn 01a2cd59-f74f-7c73-b372-c3c2c2963b5c returned “blue 654f1637”, matching both controlled contents. One direct_turn_submitted, no predecessor or successor.
- Windows 실제 Hub와 Runner에서 Pure Direct Codex 실행 중 두 항목 중 하나를 제거하고 PNG를 붙여넣었습니다. 텍스트 파일과 PNG 순서로 등록되어 접수·확인 대기를 거쳐 전달이 확정됐습니다. 위 단일 턴에서 색상과 임의 파일 내용을 정확히 답했습니다.
- Evidence in temp/native-probe/4760df51-9167-4e62-b5ad-5325b1042922/attachment-steering/evidence.json and Runner direct-run cdd1b88c83c8fc988090702de3bcdc8e generation c838307c2a61481a943968880ea03868 timeline.jsonl and terminal_history.txt. Ordered IDs 212aca2e579e4d448e42aa86af562fc2 and d218998022ee4d20947724252514f434 matched the receipt. The first probe missed the start and ended without steering. A concurrent rebuild met a locked executable. Corrected observation and reran after shutdown.
- 위 증거에서 등록 ID와 최종 전달 ID가 순서까지 일치했습니다. 첫 검사는 시작을 감지하지 못했고 재빌드 중 파일 잠금이 발생했습니다. 관찰 경로를 고쳐 종료 후 재검증했습니다.
- npm build passed with Vite chunk warning. Focused Rust Work and reference tests passed 38 cases including authenticated JSON, empty/omitted selection and diagnostic decoding. Controlled Chromium covered both composers, identical multiline instructions, reversed same-name paths, commands, reservations, FIFO, rejection, partial retry, disconnection, delayed settlement and presentation disposition.
- 빌드 성공(청크 크기 경고), Rust 직렬화·진단 등 38건 통과. Chromium에서 두 작성기, 동일한 여러 줄 원문, 동명 파일 경로 역순, 명령·예약·FIFO·거절·부분 재시도·연결 단절·지연 정산·진단 표시를 검사했습니다.
- Partial failure preserved registered IDs and retried only failed candidates. Pre-admission rejection retained the owning draft, with newer edits left intact. Uncertain submissions were not replayed. A lost registration acknowledgement with a unique receipt recovered the ID. Ambiguous inventory alone did not establish identity or authorize resending. A separate test verified a later text-only draft sent [] while an uncertain file was parked.
- 부분 실패 시 등록 ID를 유지하며 실패 항목만 재시도했고 거절된 초안과 새 편집을 분리했습니다. 불확실한 제출은 자동 재전송하지 않았습니다. 등록 응답 유실 시 고유 영수증이 있으면 복구했고 목록만으로 추정하지 않았습니다. 별도 텍스트 입력은 미확정 파일을 가져가지 않았습니다.
- Six Chromium suites initially passed 230 of 233. Two obsolete rejection expectations were corrected and a navigation interruption cleared on rerun. Overlapping reruns passed 28, 30 and 30 cases plus focused acknowledgement and work-page checks. Task and Direct mixed selections used the shared transport fixture. Steering retained one page. Single Entry reservation release, ordered sends and stale cleanup passed. git diff --check passed.
- 브라우저 6개 묶음에서 233건 중 230건 통과 후 이전 거절 기대값 2건을 수정하고 화면 재탐색 1건을 재검사했습니다. 중복 범위 포함 28·30·30건과 개별 응답 유실 및 로그 페이지 검사가 통과했습니다. Task·Direct 혼합 선택, 기존 페이지 유지, 예약 해제와 순서 보존을 확인했습니다.

## Findings
- Desktop evidence used a hidden Windows Hub, mounted file selection and a DOM paste event through native PNG staging. Physical Explorer drag, system clipboard, visible foreground rendering and macOS remain unverified. The foreground fixture compares frontend bytes to committed HEAD (tests/native/foreground/source.mjs), which excludes these uncommitted TaskRun changes. OS gesture acceptance remains open.
- Windows 백그라운드 Hub의 파일 선택과 DOM 붙여넣기 및 네이티브 PNG 준비를 확인했습니다. 전경 도구는 커밋된 HEAD와 바이트 일치를 요구해 현재 변경본으로 실제 탐색기 드래그·시스템 클립보드·전경 렌더링을 확인하지 못했습니다. macOS도 미검증입니다.
- Live content verification covers Pure Direct only. Task and Direct used shared-path tests. Same-name reversal used distinct paths and IDs without a live same-name byte comparison. Failure and duplicate-presentation cases were controlled. No independent live packet capture was used. The last cross-draft uncertainty guard was built and browser-tested after the successful desktop probe. Ambiguous receipts remain unresolved pending authoritative evidence.
- 실제 파일 내용 소비는 Pure Direct에서 확인했고 Task와 Direct는 공유 경로로 검증했습니다. 동명 역순은 별도 경로와 ID로 검사했으며 실제 동명 파일의 바이트 비교, 실환경 오류 중복 표시와 별도 패킷 캡처는 하지 않았습니다. 마지막 미확정 초안 격리는 데스크톱 검사 이후 빌드와 브라우저로 검증했습니다. 귀속을 확인할 수 없는 등록은 미확정으로 유지됩니다.
- Read recovery / 조회 복구 — Get-Content initially received a null Path for normal_task_policy_router_rules.md. Reading D:/Codex/agent-workspace/.agent/policies/routing/normal_task_policy_router_rules.md succeeded. rg on tests/native/webdriver/*attachment*.mjs returned Windows 123 (invalid name), corrected with -g. rg on runs/sessions/*/session.lock returned Windows 33 (locked). Used fixture-specific history instead. 필수 정책은 모두 읽었으며 잠금 파일 대신 검증 세션 기록을 사용했습니다.
