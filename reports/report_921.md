# Task Report

## Task Info
- Task Number: 921
- Task Title: Verify consecutive desktop notification actions
- Task Title (KR): 데스크톱 알림 연속 실행 검증
- Summary: Added two- and three-card Send Revision coverage. A controlled Windows popup kept both actions visible in order. The live Chrome closure remains unconfirmed.
- Summary (KR): 알림 두 장과 세 장의 리비전 전송 검증을 추가했습니다. Windows 팝업에서 제어된 두 작업이 순서대로 표시됐으며 실제 Chrome 전송 중 조기 닫힘은 확인되지 않았습니다.

## Purpose
- Multiple notification cards close prematurely even though their reserved actions still execute sequentially. Users must be able to see which action is running and which actions remain reserved.

## Work
- Added cases in `tests/e2e/work-completion-url.spec.mjs` that hold each successful Send response independently, exercising the existing Hub queue and popup renderer together. The cases track distinct rendered card IDs and count the simulated Chrome requests in click order. Each card must remain visible while waiting or processing, then disappear only after its own response.
- Traced queue settlement and publication in `desktopNotifications.ts`, card classes and hit-region publication in `DesktopNotificationStack.tsx`, and Windows visibility in `desktop_notifications.rs`. The current queue releases the running request and removes its captured card in the same update. The renderer uses the remaining card IDs and the next action's ID. The native window uses the clipped card regions to decide visibility.
- Compared task 894 with its parent. The earlier handler required evidence after Invoke. Task 894 made successful Invoke decisive and retained uncertain submissions. The queue drain, renderer and HWND visibility use the same logic in the relevant pre-894 and current paths. Task 894's causal role remains unconfirmed. Changes are limited to regression coverage and this report.
- The owning Product is AgentRunnerHub. The affected surface is its Windows desktop notification WebView and native popup in the Hub project root. The shared popup also serves Runner attention, Project Management and Workload Management notifications. Design discovery returned no registered domains for the Product. The AgentRunnerHub project policy index supplied no matching information-retrieval policy. The existing Desktop Notifications and Work Completion URL specifications in `hub_preferences.md` still describe the production behavior.
- 실제 Hub 대기열과 팝업 렌더러에서 카드별 예약, 처리, 종료를 검증하도록 테스트를 추가했습니다. 작업 894의 전송 호출 완료 기준은 유지했습니다. 보고된 조기 닫힘의 원인은 확인되지 않아 제품 코드는 수정하지 않았습니다.

## Validation
- Chromium passed both new cases on the existing production source. A showed Processing while B showed Waiting #1 and, in the three-card case, C showed Waiting #2. Settling A dismissed A and promoted B. C advanced to Waiting #1, then processed after B dismissed. Each request ran once in click order, and the final card disappeared after its own settlement. This exercised the real queue and renderer with a simulated native bridge and Chrome responses.
- Seven existing Chromium checks passed across the focused batches. They covered single-card success and uncertain retry, queue interruption and failure, cancellation and replacement, and localized renderer states. The initial run caught fixture errors in the card selector and mount position. Both were corrected before rerunning.
- Windows Chrome UI Automation recognized the exact loopback destination and editor, first with no enabled Send and then with an enabled Send button. The 31 focused Rust tests for Work Completion URL and its log result passed. The foreground Invoke fixture was not executed. The production command requires an HTTPS ChatGPT conversation for revision submission, and the loopback observations exercised discovery and readiness only. No revision was sent to a real conversation.
- The existing Windows `desktop-work-toast-zorder` probe failed its foreground equality assertion during displayed checks. It observed different foreground HWNDs. Its relationship to the reported closure remains unestablished. The native evidence is in invocation `62e29079-09d9-4f9a-b25e-82a1b945c62f`.
- The first focused Windows queue probe reached the second card's rendered waiting state, then failed because the toast WebView lacks native visibility query permission. The retry used the main WebView's existing permission and passed. The first attempt is recorded in invocation `2a08b0ce-59bb-46bd-b0a9-e885baa93c26`.
- In the passing Windows native probe, synthetic Work events produced two distinct cards in the actual notification WebView. Renderer clicks traveled through native IPC into the real queue. Controlled clipboard responses held each action independently. The native window was visible while A processed and B showed Waiting #1. Releasing A removed its card, while the window stayed visible and B processed. Releasing B hid the window. Each action ran once in order. The probe used DOM clicks without Chrome submission. Evidence and confirmed resource release are in invocation `5dfbcaf4-0c20-4953-be57-124db293b3e3`.
- Chromium에서는 첫 카드 처리 중 두 번째와 세 번째 카드에 대기 1번과 2번이 표시됐습니다. 실제 Windows 팝업에서도 두 번째 카드의 대기, 처리 승격, 마지막 카드 종료를 확인했습니다. 이 Windows 검사는 클립보드 응답을 제어했으며 Chrome 전송은 별도 로컬 페이지에서 전송 전 상태까지만 검증했습니다.

## Findings
- The first incorrect transition remains unknown. The passing simulated sequence does not establish whether the reported Windows popup closed at reservation, during Chrome ownership, or at successful settlement. There is no failing before sequence or verified production after sequence for the live defect.
- 실제 Windows 팝업과 Chrome 전송을 같은 실행에서 관찰하지 못했습니다. 예약 직후, Chrome 처리 중, 성공 처리 시점 중 어디에서 조기 닫힘이 발생하는지 확인되지 않았습니다.
