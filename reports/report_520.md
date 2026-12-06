# Session Report

## 1. Task Info
- Task Number: 520
- Task Title: Work Completion URL Integration
- Task Title (KR): 작업 완료 URL 연동
- Summary: Add per-Runner completion URL actions, Single Entry assignment transfer, and Windows Chrome submission from Hub's existing work popup.
- Summary (KR): Hub의 기존 작업 완료 팝업에서 Runner별 URL 열기와 Windows Chrome 리비전 전송을 지원하고 Single Entry 설정을 배정된 Runner에 전달한다.

## 2. Work Plan
- Extend Hub preferences and stable workspace tab records, then wire the shared configuration dialog and immutable Single Entry assignment snapshot. Extend the existing popup click callback and add a Windows UI Automation adapter with target, draft, readiness, and message checks. Run focused renderer and native checks and record any remaining manual Chrome verification.

## 3. Work Summary
- Added the default-off Work Completion URL Integration preference under Desktop Notifications. The shared bookmark and localized dialog support URL validation, reset, cancellation, and per-owner trigger initialization. Hub preferences keep the last explicitly saved trigger and Single Entry setup. Stable workspace tab records keep Runner settings through restart and remove them with the tab.
- Single Entry copies the configuration into its queued instruction, clears the source URL, and applies the snapshot to the Runner at dispatch, including an empty URL on reuse. The current work popup is the only trigger for browser actions. It uses the originating tab and captured publication and preserves the independent clipboard and activation behavior.
- The Windows adapter uses installed Chrome with its normal profile. It prefers a reliably identified selected conversation and otherwise opens the URL. It requires an empty composer, rechecks the target and fresh composer text, and attempts InvokePattern once. It accepts CRLF and LF as equivalent line break representations while preserving spaces and terminal line breaks. Browser actions share one in-flight slot to avoid overlapping Chrome mutations. Chromium identifies the renderer document URL through the native ValuePattern getter. [Chromium provider source](https://github.com/chromium/chromium/blob/427a31966ca3cf0855d363276393af1957854c67/ui/accessibility/platform/ax_platform_node_win.cc)
- Updated the existing Hub preferences specification and its implementation index. The AgentRunnerHub project policy index was checked. Its information-retrieval leaf did not apply to this feature.

## 4. Validation Evidence
- The TypeScript/Vite build and English/Korean catalog checks passed. Five focused Chromium fixture cases passed. They exercised preference placement, visibility, input validation, reset and cancellation, independent tab settings, dark theme and Korean localization, simulated Hub reload and Runner replacement, tab deletion, assignment to a new or reused Runner, empty URL replacement, the popup action branches, captured revision, origin selection, and browser failure diagnostics. The fixture also covered existing work notification behavior and spare promotion.
- The Windows native library compiled and two focused Rust tests passed with desktop-terminal and native-io enabled. The tests exercised standard and Project conversation matching and exact composer text comparison. A separate pre-existing explicit-reuse test aborted at an undefined quickField helper before reaching its assignment assertion. The new reused-Runner test passed. UTF-8, line-ending and Git whitespace checks passed.
- Chrome was installed and running on the Windows host. Neither cold startup nor warm navigation was exercised through the live Hub popup. No disposable conversation was supplied for the signed-in session, and the tool registration did not own the ordinary Chrome window. The native compile and mocked transport tests do not establish that Chrome delivered a message. The installed Chrome accessibility tree and the earlier MESSAGE_MISMATCH symptom remain unverified in the end-to-end flow.

## 5. User Verification Message
- On Windows, enable Notification Popups and Work Completion URL Integration. For cold startup, set the Runner bookmark to None with a harmless web URL, exit Chrome normally, then click one completion popup and verify Chrome opens the URL in the usual profile. With Chrome running, use another completion popup in None mode to confirm it opens a different URL or selects an already visible matching conversation.
- For the single live submission, use an empty composer in a disposable ChatGPT conversation in the ordinary signed-in Chrome profile. Set Send Revision on the originating Runner and leave Copy Task Run revision off. Publish a harmless Task Run revision, click its Task Published popup once, and verify that the clipboard contains the exact published revision and exactly one matching message appears in that conversation. If the message does not appear, retain the Hub diagnostic for that click before attempting another submission.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"520","task_workload_id":"de4d68396ec8429ba4948c5b3620e528"}
<!-- TASK_END_RUNTIME_METADATA_END -->
