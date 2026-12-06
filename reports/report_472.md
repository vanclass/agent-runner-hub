# Session Report

## 1. Task Info
- Task Number: 472
- Task Title: Simplify automatic Runner recovery in Hub
- Task Title (KR): Hub의 Runner 자동 복구 간소화
- Summary: Verify the installed Runner's exact Task Run recovery contract, then use the authoritative recovery receipt to restore the existing Hub tab.
- Summary (KR): 설치된 Runner의 Task Run 복구 계약을 먼저 검증하고, Runner의 복구 결과로 기존 Hub 탭을 복원한다.

## 2. Work Plan
- Exercise authenticated recovery.recover against the normally installed Runner using a saved Task Run reference and unrelated malformed inventory. Stop Hub implementation if the Runner contract fails.
- After verification, simplify recovery admission and receipt handling while preserving workspace persistence, uncertain-attempt reconciliation, and Direct handoff correlation.
- Update focused recovery tests and the terminal specification, then verify the reported Task Run symptom in a dedicated native Hub profile.

## 3. Work Summary
- The old Hub flow sent `recovery.observe`, checked eligibility, ownership, disposition and mode, then sent `recovery.recover` and waited for readiness and `recovery.current` to confirm success.
- The new flow waits for the attached Runner's authenticated `INTERACTIVE_READY` state, saves `attempting`, and sends one `recovery.recover` with the complete persisted reference. Hub validates the correlated receipt and saves Runner's actual mode. A matching newer connected event can supply lifecycle status.
- `recovery.current` remains available for prior-attempt reconciliation, definitive absence, ordinary connected status and safe release. Hub retains unresolved references and codes. Confirmation-required results direct the user to `/recover`.
- The existing tab and workspace owners still hold identity, order, history, persistence and process lifecycle. Workload Management keeps its own `recovery.adopt` confirmation flow. Updated the terminal specification and focused tests. Runner source stayed unchanged.
- Applied the AgentRunnerHub Project policy index and its Runner Information Retrieval policy to the request path.

## 4. Validation Evidence
- Installed Runner API gate passed before source edits. At `INTERACTIVE_READY`, generation 2 request 11 sent exactly `{"operation":"recovery.recover","api_version":1,"reference":{"family":"task-run","repository_namespace":"project-3b37ffe0b83e81a94ef19596","task_number":"1","task_workload_id":"2ff5a9bd649245709f55d7a0afbd517b","version":1}}`. The authentic completed receipt was `accepted`, `recovered`, and `task-run`, with the exact reference, `outcome_unknown=false`, and displayed history. The probe supplied neither a Project argument nor an observation preflight. Evidence is in `temp/472-native-api-saved-reference.log`.
- Both the API and native Hub probes used the same suspended Task from a disposable local SVN Project. During recovery its inventory contained a malformed sibling state and a malformed same-number Task header in a separate Project lane. The normal installed Runner and the existing isolated Hub profile harness produced the receipts. The two malformed entries were fixture inputs, and the probe removed them after execution.
- Current Windows Hub native acceptance passed. On restored tab `07cc8308-d86a-44ea-a1f5-53168377ed53`, generation 3 request 4 was the only recovery operation recorded in the replacement session. The completed result preserved the exact reference and `task-run`. Hub persisted the reference and mode together, kept the same tab and replayed history. The displayed window showed Suspended and recovery completion. `RECOVERY_DISCOVERY_INCOMPLETE` was absent. The Runner reported `TASK_SUSPENDED`, with no live execution, work submission or `/resume` request. Evidence is in `temp/native-probe/f5997b0c-9210-4958-9e8a-d94eba98b4a1/472-native-automatic-recovery/evidence.json`.
- The exported original Hub also showed Suspended on the same owned fixture with the current installed Runner. Its generation 3 snapshot showed the additional `recovery.current` request 10 while the updated Hub recorded only `recovery.recover` request 4. The reported `RECOVERY_DISCOVERY_INCOMPLETE` message did not reproduce in the baseline window. The current acceptance verifies the corrected request path and the absence of that message on this fixture. Baseline evidence is in `temp/node_modules/472-baseline/temp/native-probe/9f64d47c-adef-47a4-a590-20dcfb744da5/472-native-original-recovery/evidence.json`.
- Initial reference acquisition on the original test tab used ordinary connected-context observation. Native acceptance observed pause and process state through `runner_observe` independently of recovery. Focused fixtures exercised `recovery.current` before retrying an uncertain attempt, confirmation of an already connected exact reference, authoritative absence and safe-release checks.
- The final focused Chromium run passed 79 cases with the simulated native bridge. It covered all four modes, same-tab historical replay, ordered recovery and reconciliation, result codes, workspace rollback, and Workload Management selection and confirmation. Results are in `test-results/web-app/ce17bd75-6926-499b-a6db-c87aeebec715/`. TypeScript, the English and Korean catalog checks, and the native frontend builds passed.
- The broader run included an existing startup-draft test that timed out waiting for the simulated launch failure message. The same assertion timed out against the exported unmodified Hub revision. The test sends no recovery request or saved reference. Its result was excluded from the focused rerun and remains a baseline failure.
- Focused Rust recovery protocol tests passed 11 cases. They covered capability admission without observation or reference-capture operations, exact result correlation, Direct successor handoff and selected-workload adoption. Three separately gated installed-Runner tests were ignored by that command. The native API and displayed-window evidence came from the dedicated probes above.
- Issue Run, Direct Run and Pure Direct Run passed the synthetic coverage. The installed-Runner GUI acceptance in this task exercised Task Run. The other modes and the macOS host remain unverified through an installed Runner window.
- The fixture Runner sessions and native Hub owners settled. The disposable Project was detached through Runner after removing the injected malformed records.

## 5. User Verification Message
- Verified automatic Task Run recovery in the displayed Windows Hub against the normally installed Runner. The saved tab returned to the suspended Task Run with its history and explicit continuation available.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"472","task_workload_id":"65dba11ad0064a1eb397b9d5d0683d32"}
<!-- TASK_END_RUNTIME_METADATA_END -->
