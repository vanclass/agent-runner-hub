# Task Report

## Task Info
- Task Number: 901
- Task Title: Immediate Runner restart for stopped Issue Runs awaiting input
- Task Title (KR): 입력 대기 중인 중지된 Issue Run의 Runner 즉시 재시작
- Summary: Hub uses authenticated execution ownership for tab and global restarts. Isolated tests confirmed immediate replacement without resuming Work and protected concurrent execution.
- Summary (KR): Hub의 탭 및 전체 재시작에 인증된 실행 소유권 정보를 적용했다. 격리 테스트에서 Work를 재개하지 않고 즉시 교체할 수 있으며 동시 실행 중인 작업은 보호됨을 확인했다.

## Purpose
- Users must be able to restart a stopped Issue Run immediately even when unfinished Work records and required user input remain. Concurrently executing work must remain protected.

## Work
- The Hub decoder in `src-tauri/src/desktop_terminal/control.rs` projects `observation.issue_run_execution_ownership` into `RunnerObservation` in `src/hub/runnerControl.ts`. Each authenticated sample replaces the v1 verdict, even at one Issue revision. An old receipt cannot restore absence after a changed wait, identity or coverage loss. There is no separate cache or polling.
- `RunnerRestarts.restartDecision` serves both request paths. Present ownership defers replacement even for suspended Work. Verified absence can clear only matching retained Issue lifecycle Work in `runnerWork.ts`. Removed the `stoppedIssue` inference from activity, group counts and lack of requests. Issue, revision, wait and Work consistency, live execution, other attempts, delivery, recovery and reserved settlement checks remain. `RunnerSession.verifyRestart` refreshes absence on demand. Admission checks the current session again after asynchronous verification.
- Updated the existing Global Runner restart section of `docs/implementation_specs/runner_terminals.md` to explain the new evidence and recheck. Its index route remains accurate. Applied the AgentRunnerHub `PROJECT_POLICY_INDEX.md` and `runner_information_retrieval_policy.md` to reuse Local Control. Neither the tab nor global menu had registered design guidance. Their layout and ordering are unchanged.
- Hub의 기존 관측 경로에 실행 소유권을 연결하고, 탭과 전체 재시작이 같은 판단을 사용하도록 했다. 화면 상태로 실행 중단을 추정하던 로직을 제거했다. 실행 부재가 확인된 동일 Issue와 리비전의 기록만 예외로 처리하며 교체 직전에 다시 확인한다. Work 기록, 복구, 예약 해제 조건과 메뉴 순서는 유지했다.

## Validation
- Before the Hub decision change, two of six rendered menu cases failed. Attention with retained active Work and absent ownership offered Schedule Restart. Interrupted Work with present ownership offered Restart.
- Final isolated Chromium runs via `npm run test:e2e` passed 18 Issue cases and 27 related regressions in `runner-restarts.spec.mjs`, `runner-tab-menu.spec.mjs` and `runner-navigation-drag.spec.mjs`. With 14 waiting groups, no execution, required input, idle Interpreter and no mixed counts, Resume Work remained visible. Clicking Restart replaced only the targeted fixture Runner, kept the draft, issued no resume and left no pending reservation. Global restart replaced the intended process once, preserved the draft and sent no command or submission. Both retained starts and admissions passed.
- Present and unknown ownership with active Work offered Schedule Restart. Scheduling left the original process open and the reservation cancellable. With interrupted Work, present still deferred and missing or unknown evidence was unverified. Checked both ownership transitions at revision 23, stale and mismatched samples, changed waits, lost coverage, session replacement and execution starting during refresh or before admission. The initial replay assertion ran after a fixture inventory reply supplied a new sample. Moving it before the reply verified that stale absence stayed invalid.
- Regression checks included cancellation, whole-Work settlement, release and post-run actions, idle and suspended Task behavior, menu order and domain movement. `node tools/hub-native.mjs test --test-filter issue_execution_` passed both Rust checks. `npm run build` passed with a chunk-size advisory. Diff whitespace and localized UTF-8/LF checks passed.
- These observations used simulated transport and native protocol fixtures. No live Runner was observed or interrupted. No remaining blocker was found in the tested path. A connected installation still needs the published, current ownership sample and complete Work coverage.
- 변경 전 메뉴 오류 두 건을 재현했다. 수정 후 Chromium 격리 테스트 45건과 Rust 테스트 2건이 통과했고 빌드도 성공했다. 14개 그룹이 입력을 기다릴 때 Resume Work와 Restart가 표시됐다. 탭과 전체 재시작 모두 예약이나 자동 재개 없이 해당 Runner를 교체하고 초안을 유지했다. 실행 중이거나 소유권이 불명확한 활성 Work는 Schedule Restart로 보호했다. 실제 연결된 Runner는 관찰하거나 중단하지 않았다.
