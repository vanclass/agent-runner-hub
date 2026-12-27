# Task Report

## Task Info
- Task Number: 910
- Task Title: Separate Runner attachment registration from instruction delivery
- Task Title (KR): Runner 첨부 등록과 지시 전송 분리
- Summary: Both composers now release registered tiles immediately. A rejected instruction leaves its references on the same Runner for the next applicable submission.
- Summary (KR): 두 입력창 모두 등록이 끝난 타일을 즉시 해제합니다. 지시가 거절돼도 참조는 해당 Runner에 남아 다음 유효한 지시에 사용됩니다.

## Purpose
- A successfully registered image can remain in the composer after instruction rejection and subsequently be classified as another pending reference, preventing ordinary resubmission even after the missing Target is supplied. Redundant attachment diagnostics and manual recovery controls also obstruct the composer.

## Work
- After TARGET_REQUIRED, settlement returned a registered candidate with retryRequired. The next takeDraft skipped it, so stableInventory counted the same ID as otherPending. The reviewedOthers mismatch triggered reviewOthers. Both paths now retire each matching receipt, release its local preview and keep confirmed references out of draft recovery. Removed review, removal requests, repeated list samples and post-registration comparisons.
- TARGET_REQUIRED 정산 시 등록된 항목이 retryRequired 상태로 돌아와 다음 초안에서 빠졌고, 같은 ID가 다른 대기 참조로 분류돼 전송이 막혔습니다. 두 경로에서 등록 즉시 로컬 자료를 해제하고 재확인, 삭제 요청, 반복 목록 조회와 등록 후 비교를 제거했습니다.
- Registration stays ordered under a lease. Session, connection, request, receipt ID and destination checks prevent cross-delivery. One inventory total protects Single Entry allocation, resolves uncertainty or selects Art Run discussion. Confirmed failures remain recoverable. Cancellation stops delivery. A count cannot identify an uncertain file. The ambiguous attempt stops without replay, and a late receipt can retire only its own item.
- 등록 순서와 세션, 연결, 요청, 참조 ID, 전송 대상을 확인합니다. 단일 목록 조회는 Single Entry 배정 격리, 불확실한 결과 처리, Art Run 경로 선택에만 씁니다. 실패 항목은 복구하고 취소 시 전송을 중단합니다. 개수만으로 등록을 단정하거나 자동 재전송하지 않습니다.
- AgentRunnerHub (Product root `.`, revision `62139a77c5e944a9813b1b1dd08184ede2ac2d5c`) has no registered web-app-ui guidance for either Single Entry or Runner tabs. Shared ComposerAttachments, hub.css and en/ko now render only the original tile, preview and removal interactions. Errors use Single Entry activity or Runner notifications. Shared drop, paste, preview, keyboard and recovery paths were traced. No other Product was admitted. Applied the Workspace project index and runner_information_retrieval_policy.md. Updated the terminal and native automation specs and their index.
- 두 화면 모두 등록된 디자인 도메인이나 적용할 콘셉트가 없습니다. 공통 타일과 미리보기, 제거 동작을 유지하고 오류는 기존 상태 영역에 표시합니다. 드롭, 붙여넣기, 키보드, 복구 경로와 구현 명세를 함께 확인했습니다.

## Validation
- Windows `task-reference-resubmission` passed with isolated Runner `b375ac68` and a scripted App Server. Registration produced one PNG receipt and no tile after TARGET_REQUIRED. After Workspace selection and a leading Target block, Runner admitted the instruction and started Work at event 11. It consumed exactly `94134442a8c343249087112cee483b62`, left zero pending and sent byte-identical image data to the scripted peer. No second registration or list. Evidence in `temp/native-probe/75e8ff8c-6c57-482f-bbc2-478b1fd7f558/task-reference-resubmission/evidence.json`.
- Windows 격리 테스트에서 실제 Runner가 PNG를 한 번 등록했고 TARGET_REQUIRED 거절 뒤 타일은 남지 않았습니다. Workspace 선택 후 Target 블록으로 시작하는 지시가 승인돼 이벤트 11에서 실행됐습니다. 같은 ID 하나가 소비돼 대기 목록이 비었고 모의 App Server에 원본과 같은 이미지 바이트가 전달됐습니다. 실제 모델 응답은 검증하지 않았습니다.
- Focused Chromium tests used simulated IPC. They covered Target correction with and without another file, Task and Issue Run including Brief/Run, partial failure, cancellation, late and unknown receipts, new drafts, Single Entry isolation and recovery. Both composers showed only 112 px tiles with no extra row. Preview, removal, wrapping, clipboard, drop, picker adapter, empty input and keyboard behavior passed. Physical Windows gestures were outside these tests.
- Chromium 모의 전송에서 추가 파일 유무별 재전송, Task 및 Issue Run의 Brief/Run 흐름, 부분 실패, 취소, 지연 및 불확실한 응답, 새 초안, 배정 격리와 복구를 검증했습니다. 두 입력창의 타일 아래 여백과 부가 UI가 없고 미리보기, 제거, 줄바꿈, 붙여넣기, 드롭, 선택 어댑터와 키보드 동작이 유지됐습니다.
- The first 67-case browser batch timed out with 53 passes, 2 failures and 12 skipped. Focused reruns fixed uncertainty handling, separated admission timing from resubmission and corrected fixture publication and incident selectors. The last 42-case batch passed 39, then 4/4 affected cases and 5/5 recovery cases passed. Browser reports are under `test-results/web-app/`. Build, final TypeScript check and `git diff --check` passed. Vite warned about chunk size. `test:i18n` failed with the same nine diagnostics as HEAD (DesignSelection, project modes and restart status).
- 첫 브라우저 실행은 시간 초과로 53건 통과, 2건 실패, 12건 미실행이었습니다. 원인별 수정 후 해당 검사를 다시 실행했습니다. 마지막 42건 중 39건 통과 후 관련 4건과 복구 5건이 모두 통과했습니다. 빌드, 타입 검사, 변경분 공백 검사는 통과했고 번들 크기 경고가 있었습니다. 번역 검사의 기존 오류 9건은 HEAD와 동일합니다.

## Findings
- Quick Settings alone did not satisfy the real Task Run parser. In `activity-titZHh/failure.png` the second plain-text instruction reached Runner with the original image but received TARGET_REQUIRED again. `_resolve_prompt_target` requires a leading Target block. Hub forwards text unchanged. The separate native `task-instruction-routing` case timed out on its held-admission draft assertion. That timing assertion remains unresolved.
- 실제 Task Run은 빠른 설정만으로는 Target 요건을 충족하지 않습니다. 일반 텍스트도 기존 이미지와 함께 Runner에 도달했지만 선두 Target 블록이 없어 다시 거절됐습니다. Hub는 지시 원문을 유지합니다. 별도 네이티브 테스트의 승인 대기 중 초안 검사는 시간 초과로 미확인 상태입니다.
- Corrected read errors during inspection. PowerShell range indexing after Get-Content failed to convert System.Object[] to Int32 and succeeded with separate ranges. `rg src/hub/entryAssignment.ts` returned OS error 2 and allocation was traced to `src/hub/RunnerAllocation.ts`. Resolve-Path on `locales/en.json` returned PathNotFound and succeeded at `src/hub/locales/en.json`.
- 조회 중 PowerShell 범위 변환 오류는 구간별로 나눠 해결했습니다. 누락된 경로는 실제 배정 모듈과 번역 파일 경로로 정정했습니다.
