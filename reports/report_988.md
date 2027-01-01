# Task Report

## Task Info
- Task Number: 988
- Task Title: Hub attachment registration and isolated steering
- Task Title (KR): Hub 첨부 등록 및 충돌 편집 입력 분리
- Summary: Added registration without Work, file and folder pickers, scoped requests and pending confirmation feedback. Live verification remains partial.
- Summary (KR): 작업 제출 없는 첨부 등록, 파일·폴더 선택, 충돌 편집 대상 전달, 확인 대기 표시를 추가했습니다. 실제 환경 검증은 일부만 완료했습니다.

## Purpose
Resolve the reported inability to register and provide files while Runner work is in progress.
Allow users to provide images and ordinary files wherever the Runner supports steering.
Preserve the Hub's role as a reliable connection between users and the Runner, including steering, scheduled input, FIFO delivery and commands.
Align the Hub with the current Runner implementation following the Codex and Claude active steering changes.
Eliminate inconsistent destination selection, unnecessary Hub restrictions and misleading delivery feedback.

## Work
- The reported active-file problem included two confirmed Hub gaps. The tab staged files until instruction submission and the ordinary composers did not expose their picker. The desktop observation discarded active input flags and scoped Direct. Both native request enums refused the destination. A conflict edit could display caller content and could not register against its private generation.
- 탭은 지시문 전송 전까지 파일을 임시 보관했고 일반 입력창에는 선택 버튼이 없었습니다. 네이티브 관찰에서 입력 가능 정보와 충돌 편집 대상이 누락됐으며 요청 형식도 해당 대상을 거부했습니다.
- Runner reports 7656, 7659 and 7661 describe successive contracts. Current lifecycle projection, session_controller.py, scoped_direct.py, Files availability, local_control transport and Work, input_delivery.py and Claude steering supersede the earlier unsupported cases. Runner owns eligibility and FIFO. No Runner changes.
- RunnerTabSubmission separates caller and edit selections, histories and text by the three observed IDs. RunnerAttachments keeps the lease on that destination. Register, list, remove and submit carry the tuple on the authenticated caller connection. A missing tuple blocks scoped input. Changed scope refreshes observation without replay. A tab can register staged files alone. Single Entry needs an assigned fresh destination. Serial registration preserves order and interactive ownership.
- 인증된 호출 세션을 유지하고 편집 대상의 세 ID별로 초안과 첨부를 분리했습니다. 대상 변경 시 다시 조회하며 자동 재전송하지 않습니다. 순서와 대화형 선택을 위해 등록은 직렬 처리합니다.
- Work status and observation use the original request and observation IDs. Dispatch reserves work. Input delivery uses the message and execution IDs, reference evidence, outcome and terminal flag. Submission only and acknowledgement await confirmation when required. Neither proves model access or completion. The Hub log shares this decision. Client diagnostics retain operations and original details. Runner-published failures remain with Runner.
- 등록, 요청 접수, 전달 대기, 전달 확인, 모델 사용 및 실행 종료를 구분했습니다. Runner가 게시한 오류는 중복 출력하지 않습니다.

### Execution matrix / 실행 경로

| Surface and stage / 대상 및 단계 | Registration and steering / 등록 및 전달 | Deferred input and commands / 예약 및 명령 |
| --- | --- | --- |
| Task Main, automatic continuation, resume, restart recovery, repair including repeats and resumed repair, delegated return, eligible user relay | Codex and Claude use active text and Files evidence for text, images and ordinary files. Ordered IDs or explicit empty selection. | Runner decides immediate, scheduled, FIFO or rejection per owner. |
| Direct and Pure Direct, first, later, resumed or recovered turn | Same providers and selection contract. Fresh tab can include unclaimed pending references. | Current generation owns live or successor delivery. |
| Task and Issue conflict edits | Scoped Direct on either provider. Only the scoped selection. | Follow scoped command availability, including interrupt and Files. Never fall back to the caller. |
| Preparation, admission, suspension, waiting, repair boundaries, completion | No live eligibility inferred. Authenticated registration and Work evaluated separately. | Preserve foreground replies, deferred input and raw commands, including malformed commands. |
| Issue outside edits, Subagent, Design, Art, Language | Omit reference_ids. Follow Files and mode-specific Brief, typed Run, dialogue or checkpoint contracts. | No additional live steering authority. |
| Single Entry, connected and retained tabs | Pick, drop or paste PNG. Single Entry checks assignment inventory. Tab registration needs a connected reference API. | Existing FIFO and pending tickets survive applicable handoff without replay. |

- Updated docs/implementation_specs/runner_terminals.md via the existing IMPLEMENTATION_SPEC_INDEX.md route for instructionRoute, runnerWork, referenceSelection and the desktop adapter. RunnerTypedRun, RunnerCommands and RunnerWorkloadDelivery keep typed invocation, command and recovery ownership. No new protocol or queue.
- 기존 터미널 명세와 테스트를 수정했습니다. 별도 전송 규약이나 큐는 추가하지 않았습니다.

## Validation
- Before correction the Chromium conflict fixture showed “caller draft” in the editor. Rust rejected Work with “unknown field scoped_destination”. After correction the Task fixture sent /editor/한 글.txt as 00000000000000000000000000000001 to editor/generation/execution, then restored the caller draft and /caller/keep.txt. The Issue fixture blocked a null destination, separated old and new generations, restored the old draft and forwarded malformed /run as a raw command. Queued commands check scope again. Typed Run cannot target the caller from an edit.
- Controlled Rust tests passed 26/26 for Work and references. Authentication kept the outer identity. The inner edit/g/run tuple survived list, registration of 한 글.png, removal and Work with IDs b×32 then a×32. Observation preserved separate capability flags. Cargo used offline desktop-terminal and native-io features after missing lockfile and unconfigured permission errors.
- 브라우저 모의 세션에서 편집 대상이 호출 초안을 표시하는 문제와 네이티브 역직렬화 오류를 재현했습니다. 수정 후 대상별 초안 복원과 요청 순서, 잘못된 명령 전달을 확인했습니다. 실제 충돌 세션 증거와는 구별합니다.
- The Windows installed clipboard acceptance test passed PNG staging, registration at request 4 (0fccaeaa92a347baa439f2f43fd4c9ef), removal at 6, list absence, rejection and two-session cleanup. This checked registration independently of model input.
- The first live Codex rerun stalled after list 35 and registration 53 despite both active flags. The observer consumed the first receipt before the registration waiter. Restricting observer recovery to unknown outcomes fixed serial registration. Claude setup initially timed out selecting the provider. The probe now selects it before Pure Direct.
- Windows x64 background WebDriver, installed Runner, saved Pure Direct root, synthetic read-only instructions. Active manifests listed Codex app-server 0.180.0, Claude Code 2.1.358 and Claude SDK 0.2.185 with bundled CLI 2.1.328. Versions are manifest evidence. Native probe 1441996c-b1e0-4eb4-aa34-f9f538decc56 passed both cases and released resources.
- Each visible Hub session staged a file twice, removed one, pasted a blue PNG, registered both with the button while Work count stayed at one, then sent one instruction. Runner returned terminal succeeded input delivery with confirmed turn, original execution and ordered IDs. Both terminals returned blue followed by the random file value. This establishes representative content access. No assertion on overall execution completion.
- Final rebuilt desktop probe afc62cdb-7851-4c8e-a140-579ae595cf14 repeated both successes with message identity, uncertainty and outcome checks. Both sessions released resources. Session-local evidence follows.
- Codex execution 21935c4c41fb43baac3af4ccfb25a878, turn 01a2d06e-e562-7bc3-a552-30b7e5ad7efe, message 6fbfd86ffb1f4069a65d179ab32ad128, request 70 / api:70, references 61de212b5be44d839cacc39b83650660 then 611eec9fbcf742779db55cec9e7d1aae.
- Claude execution 3f62fe08d1d34dacb08661143ddfc59e, turn 3a7b8de2-0bae-4600-a6fe-fa0b444cf76b, message a5414c038655420986be513e2e739ed4, request 89 / api:89, references b4a5cba2d19240c48abddf7eb4a1fd2f then ed3f2acbb6cf48e5afe0551effcef18f.
- Windows 실환경에서 첫 등록 응답을 관찰자가 먼저 소모하던 문제를 수정했습니다. Codex와 Claude 모두 실행 중 첨부 두 건을 별도 등록하고 한 번 전송했습니다. 원래 실행의 전달 확인과 이미지 색상 및 임의 파일 값 응답을 확인했습니다. 전체 실행 종료는 판정하지 않았습니다.
- Chromium with simulated transport covered routing, confirmation pending after submission or acknowledgement, repeated input, FIFO, registration failures, stale scope refresh, restored tabs, picker, drop and paste. The extended four-file run passed 165/167 after the initial timeout. Corrected an obsolete layout assertion and enabled the log fixture for the distinct “Hub log storage unavailable” warning. Both passed focused reruns, as did delayed two-file registration. No full four-file rerun after these changes.
- The slash command and routing run passed 119/121. A development reload coincided with zero recorded commands in two Single Entry /brief cases. The final focused Chromium run passed 10/10 including both cases, successful Task and Issue scoped submissions, confirmation transitions and exact Task, Direct and Pure Direct input. Crossed reference order logged unknown before correction on a later event. TypeScript noEmit passed.
- 명령 및 라우팅 검사 중 개발 서버 새로고침과 겹친 두 실패는 재검사에서 통과했습니다. 역순 참조의 전달 판정을 보류하는 경우 등 최종 집중 검사 10건과 타입 검사가 통과했습니다.
- Catalog comparison found the same 63 diagnostics on the original and current catalogs. Localized edits preserved original encoding. Removed a trailing LF introduced by patching image_acceptance.rs after byte comparison.
- Coverage limits apply to the matrix above. Task variants, delegated and relay stages, resume, repair, recovery, isolated edits and remaining modes rely on source tracing and shared controlled cases. Live macOS, Linux, actual conflict edits, physical picker gestures, every interruption and each provider-stage combination were not exercised. A parked edit is recoverable only under its exact identity.
- Raw /files in an edit merits Runner review. local_control/transport.py accepts scoped_destination only on structured reference operations and work.submit. interactive/session_controller.py routes bare /files to scoped_direct.dispatch, which requires the tuple. Source observation only, no confirmed Runner defect. Hub uses structured requests for attachments.
- 제어된 테스트와 소스 검토를 실제 세션 검증과 구분했습니다. macOS·Linux, 실제 충돌 편집, 모든 재개·복구 단계 및 권한 조합은 실환경 미검증입니다. 기존 번역 검사 오류 63건은 동일하며 Runner 소유 결함으로 확정한 항목은 없습니다.
