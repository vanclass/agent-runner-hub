# Session Report

## 1. Task Info
- Task Number: 396
- Task Title: Align Hub configuration outcome presentation
- Task Title (KR): Hub 설정 결과 표시 일치화
- Summary: Align Quick Settings and Hub Activity with verified configuration outcomes and close the focused validation gaps from Task 395.
- Summary (KR): 빠른 설정과 Hub 활동에 검증된 설정 결과를 일관되게 표시하고 작업 395에서 남은 검증 항목을 확인한다.

## 2. Work Plan
- Trace the apply receipt, requested Run Mode and current activity through their presentation owners. Correct the contradiction and retire superseded feedback on explicit requests.
- Reproduce and classify the four Quick Settings failures from Task 395. Extend focused coverage for mismatch, success, rejection and presentation retirement.
- Exercise domain-local Add through the Windows native Hub probe with the configured Runner installation and record the observed placement, mode and settlement.

## 3. Work Summary
- Quick Settings and Hub Activity use the same verified Run Mode evidence. Hub Activity displays the mode mismatch when an applied receipt confirms a different mode, and reports unavailable final-state verification when the receipt cannot establish the mode. A partial apply still reports partial completion.
- A local rejection from Quick Settings or the cross-domain Root picker clears the superseded activity result and displays the current reason on the initiating tab. Reselecting the effective Provider or mode clears the prior result without dispatching another change. Plan and Provider preparation clear stale transient progress, and an unsent Provider request uses the current feedback.
- The existing per-Runner receipt and application history remains the source for reconciliation and Hub Log. This lets the footer describe whether the requested mode was satisfied while historical events retain the authoritative apply result. The implementation derives this distinction from the existing receipt and plan instead of adding another stored outcome.
- Updated the session configuration and native automation specifications. The AgentRunnerHub project policy index was checked. The changes use existing Runner request and information retrieval paths.

## 4. Validation Evidence
### Quick Settings baseline tests

The focused run reproduced all four failures before implementation and fixture changes. Evidence is retained under `test-results/web-app/0af2de51-c57e-480b-a63c-cdd8e92e415f/`.

| Baseline test | Cause and relevance | Final disposition |
| --- | --- | --- |
| Single Entry Quick Settings load a cold Provider and reuse its exact account catalog | The fixture assumed array order and `pty-2` identified the catalog source. The retained trace showed Claude selection and the exact account inspection on the background PTY before the visible Codex PTY. This was a fixture identity error in an affected settings path. | Passed after identifying the visible, catalog and submission PTYs by their actual roles. The test verifies cached choices and a separate configured submission. |
| Runner quick settings discover Providers and resume Work and options after None | The visible PTY received one startup inspection. Provider discovery came from the shared catalog source. Returning to Codex reused its cached options, so the expected extra inspection also failed. This was a fixture count assumption in the Provider path. | Passed. Verifies no reads during None, available model choices and resumed Work discovery after returning to Codex, and no repeated Provider discovery or inspection. |
| Runner quick settings reuse startup options across elapsed time, tab changes and menu openings | The fixture expected four startup requests on the visible PTY even though the shared Provider and paginated option collection ran on the background PTY. This affected the cache reuse check's setup. | Passed with one visible startup inspection and no extra visible requests across elapsed time, tab changes or menu openings. |
| Runner quick settings count startup, menu and reasoning requests | The fixture counted the shared startup catalog as though all requests belonged to the visible PTY. This prevented the reasoning outcome assertions from running. | Passed. Verifies one Provider discovery, shared inspection offsets 0, 2 and 4 plus a visible settings read at offset 0, zero extra menu requests, and exactly one plan and apply for the reasoning change. |

### Configuration presentation

- The browser mismatch case showed the same different-mode message in Quick Settings and Hub Activity. It retained the applied receipt and the distinct `RUNNER_ASSIGNMENT_MISMATCH` event in Hub Log, along with the authenticated Task Run setting and unresolved placement.
- Focused browser cases verified successful application, genuine Runner rejection, retirement after a later authenticated mode, a pre-dispatch guard superseding an earlier rejection with the receipt retained, a cross-domain Root picker recheck superseding an earlier success, and a same-Provider selection retiring completed activity. The existing failed destination inspection case also passed.
- The final browser batch passed all 12 selected cases, including all four baseline tests, retained Provider confirmation behavior, and a pre-dispatch Provider rejection reporting that the request was unsent instead of repeating the prior error. Evidence is in `test-results/web-app/08f9d8d7-6299-4fd4-bf79-2db390c40963/`. The initial repair batch had 10 passes and one Provider None follow-up failure, resolved in the final batch.
- Five focused service cases passed, preserving stale-plan rejection and partial, cancelled, failed and unknown results with their prior receipts. Evidence is in `test-results/web-app/b06db7fd-b59f-4fe8-a0e5-7eb6133f692e/`.
- TypeScript and Vite passed as part of the native probe build. The source diff passed whitespace and UTF-8/LF checks.

### Installed Runner on Windows

- The background native probe ran the actual Tauri Hub against the normally configured Runner installation. It clicked Add in the Issue Run sidebar domain, observed the new tab in that domain, and bound it to a distinct authenticated PTY. The current observation reported `issue-run` at serial 4 and generation 3. Configuration apply receipt 12 was accepted, completed and applied. The Quick Settings busy state cleared and the diagnostic list was empty, including the former global unavailable warning.
- The dedicated Hub exited normally, its listener was released, and fixture resources were removed. The probe used session-scoped Run Mode changes. Evidence is in `temp/native-probe/76dcf086-3dde-44e1-819a-f89f110219d6/domain-local-add/evidence.json`.
- The first native attempt checked the mode menu before its catalog was ready and stopped before clicking domain-local Add. It cleaned up its resources. The corrected probe waited for advertised options and passed. This native run exercised mode planning and apply. The separate Provider pre-dispatch feedback adjustment was checked in the browser and did not affect that mode-assignment path.

## 5. User Verification Message
- Windows automation confirmed that clicking Add in Issue Run places a new tab there and settles it with the installed Runner reporting Issue Run. The mismatch and rejection cases were exercised separately in browser simulation. Hub Log keeps the apply receipt while current activity reflects the confirmed mode.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"396","task_workload_id":"16cbc8799e2a43bca06a0b8c3bc9763d"}
<!-- TASK_END_RUNTIME_METADATA_END -->
