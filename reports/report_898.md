# Task Report

## Task Info
- Task Number: 898
- Task Title: Restart stopped Issue Runs without waiting for retained Work
- Task Title (KR): 중단된 Issue Run의 작업 기록을 유지한 채 Runner 즉시 재시작
- Summary: Verified stops now allow immediate tab and global restart. Active execution and ambiguous group activity remain protected.
- Summary (KR): 실행 중단이 확인되면 탭과 전체 재시작 모두 즉시 진행됩니다. 실행 중이거나 다른 그룹의 실행 여부가 불분명한 경우에는 기존 보호를 유지합니다.

## Purpose
- Users must be able to restart an interrupted Runner immediately when its work has stopped. Scheduling a restart in this state can leave the request waiting for execution that is no longer progressing.

## Work
- In the reproduced case, Runner reported suspension with no live owner and an idle Interpreter. An admitted, nonterminal `issue_lifecycle` record still said `active`. In `src/hub/runnerWork.ts`, `attemptExecution` classified it as running. That result reached `restartEvidence`, so `restartDecision` deferred even though `executionActive` was false. Task recovery supervision and Resume Work did not cause the deferral.
- For new tab and global requests, `src/hub/RunnerRestarts.ts` passes fresh, complete Issue observations to RunnerWork. It treats only matching retained lifecycle starts or admissions as stopped when activity is idle or suspended, the Issue ID and revision agree across Work, Interpreter and user action, and execution evidence is clear. Other attempts remain independent. Existing reservations keep whole-Work checks. Verification, recovery, cleanup, assignment, tab removal and menu ordering are unchanged.
- Updated the existing Global Runner restart section in `docs/implementation_specs/runner_terminals.md`. Its `IMPLEMENTATION_SPEC_INDEX.md` route remains valid. Extended `tests/e2e/runner-restarts.spec.mjs` and `tests/e2e/runner-tab-menu.spec.mjs`.
- Applied AgentRunnerHub's `PROJECT_POLICY_INDEX.md` and `runner_information_retrieval_policy.md`. Both commands reuse current observations without extra requests. The Product had no registered web UI design domain for either command.

## Validation
- Before the fix, the isolated Chromium menu test failed with Schedule Restart while Resume Work was visible. After the fix, both the retained-start suspension and the input request with interrupted Work showed Restart. The fixture supplied zero active and fourteen suspended groups. Clicking Restart closed only the selected fixture process, opened a successor with the same draft, returned the menu to Restart and sent no resume command.
- The global fixture used the producer's non-mixed shape without group counts. Both retained-start and retained-admission cases completed one replacement with no pending reservation. A group starting during verification instead left one cancellable reservation and no closure.
- `npm run build` passed with a Vite chunk-size warning. All 33 focused Chromium tests passed via `npm run test:e2e` in the two restart and tab menu files. Coverage included live and mixed activity, uncertain or mismatched evidence, idle and suspended Task behavior, cancellation, release and post-run settlement, failed cleanup, startup failure and recovery. Checked the specification route and links, reviewed the shared admission path and verified localized LF edits with `git diff --check` and byte comparisons.

## Findings

- Exact live-session attribution remains unverified. No live Provider or user process was exercised. Runner's `issue_run/user_action.py` skips group-owner sampling when input is required, `issue_run/activity.py` reports attention before counting groups, and `lifecycle.py` omits group counts outside mixed activity. An idle Interpreter alone cannot rule out executing Workers. With required input and still-active Work, the no-count fixture remained deferred. Resolving that case requires current group execution evidence from Runner Local Control, outside this Hub change.
