# Session Report

## 1. Task Info
- Task Number: 421
- Task Title: Runner tab context menu and shared restart reservations
- Task Title (KR): Runner 탭 컨텍스트 메뉴 및 공통 재시작 예약
- Summary: Add a localized Hub menu that controls the invoked Runner and manages its tab and restart reservation.
- Summary (KR): 선택한 Runner의 작업, 탭 및 재시작 예약을 관리하는 다국어 Hub 메뉴를 추가합니다.

## 2. Work Plan
- Extend the existing Local Control observation and authenticated command paths. Bind Interrupt confirmation to the invoked Runner and its work context, and reuse the existing structured interaction for Auto Resume configuration.
- Route individual and global restart requests through the existing batch scheduler and replacement path, with stable target deduplication and per-tab reservation cancellation.
- Add shared context-menu presentation and reuse tab rename, removal warnings, and recovery behavior. Update the affected specifications and exercise focused renderer and control checks, followed by bounded Windows acceptance with the configured Runner.

## 3. Work Summary
- Added a shared localized menu with viewport placement, keyboard navigation, grouped actions and dismissal. The Runner-specific menu replaces the tab's default WebView context action and hover buttons. It reuses inline rename, recovery and close warnings.
- Projected account exhaustion and Auto Resume fields through the existing native and frontend observation path. The work menu uses the authenticated command catalog and original command receipts. Interrupt confirmation rechecks the invoked session and work context. Auto Resume configuration reuses the Quick Settings foreground interaction, and cancellation requires a completed successful receipt and a current Off observation. The Runner composer retains its draft.
- Extended the existing restart batch for individual and global requests. Stable tab and pool identities distinguish targets with the same name. A pending reservation can be cancelled independently. The existing two-slot scheduler, release checks, replacement, restoration and failure retention remain responsible for execution.
- Updated the existing Runner terminal, navigation and Hub log specifications and their implementation index. The AgentRunnerHub Project Policy Index selected Runner Information Retrieval Policy. Menu rendering reuses retained observations and the existing foreground flow.

## 4. Validation Evidence
- TypeScript and Vite build, English/Korean catalog checks, and three focused Rust Local Control tests passed. Native control tests exercised the authenticated observation update, optional fields and command observation receipt handling.
- Focused Chromium checks passed for menu actions, separators, viewport clamping, keyboard and outside dismissal, tab targeting, draft retention, Interrupt confirmation, Resume Work and structured Auto Resume choices. Fixtures confirmed that Auto Resume cancellation requires both an accepted SUCCESS receipt and Off state. Restart coverage included overlapping reservations, duplicate names, cancellation, parallel limits, safe release, progress, recovery, failure retention, close warnings and navigation.
- Windows Hub acceptance passed using the existing configured Runner. The displayed menu contained Restart, Rename and Close Tab, each 31 CSS pixels tall. The owned WebView cancelled the default context event. Restart of the background tab exited the original PTY and preserved the tab ID, selection and draft. The existing close warning displayed the exact tab and supported cancellation. Evidence is in `temp/native-probe/ca5ebe11-5de7-482d-bbc1-66b71f644223/runner-tab-menu/evidence.json`. Interrupt, Resume Work and Auto Resume used controlled fixtures.
- An initial broader renderer selection timed out and also reported failures in the separate completed TaskRun activity cases for unavailable and disconnected observations. The affected menu, restart and close paths were rerun in focused batches. Command execution policy rejected removal of the ignored `temp/control-unit-Nhhc5K` staging directory after its Cargo tests settled.

## 5. User Verification Message
- Right-click a Runner tab to see its currently available actions. The Windows probe verified the idle menu, background restart and the close warning. The focused renderer and control fixtures cover unavailable and active work states, including Auto Resume without real account exhaustion.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"421","task_workload_id":"2ce6ab298f8d4e22b7357a10fc92a099"}
<!-- TASK_END_RUNTIME_METADATA_END -->
