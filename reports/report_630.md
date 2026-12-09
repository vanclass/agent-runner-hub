# Session Report

## 1. Task Info
- Task Number: 630
- Task Title: Correct quota reset cycle and refresh attribution
- Task Title (KR): 할당량 초기화 주기 및 갱신 시도 집계 수정
- Summary: Attribute refresh attempts using dispatch and observation timing and register newly observed overdue reset deadlines with the existing retry policy.
- Summary (KR): 요청 시작 및 관측 시각으로 갱신 시도를 집계하고 기존 재시도 정책으로 기한이 지난 새 초기화 주기를 등록한다.

## 2. Work Plan
- Trace the shared reset coordinator, account refresh lifecycle, and sidebar state projection.
- Reproduce stale in-flight refresh attribution and overdue cycle registration with the account usage test clock, then correct both in the existing coordinator.
- Update the owned specifications, run the affected account usage tests, and check available local runtime evidence for the original Claude symptom.

## 3. Work Summary
- `AccountQuotaResets` binds each request to the active five-hour and weekly cycles at dispatch. For each still-current cycle, a request spends an attempt if it was dispatched when the attempt was due, or if its accepted reply contains applicable quota evidence sampled at or after the scheduled time. A failed or unresolved due request spends the attempt. A reply that registers a replacement cycle leaves the new cycle's initial attempt available.
- A different valid deadline creates a cycle even if its reset time has passed. The existing account-level scheduler dispatches immediately when that deadline's initial delay has elapsed. Repeating the current exhausted deadline preserves exhaustion. The same timer and in-flight account requests serve both Providers and both quota windows.
- `AccountUsageOperations` keeps the observation merge, push reconciliation, manual refresh and separate reset-credit behavior. The approved schedule remains five seconds after reset, followed by delays of 10, 30 and 60 seconds measured from completion, with at most four automatic attempts per cycle.
- Checked the exact AgentRunnerHub project policy index and applied the Runner Information Retrieval Policy. Updated the existing `docs/implementation_specs/account_usage.md` contract. Its implementation specification index still points to both source owners and the focused `tests/e2e/account-usage.mjs` coverage.

## 4. Validation Evidence
- Before the fix, all four new controlled Chromium regressions failed at the missing dispatch. The Claude manual refresh sampled 0% one second before reset and completed one second after the automatic attempt was due. The fixture recorded one request where two were expected. A shared Codex request sampled both windows before the weekly attempt and likewise suppressed the expected second request. Newly observed overdue deadlines produced no new automatic request after either recovery or exhaustion.
- After the fix, the same scenarios passed. The Claude meter stayed at 0% while the due automatic request was running, then moved to 78% and cleared the stale countdown and refresh status. The staggered Codex windows kept independent attempt accounting, including an unknown result on a due request and one later reply fresh enough for both windows. A repeated exhausted deadline left the request count unchanged.
- The TypeScript and Vite build passed. The focused Chromium run passed all 19 checks, comprising 17 account usage and sidebar cases and two related restart-panel cases. It covered the initial five-second delay, completion-relative retries of 10, 30 and 60 seconds, four automatic attempts, pushed recovery, observation ordering, manual refresh, coalescing and reset credits. The test report is under `test-results/web-app/592f1b99-c4b1-4a97-9ce0-e5f7c10c6bc5/report/index.html`.
- Checked the prior task report, retained TaskRun artifact locations and the local Hub event-log location for evidence of the original Claude incident. No authenticated incident observation or refresh receipt was available. Live Claude rollover timing and the original symptom remain unverified. The separate Runner event-precision finding is outside the Hub correction.

## 5. User Verification Message
- A stale in-flight refresh now leaves the due quota attempt available, while a fresh shared reply can cover both applicable windows. Newly observed overdue deadlines start a fresh bounded retry sequence. The Chromium fixture verified the resulting sidebar percentages and refresh states. Live Claude behavior remains unverified.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"630","task_workload_id":"a1f19e749f624eb7a3b5256e780e098e"}
<!-- TASK_END_RUNTIME_METADATA_END -->
