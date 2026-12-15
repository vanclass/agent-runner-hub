# Session Report

## 1. Task Info
- Task Number: 735
- Task Title: Verify Windows interruption and late Settlement notifications
- Task Title (KR): Windows 중단 및 지연 정산 알림 검증
- Summary: Check Task 732’s remaining notification and incident claims in disposable Windows sessions and fix confirmed Hub defects.
- Summary (KR): 격리된 Windows 환경에서 작업 732의 미검증 알림과 사건 처리 동작을 확인하고 재현된 Hub 결함을 수정한다.

## 2. Work Plan
- Map each open claim to the native probe and its Runner or Hub owner. Use disposable workloads and local publication only.
- Observe two interruptions around explicit Resume, delayed receipts at unchanged deadlines, warnings, notification counts, revision transfer and cancellation with overlapping incidents.
- Separate native observations from simulations. Repair and retest reproducible Hub defects and identify the owner of each missing prerequisite.

## 3. Work Summary
- Changed src/hub/runnerTabWork.ts. A confirmed tab Finalize cancellation no longer shows a rejected-instruction diagnostic. When the foreground response has ended but the confirmation flag is still set, Hub requests one observation through RunnerControl.fresh on the original authenticated connection. The notification owner still decides retirement from Runner evidence. No periodic reads, forced dismissal or command replay.
- A Settlement completion timeout now says that the outcome is unknown. The original receipt owns reconciliation. Kept true rejections, deadlines, candidate preparation, publication and Runner behavior unchanged.
- Extended tests/e2e/runner-tab-menu.spec.mjs for the cancellation receipt, one read, draft and attachment preservation, and the timeout message. Checked the AgentRunnerHub project index and applied runner_information_retrieval_policy.md. No specification change needed. The existing docs/implementation_specs/IMPLEMENTATION_SPEC_INDEX.md routes to runner_terminals.md and hub_preferences.md already describe authoritative receipt and request lifetimes.

## 4. Validation Evidence
### Windows scope and reproduction
- Windows 10.0.26200 x64, Hub 6b88cc94, local Runner producer f233a4c7. Ran npm ci and project nativeSuite with background Tauri WebDriver, staged builds, isolated WebView2 and Runner installations, disposable data, no real provider work or credentials. Case evidence is under temp/native-probe/<invocation>/<case>/evidence.json with the probe's local retention. Used one-off scenarios through the existing test modules. No production seam or clock changes.
- src-tauri/src/desktop_terminal/control.rs sets 60 seconds for the pending head. features.rs applies it to WorkloadActions. Task 732's 65 seconds is a wait beyond that threshold. Observations below use actual native expiry.
### Manual post-start interruption and two simultaneous warnings
- PASS 8c06bf76-41a4-47e5-9b9f-574993730cec / manual-interrupt. stageProducer with task-recovery-bootstrap.py availability and continuity, local Git and scripted App Server. Delayed scripted Turn completion until turn/interrupt, pumped live control per Turn. Used tab commands and confirmation in the main WebView. Hub and Runner produced the state, receipts and desktop cards. This does not test an authenticated provider.
- Work api:10 was active at event 6. Interrupt 17 completed accepted, TASK_SUSPENDED at interruption 8, one Work Interrupted card. Explicit Resume 19 restored active event 11. After 64 seconds it remained queued with CONTROL_COMPLETION_TIMEOUT, still one card.
- Held refresh observation 20 in the fixture input queue past its own deadline. Independent runner-output-diagnostic element counts were 1, 2, 2 while held, 1 on release of observation 20 and 0 after the command settled. No duplicate warnings. Order of resolution was observation first.
- Interrupt 22 completed accepted. Resume 19 completed accepted with TASK_USER_PAUSED. Same Work suspended at interruption 13, two Work Interrupted cards.
### Finalize, late Settlement and incident retirement
- PASS same invocation / late-receipt. Used disposableInstallation, an empty fixture Codex account and registry, file-only Git, two paused-task Projects, recovery and tab detach. Standard WebView input and runner_command exercised real control pipes. Both final cases passed, Node exit 0, resourcesReleased true.
- Finalize 25 showed one visible User Request. Escape returned cancelled. Confirmation cleared, the popup hid and counts stayed at zero through a further five seconds before detach. No warning or completion playback. Unsent draft preserved.
- The fixture bare remote's post-receive hook slept 70 s. One typed workload.settle on session 258149530fee9c31de099bdad9f3273b generation 1, request 50, was acknowledged queued. Sampled at +61.551 s after click, still queued with outcome-unknown, one CONTROL_COMPLETION_TIMEOUT warning, zero popups or playback. At +87.267 s the same request was completed accepted, matching the original workload, operation 29c1ee257b874a3e8400521c193c6ff8 succeeded. Warning gone, one visible Settlement completion and one muted audio start.
- Exact revision b929662f071979a917d42181252e22a9349e1451 matched the bare remote main ref, task_operation.published_revision and the single clipboard IPC argument. Held that IPC for queue overlap. No desktop clipboard write or audible sound claim.
- Same tab Runner 2 showed Processing for the completion and Waiting #1 for a clicked /settle request. Runner 1 added an independent User Request. Escape on Runner 2 returned cancelled for selector 59 and removed only its reservation. Releasing clipboard IPC left the identical Runner 1 card. Escape there hid the stack. Card counts 2, 3, 2, 1, 0. No additional copy, playback or cancellation outcome card.
- Blocked only for cancellation during typed direct delivery. Runner Local Control WorkloadActionsAPI calls TaskSettlementCommandHandlers.handle_selected, which bypasses run_interaction. Discovery cancellation on the retained backend requires a pending TaskSettlementFlowRequest and Back. The exact candidate offered neither. The Runner Settlement and interactive fixture owners would need a supported typed flow with that cancellable state. No cancellation was injected. Selector and Finalize results apply only to those paths.
### Separate evidence
- npm run test:e2e focused on runner-tab-menu.spec.mjs and work-notifications.spec.mjs passed 10 Chromium cases with simulated transport (836e220f-de63-4d3c-800d-44e2ab1f65d1). Includes two synthetic same-tab attention requirements. Native overlap used a completion and a request, not two artificial attention flags. Native frontend build and ordinary Rust library check passed, Vite warned about bundle size. git diff --check passed.
### Initial failures and diagnostic evidence
- A first attempt at the second interruption left the scripted lease marked finished, so input stopped. A fresh per-Turn hold passed (e96b143d-a3c1-46e9-a784-edb27c8ff866). Native evidence and Node tests passed there despite the surrounding PowerShell pipeline returning 1. The final suite captures the Node exit separately.
- Supplied an empty disposable registry after the first paused-task setup failed, waited for the prior probe to release the executable after Windows denied replacement (error 5), and checked the local bare remote by resolved path after a literal path-prefix assertion failed. Fresh fixture identities each time. No access changes or resubmissions.
- Before repair, Windows 49dac6da-4a18-4a25-acba-8af6a9ae1702 recorded a rejected-instruction warning after Finalize cancellation. It also labelled Settlement 52 rejected or failed at +61.7 s even though the same request succeeded at +88.6 s. Focused Chromium regressions failed on these two messages before correction.
- cbe5c160-8fca-4b7b-b0ea-ee6ed6adbf3f isolated the lingering Finalize card after suppressing the warning. Foreground was false but termination_confirmation_active remained true after five seconds. Only a fresh read established false and retired the request. The cancellation receipt alone cannot exclude a pending confirmation. This is why the final fix joins one bounded observation when the flags conflict.

## 5. User Verification Message
- Windows confirmed independent interruptions, late receipt reconciliation, exact revision transfer to clipboard IPC and retirement of reserved requests. Finalize cancellation now clears its card without a false rejection. Direct typed cancellation remains unobserved because the Runner path has no cancellable prompt. No user workload or credential is needed for the verified cases.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"735","task_workload_id":"cd8a313b94aa4820888300adfa882932"}
<!-- TASK_END_RUNTIME_METADATA_END -->
