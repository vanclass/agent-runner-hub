# Session Report

## 1. Task Info
- Task Number: 607
- Task Title: Verify restart simulations after submission grouping
- Task Title (KR): 제출 그룹화 이후 재시작 시뮬레이션 검증
- Summary: Resolve the three restart simulation failures retained from task 603.
- Summary (KR): 작업 603에 기록된 재시작 시뮬레이션 실패 세 건을 확인하고 해결한다.

## 2. Work Plan
- Use task 603's retained output to identify each failed assertion.
- Add the expected submission metadata to the exact recovery snapshot comparison.
- Trace the replacement crash to workspace persistence and compare against the pre-grouping baseline if the cause remains uncertain.
- Run the three exact Chromium simulations and record their results individually.

## 3. Work Summary
- Blocked recovery used an exact snapshot expectation that omitted `globalRequest`. Added `globalRequest: 1` to the expected single member of the first global submission. The `restoration-failed` outcome, `RECOVERY_IN_USE` detail, and running replacement checks still apply.
- Uncertain recovery had the same omission. The exact member comparison still requires `restoration-uncertain`, the `RECOVERY_RECEIPT_UNVERIFIED` detail, and a running replacement.
- The crash simulation read the legacy `tab.failure` field. The workspace already persisted current crashes in `tab.incidents` as of commit `b80639e`, which precedes the submission-grouping baseline `9d73eca`. The crash assertion and its diagnostic producer and persistence code were already present at that baseline. The revised test checks the latest persisted termination incident for exit code 31 and the original diagnostic text. It still checks the failed replacement, successful recovery receipt, manual recovery flag, exact recovery reference and mode, and zero restored restarts.
- The only implementation edit is in `tests/e2e/runner-restarts.mjs`.

## 4. Validation Evidence
- Task 603's retained `observable_turn.jsonl` for ExecRun `f0f6b484e8ca40faaadd3b87feef4864`, lines 17556–17558, shows two failures at the exact item comparison on line 57 and one failure at the persisted crash comparison on line 101. Both item diffs show the single extra field `globalRequest: 1`. The crash diff shows the missing legacy `tab.failure` object after the replacement had failed with a recovered receipt.
- Compared the crash simulation and its persistence path with the source at pre-grouping revision `9d73eca`. The assertion was identical there, and `RunnerSessions.ts`, `RunnerWorkspace.ts`, `RunnerTabRestoration.ts`, `RunnerTerminationNotice.tsx`, and `RunnerStatusNotifications.ts` had identical bytes across the comparison. This establishes a pre-existing test expectation defect.
- The focused Playwright Chromium run passed all three simulations in 11.1 seconds. Blocked recovery passed in 1.6 seconds, uncertain recovery passed in 874 ms, and replacement crash after a successful recovery receipt passed in 1.3 seconds. The harness retained its result under `test-results/web-app/task-607-restart-regressions/`.
- Exact-byte comparison confirmed the source change is limited to the intended assertions and preserves LF, BOM status, and all non-ASCII bytes. `git diff --check` passed.

## 5. User Verification Message
- The three Chromium restart simulations pass with exact submission membership and persisted crash diagnostics covered. Task 603's native acceptance evidence remains applicable.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"607","task_workload_id":"93511fbc671442d680522a0fcc21da27"}
<!-- TASK_END_RUNTIME_METADATA_END -->
