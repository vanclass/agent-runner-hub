# Task Report

## Task Info
- Task Number: 1031
- Task Title: Confirm Send Revision in the Chrome conversation
- Task Title (KR): Chrome 대화에서 리비전 전송 확인
- Summary: Only a new matching user message completes Send Revision. Uncertain cards stay visible and retry checks the original conversation without resending.
- Summary (KR): 새 사용자 메시지에 리비전이 일치해야 전송이 완료된다. 불확실하면 카드를 유지하고 재시도 시 다시 보내지 않고 원래 대화를 확인한다.

## Purpose
Prevent completion popups from reporting successful revision submission when Chrome has only acknowledged the Send button invocation.

## Work
- In src-tauri/src/work_completion_url/chrome.rs and chrome/registration.rs, the adapter checks exact composer text, invokes once and compares the next user bubble against the last user heading in the retained document. It excludes title, assistant and editor text. No assistant or server response is required.
- Chrome 어댑터에서 입력값을 정확히 확인하고 한 번만 전송을 호출한다. 같은 문서의 마지막 사용자 제목 다음에 추가된 사용자 말풍선을 비교한다. 대화 제목, 답변, 입력란은 제외하며 서버나 답변을 기다리지 않는다.
- useWorkNotificationPopups.ts keeps only the original destination and UI Automation identities on the uncertain card. A serialized check replaces blind resubmission, with no composer writes, launch or persistent history. Updated English and Korean recovery text and sanitized diagnostics. None, clipboard and pre-entry acquisition retain their paths.
- 불확실한 카드에만 대상과 UI Automation 식별자를 보관한다. 재시도는 직렬화된 확인만 수행하며 입력란 변경, 새 탭 실행, 기록 저장을 하지 않는다. 한영 안내와 진단을 수정했다. None, 클립보드, 입력 전 대상 확보 경로는 유지했다.
- Checked AgentRunnerHub PROJECT_POLICY_INDEX.md. No Runner retrieval policy applied. The existing IMPLEMENTATION_SPEC_INDEX.md route and heading remain valid. Updated docs/implementation_specs/hub_preferences.md for registration and retry, with tests/e2e/work-completion-url.spec.mjs covering settlement.
- 프로젝트 정책 색인 확인 결과 Runner 조회 정책은 해당하지 않았다. 기존 구현 명세 색인 경로를 유지하고 hub_preferences.md의 등록 확인 및 재시도 설명과 팝업 테스트를 갱신했다.

## Validation
- Frontend build passed. Cargo initially lacked the clipboard feature. With desktop-terminal and native-io, 33 focused Rust tests passed and two foreground/loopback probes were ignored. The new append comparison and controlled native probe also passed after correcting the raw tree read.
- 프런트엔드 빌드 통과. 첫 Cargo 실행에서 클립보드 기능이 빠져 두 데스크톱 기능을 함께 지정했다. Rust 집중 테스트 33개 통과, 전경 및 로컬 전용 2개 제외. 원시 트리 조회 수정 후 추가 메시지 비교와 실제 Chrome 검사도 통과했다.
- In Runner-owned Windows Chrome Temporary Chat, sent identical synthetic inputs via Browser Control. Read-only UI Automation showed the original user heading remained and a second appeared. The title and assistant also contained matching text outside user bubbles. A managed AriaRole property was unavailable, so inspected raw siblings and classes. Rust FindAll inside the bubble missed text. Raw traversal to a single text node then verified both bubbles, rejected other text and rejected an unchanged last user. Browser close required settlement retry and released ownership.
- 소유한 Windows Chrome 임시 채팅에서 같은 테스트 문구를 두 번 보냈다. UI Automation으로 기존 사용자 제목 유지와 새 제목 추가를 확인했다. 제목과 답변에도 같은 문구가 있었지만 사용자 말풍선 밖이었다. AriaRole 속성 대신 원시 형제와 클래스를 확인했다. 말풍선 내부 FindAll 실패를 단일 텍스트 노드 탐색으로 수정해 두 말풍선 일치, 다른 문구 및 기존 마지막 항목 제외를 확인했다. 종료 재시도 후 소유권이 해제됐다.
- Nine focused Chromium cases with simulated IPC exercised waiting, confirmation, invocation alone, acquisition retry, draft rejection, original-target recheck and log filtering. Fixed a fixture that published with popups disabled. Final recheck case was flaky at setup (10-second location field timeout) and passed on warm retry.
- 모의 IPC 기반 Chromium 9개 사례로 대기, 등록 완료, 호출만 성공한 경우, 대상 재확보, 초안 보호, 원래 대상 재확인과 로그 필터를 검증했다. 팝업을 끈 채 발행한 테스트를 수정했다. 재확인 사례는 초기 위치 입력란 대기 시간 초과로 불안정했으며 재실행 시 통과했다.

## Findings
- Report 1029’s native popup retry reached intercepted IPC. Live popup through acquisition and Send remains unverified. Primary-window activation and URL launch cannot be restricted to the owned Chrome window, and loopback fails conversation validation. An isolated desktop with a controlled saved conversation is still needed. The live observer covered Korean UI only. Missing structure or identity cannot confirm submission.
- 보고서 1029의 실제 팝업 재시도는 가로챈 IPC까지 확인됐다. 기본 창 활성화와 URL 실행을 소유 창으로 한정할 수 없고 로컬 주소는 대화 검증을 통과하지 못한다. 실제 팝업부터 대상 확보와 전송까지는 격리된 데스크톱과 통제된 저장 대화에서 확인이 필요하다. 실제 관찰은 한국어 UI에 한정되며 구조나 식별자를 잃으면 완료를 확정할 수 없다.
