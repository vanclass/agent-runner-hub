# Task Report

## Task Info
- Task Number: 1028
- Task Title: Chrome destination checks and explicit completion popup retries
- Task Title (KR): Chrome 대상 확인 및 완료 팝업 수동 재시도 개선
- Summary: Fixed pending page detection and retry selection. The original timeout cause and full native popup retry remain unverified.
- Summary (KR): 로딩 중인 페이지 판별과 재시도 시 탭 선택을 수정했다. 최초 시간 초과의 정확한 원인과 실제 Windows 팝업부터 전송까지의 재시도는 확인하지 못했다.

## Purpose
Repair completion popup actions that fail after opening a Chrome tab or appear unresponsive when the user retries a failed popup.

## Work
- Hub Log event `9d0fe285-aa1a-48d1-80a4-e6e3556f93b2`, build `d7f2678e`. Attempt 1 ran, dispatched and timed out at `destination/incomplete`. The same Runner logged a separate SetForegroundWindow refusal during this attempt. Hub activation failure did not prevent Chrome dispatch. The failed card stayed available.
- 같은 이벤트의 두 번째 클릭은 예약과 실행을 거쳐 기존 탭을 재사용했다. 약 1.95초 뒤 `send/invoked delivery/unknown`으로 정산되어 카드가 제거됐다. 이 기록에서 클릭 누락이나 전송 완료는 확인되지 않는다.
- In `src-tauri/src/work_completion_url/chrome.rs`, an empty ContentsWebView previously failed the single-document check even beside only Find or Reading List. An exact request can now pin that pending tab. Unreadable or competing siblings still block inference. Submission requires the loaded conversation and Project. Destination errors now retain the terminal check and available counts without browser content.
- `desktopNotifications.ts`의 직렬 큐가 카드 상태를 관리한다. 대기 및 실행 중에는 이전 오류를 내보내지 않고 예약 취소 시 복원한다. 기존 렌더러도 오류 표시를 숨겼으므로 과거 화면이 멈췄다고 단정할 수 없다. 다른 알림도 같은 큐를 쓰며 클릭과 취소 방식은 유지했다.
- `useWorkNotificationPopups.ts` remembers acquisition failure per notice. An explicit same-URL revision retry uses `retry_acquisition` through `src-tauri/src/work_completion_url.rs`. An address alone could repeatedly select an unresolved tab. The scan now requires a unique matching page on this retry, otherwise the ordinary single launch applies. No automatic replay, redirect after acquisition or change to Send settlement. Queue and native mutex remain serial because selection, focus and entry share Chrome.
- AgentRunnerHub PROJECT_POLICY_INDEX.md 검토 결과 Runner 정보 조회 정책은 해당하지 않았다. 기존 `docs/implementation_specs/hub_preferences.md`에 재사용과 보류 조건을 반영하고 IMPLEMENTATION_SPEC_INDEX.md의 기존 연결과 소스 및 테스트 일치를 확인했다.

## Validation
- Windows Rust tests with desktop-terminal and native-io passed 33 checks including pending hosts, conflicting documents, reuse versus dispatch, draft protection, navigation, serialization and URL-only requests. Two opt-in tests were excluded from this batch. Cargo needed offline lock generation and the project features after the locked and default-feature preparations failed. Removed the generated lock.
- Windows Chrome의 소유된 전경 창에서 `observe_native_composer`를 별도 실행했다. 프로필 연결을 복구하고 입력 전 포커스 거부 후 다시 획득했다. 새 로컬 페이지의 선택된 탭을 339ms에 식별하고 781ms에 확인했다. 편집기와 잘못된 대상 거부도 확인했다.
- Frontend build and Hub Log test passed. Fixed a duplicate test variable, then five focused Chromium checks passed. One expected stale results on reserved cards. Corrected that expectation and the isolated rerun passed. `tests/e2e/work-completion-url.spec.mjs` showed a simulated destination timeout, retained card, same-event spinner without failure, second request, simulated reused invocation and dismissal. `desktop-work-toasts.spec.mjs` confirmed cancellation restores both failure and interruption.
- 원래 Windows 팝업에서 Chrome까지 이어지는 재현은 미확인이다. Hub 실행 경로는 소유된 창 외의 탭을 선택하거나 다른 창에 열 수 있다. 로컬 페이지는 실제 대화 주소 검증을 통과할 수 없고 네이티브 입력은 소유된 브라우저 작업에 한정된다. 따라서 쓰기용 `exercise_native_composer`와 실제 전송은 실행하지 않았다.

## Findings
- Attempt 1 recorded unknown checks. Attempt 2 saw two raw document controls and one eligible page. Neither identifies the panel or establishes what blocked the first acquisition. The new terminal check can distinguish the failing step on recurrence.
- WG-02 조사 결과 현재 UI Automation은 편집기 내용과 Send 버튼을 확인하고 Invoke 직후 반환한다. 이전 구현도 편집기 비움과 버튼 상태를 관찰했다. 기존 동일 문구와 새 사용자 메시지를 구별할 작성자별 항목 식별자나 호출 전후 비교 기준은 없다. 실제 Chrome이 안정적인 사용자 메시지 식별 정보를 제공하는지는 미확인이다. 호출 성공만으로 새 메시지 추가나 전달을 판단할 수 없다.
