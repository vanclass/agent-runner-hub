# Session Report

## 1. Task Info
- Task Number: 717
- Task Title: Correct fresh Pure Direct Run recovery notifications
- Task Title (KR): 새 Pure Direct Run의 복구 알림 오류 수정
- Summary: Trace connected observations through the Hub and separate continuation uncertainty from failed recovery.
- Summary (KR): Hub의 연결 상태 관찰 경로를 추적하고 이어가기 정보 미확인과 복구 실패를 구분한다.

## 2. Work Plan
- Compare local execution records and Runner contract with Hub work admission, reference capture and tab status.
- Correct classification and reconciliation in existing owners while preserving exact recovery and historical evidence.
- Exercise active and settled Single Entry presentation, persistent uncertainty, dismissal and restoration. Separate fixture evidence from live observations.

## 3. Work Summary
- A local Direct timeline for session `20669b8799892825d63c6b4b22b1fc57`, generation `1568dba93ac44f26a351070141674eb4`, shows allocation and submission at 15:34:36 UTC on 2026-12-14, binding at 15:34:38 and completion at 15:36:08. The execution record has policy off and turn status completed. The retained binding names that execution. This establishes the timing window. It does not identify the reported tab or prove which events that tab received.
- Runner's `src/runner/recovery/lifecycle.py` functions `_connected_direct` and `observe_connected` report unverified continuation when an execution exists without usable binding or source evidence. `src/runner/lifecycle.py` publishes the current observation on recovery changes after work updates. This is separate from exact recovery admission. No producer defect was established and no Workspace changes were made.
- Hub routed both the current reply and changed event into `RunnerRecovery.applyConnected`. Given saved mode context, the generic unverified branch called `fail`. The tab retained a recovery incident even after valid capture cleared the failure field. The two visible symptoms were reproduced in Chromium before editing production code.
- RunnerRecovery now classifies the Pure Direct connected observation separately. RunnerSession supplies confirmed active work from the existing Work owner. RunnerStatusNotifications projects a dismissible English or Korean continuation warning when unresolved outside active execution. Verified capture reconciles the warning and older untargeted observation notices. Targeted recovery history, eligibility, exact reference writes, recovery requests and admission matching retain their owners. No extra retrieval or polling was added.
- Checked AgentRunnerHub PROJECT_POLICY_INDEX.md and runner_information_retrieval_policy.md. Updated existing `docs/implementation_specs/runner_terminals.md` and `native_automation.md` through IMPLEMENTATION_SPEC_INDEX.md to describe the notification distinction and the focused native variant. Existing routing still covers the same owners. Checked the Single Entry and semantic-work links and compared the descriptions with the capture, presentation and dismissal paths.

## 4. Validation Evidence
- Project Chromium preparation and `npm run build` passed. Before the fix, test run `6c5aecfc-fc40-42fb-bf94-68d9995c9f6b` found one matching incident during active work and still one after successful settlement and exact reference persistence.
- Focused `npm run test:e2e` runs `3e6ffc37-a595-46e7-a8ff-d9494f23917b` and `e336c76e-b872-4dd8-bee6-dc144b2621c9` passed nine checks. In `tests/e2e/single-entry-work.spec.mjs` the actual Hub composer and mounted status stack with simulated Runner events showed zero matching incidents during active Pure Direct work and after capture and success. Without capture the settled tab showed the continuation warning, expandable code and subsequent removal on authoritative evidence.
- `tests/e2e/runner-auto-recovery.spec.mjs` exercised cold restoration, targeted history with the same code, unrelated incident survival, dismissal without losing the current reference, unverified receipts and subsequent Pure Direct admission. `tests/e2e/recovery-lifecycle.spec.mjs` checked same-code current versus rejected recover, successor receipts, dismissal fencing, conflicts, stale results and failed saves.
- Native scripts passed Node syntax checks. The new `npm run test:native:probe -- --case single-entry-fresh-continuation --runner-root D:\Codex\agent-workspace` case in `tests/native/webdriver/semantic-work.mjs` registered through `tools/native-probe/hub.mjs` stalled during Windows toolchain preparation before submission. PowerShell startup also stalled independently with no profile and a separate working directory. Cancelled the probe, verified its owner had exited with zero writers and removed its stale checkout lease and empty attempt directory. No native active or settled WebView observation was obtained. Fixture results do not verify installed Runner event ordering.

## 5. User Verification Message
- The Hub renderer passed the fresh-run and recovery checks. Live Windows verification remains open until PowerShell startup works for the managed native probe. The expected result is no recovery failure during normal execution or after successful capture, with a continuation warning if evidence remains unavailable.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"717","task_workload_id":"ccda207f02c643e6b776e146278f507b"}
<!-- TASK_END_RUNTIME_METADATA_END -->
