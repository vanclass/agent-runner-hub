# Session Report

## 1. Task Info
- Task Number: 319
- Task Title: Retain failed queue input and allow explicit Run submissions
- Task Title (KR): 제출 실패 입력 보존 및 명시적 실행 허용
- Summary: Preserve earlier failed text and attachments alongside newer drafts and allow a new explicit Run after a definitive rejection.
- Summary (KR): 이전 제출이 실패해도 최신 초안과 함께 원문과 첨부를 보존하고, 거부가 확정된 뒤 명시적으로 요청한 실행을 허용한다.

## 2. Work Plan
- Trace failed-item settlement and attachment ownership in Runner and Single Entry, then add recovery through the existing composers.
- Trace Brief and typed Run dispatch, remove the definitive-rejection blocker, and retain unresolved request and attachment constraints.
- Reconcile the affected specifications, exercise focused regressions, and use the configured Windows Runner and supported Hub path for one representative whole-IssueRun completion check.

## 3. Work Summary
- Runner and Single Entry retain failed text and unregistered attachments in memory when an intervening edit prevents automatic restoration. Restore failed draft returns that input to an empty composer for editing. Bound reference attempts stay with their originating Runner for existing reconciliation.
- Runner restart transfers recoverable local input to the replacement for the same tab. A removed tab with failed drafts cannot be recycled into a different tab.
- Brief dispatch now derives its block from an unresolved result. A definitively rejected, non-started, or provably unsent Run releases that block. An explicit new Run uses the existing dispatch path without restaging the Brief.
- Updated the existing specification in `docs/implementation_specs/runner_terminals.md`. The existing index route covers `runnerSubmission.ts`, `RunnerSessions.ts`, `singleEntry.ts` and `RunnerBrief.ts`. Added focused coverage in `tests/e2e/attachment-outcomes.mjs` and `tests/e2e/brief-submission.mjs`.
- Checked the exact AgentRunnerHub `PROJECT_POLICY_INDEX.md` and applied `runner_information_retrieval_policy.md` to the changed Run dispatch decision. The change uses existing receipts and introduces no new retrieval.

## 4. Validation Evidence
- `npm run build` and `npm run test:i18n` passed. The changed source, locale and specification files preserve their original UTF-8, BOM and LF profiles. `git diff --check` passed.
- All 19 selected Chromium checks passed. Runner and Single Entry kept a newer draft and selection intact, then restored the earlier exact text, file path and pasted PNG. An explicit `/run` reached Runner after rejection without another `brief.stage`; an unresolved Run stayed fenced. The whole-IssueRun terminal evidence and next submission also passed with simulated Runner responses.
- The two attachment recovery regressions passed again after the final ownership and restore adjustments.
- The Windows native Hub build and ordinary native library check passed. The background Hub used the configured installation at `D:/Codex/agent-workspace` and received an accepted Brief stage and an accepted Run request 17 with verified initiation. The native probe matched an empty pre-start ID and failed to follow the live IssueRun by ID. The exact submitted Brief is retained under `runs/workloads/issue_runs/ir-166` and independently identifies the run. Runner recorded completed Interpreter work and requirement validation, then stopped at `planner_invocation_pending` without terminal metadata. The four-minute probe ended with orderly Hub teardown. Whole-IssueRun completion, subsequent editability and submission therefore remain unverified on the installed path. No second IssueRun was submitted.
- Native probe evidence is in `temp/native-probe/430d42ab-4e60-4e76-84b5-654282ad615e/issue-composer-completion-319/evidence.json`. The retained Runner evidence for the pending Planner is `ir-166/state.json` and `ir-166/transitions.jsonl` under the installed Runner's canonical IssueRun directory.

## 5. User Verification Message
- When a submission fails while you are editing newer input, finish with the newer draft and its attachment selection before choosing Restore failed draft. Registered attachments remain on the Runner that owns their references.
- After a definitive Run rejection, type and submit `/run` on the Runner with the staged Brief to ask Runner to evaluate a new request.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"319","task_workload_id":"0242ab14ca6a4b1792547c42829aae6c"}
<!-- TASK_END_RUNTIME_METADATA_END -->
