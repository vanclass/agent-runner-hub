# Session Report

## 1. Task Info
- Task Number: 772
- Task Title: Verify Windows Send Revision with the Chrome Reading List open
- Task Title (KR): Chrome 읽기 목록이 열린 상태에서 Windows 수정 요청 전송 검증
- Summary: Separate native composer behavior from popup launch, reuse and explicit retry outcomes.
- Summary (KR): 네이티브 입력 동작과 팝업의 새 탭 실행, 탭 재사용 및 명시적 재시도 결과를 구분한다.

## 2. Work Plan
- Trace Task 771 evidence against the current Chrome destination, focus, entry and Send checks.
- Assess isolated Chrome and disposable conversation access. Exercise both panel states with a controlled editor if live execution cannot be confined.
- Check initial routes and failed-card retry separately, retain draft and destination safeguards and change behavior only for a confirmed defect.

## 3. Work Summary
- Reviewed reports/report_771.md, the Windows Chrome adapter and the Hub popup tests. Task 771 demonstrated a real difference between page and UI Automation focus. Its keystroke experiment did not predict native revision entry. No additional production interaction defect was confirmed.
- In src-tauri/src/work_completion_url/chrome.rs, moved the existing SetFocus and immediate observation, draft guard and SetValue, and final Invoke into private functions shared with the ignored exercise_native_composer test. The existing submit and invoke_send callers retain their order, deadlines, single focus request, revalidation, error classification and uncertainty handling. No forwarding API, new production state or alternate production destination was added.
- The new test alone selects a nonce-bound loopback editor. Production validate_request and submission_document still require an authorized HTTPS ChatGPT conversation and matching Project where applicable. Task 771's exact ancillary-document correction, primary selection, navigation and popup behavior remain intact.
- Checked AgentRunnerHub/PROJECT_POLICY_INDEX.md. No Runner information retrieval or request path changed, so no project policy leaf applied. No specification impact. The Work Completion URL Integration route in docs/implementation_specs/IMPLEMENTATION_SPEC_INDEX.md and docs/implementation_specs/hub_preferences.md still describes the same behavior and source/test locations.

## 4. Validation Evidence
### Windows Chrome and shared native interaction
- Used Runner Browser Control with an assigned registered profile, fresh foreground windows and settled desktop and window receipts. A temporary HTTP fixture bound and checked 127.0.0.1 only. The ignored Rust test ran during the owned sequence. Its foreground HWND, selected tab, unique page URL, retained elements and expected Reading List document were checked independently of DOM telemetry. No real conversation was used.
- Reproduction contract for exercise_native_composer. Supply HUB_LOOPBACK_PORT, HUB_LOOPBACK_NONCE (fresh 32 hex digits), HUB_LOOPBACK_PANEL (open or closed) and optional HUB_LOOPBACK_CASE (draft, reuse or departure). Serve /<nonce> with a writable textarea id prompt-textarea, accessible name equal to the nonce, and a Send button enabled only for the exact synthetic revision. Launch the ignored test on the owned page request, observe focus/input/click events and check the settled count independently. The one-shot server and foreground controller are external to the test. The existing read-only probe remains separate.
- Initially unfocused, both closed and open. UI Automation keyboard focus changed from false to true after one SetFocus. The DOM editor was active and document.hasFocus() was true at input. SetValue produced exactly revision-772-0123456789abcdef in UI Automation and the DOM. Invoke produced one click with that value and the settled count remained one. The toolbar stayed Off in the closed case and On in the open case. The open run retained chrome://read-later.top-chrome/ alongside the page through invocation.
- Task 771 condition reproduced by focusing the editor before opening the panel. The DOM active element remained the textarea, document.hasFocus() became false and UI Automation still reported keyboard focus. No SetFocus was needed. At the SetValue input event the page again had focus, the exact revision was present and Send activated once with the panel still On. This demonstrates a limitation of the earlier experiment. It does not establish live ChatGPT behavior.
- An early probe incorrectly treated an immediate not_acquired observation as terminal. The page subsequently logged focus. Using Hub's existing wait_for_submission correctly observed delayed keyboard focus without issuing another SetFocus. Other setup failures included an unmatched localized toolbar label, an incorrectly passed fixture variable and a port where the server saw no page request. Corrected the selector and variable, used a fresh port and verified explicit editor focus when script focus alone was inconsistent. No production timeout or retry changed.

### Controlled retry, departure and regression checks
- Open panel, same fixture page. With existing draft present, enter_revision returned WORK_POPUP_BROWSER_DRAFT before input, text stayed unchanged and clicks remained zero. Only after the fixture displayed Retry revision and received an explicit click did it clear its synthetic draft and start a second probe. reuse_or_open and scan_tabs found the same selected tab without dispatch. Exact revision entry and one settled Send followed. The Reading List toggle was On before failure, at retry and after completion. This was a fixture button, not a Hub popup.
- A separate same-tab URL change to /away produced navigation_mismatch and a negative address match with the panel open, empty editor and zero clicks. This observes destination rejection. Cancellation inside a live popup submission was not exercised.
- Windows cargo test --manifest-path src-tauri/Cargo.toml --offline --features desktop-terminal,native-io --lib work_completion_url -- desktop_notifications passed 24 before and after extraction. Two probes ignored in the final suite, with the new one exercised separately above. Coverage includes ancillary evidence, launch fallback, lost reuse, conversation and Project mismatch, drafts, departure and submission uncertainty. Localized byte comparison and git diff --check passed.
- Simulated frontend after npm ci. The combined run hit its unchanged 120 s limit after 42 passes with five unrun. Split npm run test:e2e invocations passed 10/10 for work-completion-url.spec.mjs plus desktop-work-toasts.spec.mjs and 37/37 for work-notifications.spec.mjs. The simulated bridge retained the failed card and payload across explicit clicks after pre-entry rejection, suppressed overlapping actions, surfaced uncertainty and removed the card on completion.

### Production popup acceptance
- Initial direct launch remains unverified. In chrome.rs, open passes the URL to installed Chrome and dispatch observes the foreground receiver afterward. The assigned profile grants a specific window. It cannot confine this launch to that window or guarantee the resulting new tab belongs to the fixture.
- Initial reuse remains unverified. primary.rs retains a desktop-wide primary and run can activate it and scan other tabs or fall back to launch. The dedicated native toast click case in tests/native/webdriver/desktop-work-toasts.mjs uses fixture callbacks. Neither that case nor an independently opened owned tab confines production Hub execution.
- Explicit retry of the same failed production popup with the panel continuously open remains independently unverified. No isolated Windows desktop with controlled primary and launch receiver or authorized disposable conversation was available. Profile assignment alone supplied neither. Loopback cannot pass revision authorization. No profile copying, live test message or destination bypass was attempted.
- For each outstanding route, acceptance still requires observing the intended live conversation, captured revision, one actual submission and popup completion under an isolated supported host. Retry additionally requires a verified pre-entry failure and an explicit click on that retained popup. The controlled editor exercises shared native operations without executing production submit against a live target.

## 5. User Verification Message
- Native entry and one Send succeeded with the Reading List open and closed. No focus workaround was warranted. Live popup launch, reuse and same-popup retry still require a controlled Windows Chrome destination and a disposable authorized conversation. No test message was sent to a user conversation.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"772","task_workload_id":"057ea0bf0e3b46dfa1d2836949d803e4"}
<!-- TASK_END_RUNTIME_METADATA_END -->
