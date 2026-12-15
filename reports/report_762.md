# Session Report

## 1. Task Info
- Task Number: 762
- Task Title: Recover uncertain Design Run registrations
- Task Title (KR): 디자인 실행 등록 결과가 불확실할 때 복구 지원
- Summary: Separate active registration from unknown outcomes and restore explicit Runner recovery without replay.
- Summary (KR): 등록 진행 상태와 결과 미확인 상태를 구분하고 중복 실행 없이 Runner 복구 명령을 지원한다.

## 2. Work Plan
- Trace Local Control evidence through tab state, command admission, presentation and session changes.
- Inject lost acknowledgements and failed status checks, then correct duplicate protection, reconciliation and explicit recovery.
- Update the specification and run focused browser, shared mode, native and available Runner checks in isolation.

## 3. Work Summary
- Reproduced two false locks on 7b0d6617. Runner Local Control releases the dispatch gate in finally even when it emits RUN_DISPATCH_UNKNOWN. The Hub interpreted every missing or unknown outcome as active and recorded reconciliation before request admission. The command and submission gates then rejected recovery. Lost admission also left generic delivery uncertainty in control availability.
- RunnerTypedRun now distinguishes pending dispatch, uncertainty and verified completion on the existing per-tab attempt. A single bounded status check correlates the status request with the original invocation and consumes usable results. Coverage restoration or explicit action can request missing evidence. Failures retain diagnostics. No automatic invocation retry, polling or Hub journal was added.
- RunnerCommands checks the current authenticated selection after awaiting reconciliation and routes recovery through the normal command channel. A known active registration still prevents dispatch. A newly confirmed publication avoids an unnecessary resume. Runner remains authoritative for discussion ownership, rejection, durable recovery and the final revision. The Hub preserves the duplicate guard through uncertainty, retires recovered or replaced ownership and checks retained input tickets.
- Updated English and Korean Design feedback, composer and tab availability, shared receipt handling and the existing Design Run section of docs/implementation_specs/runner_terminals.md. IMPLEMENTATION_SPEC_INDEX.md already routes to it and tests/e2e/design-run.spec.mjs. Verified the links and reviewed the documented behavior against Hub and native control owners.
- Applied the AgentRunnerHub PROJECT_POLICY_INDEX.md and runner_information_retrieval_policy.md. Cached events and receipts are reused. Explicit recovery shares any outstanding query and checks current command availability when invocation evidence cannot settle the outcome. The status check precedes command admission because it can establish completion and prevent unnecessary dispatch.

## 4. Validation Evidence
- Controlled Chromium failure injection initially failed both new assertions on the original Hub. The menu showed Registration pending instead of the dispatch or lost acknowledgement cause. Final npm run test:e2e for design-run.spec.mjs passed all 20 tests. The suite includes mounted composer and menu interaction with synthetic transport, plus focused owner checks for timeout, single outstanding status, delayed observation and restored input. Verified one invocation through recovery, blocked active resume, visible Runner rejection, disabled replay, same-subscription status retry, coverage restoration, generation and session changes, tab isolation, empty reselection and publication revisions.
- The initial combined 362-case browser selection reached the two-minute run deadline after seven Brief fixture failures, leaving 355 unexecuted in that attempt. Replaced the oversized selection with affected tests. Updated stale Brief test ports, transport timing import and assertions for current unsent, rejection and blocked-retry semantics without changing RunnerBrief. Fixed two new test syntax errors during authoring. All 10 brief-initiation tests passed. A focused shared run first passed 15/17. Restored non-Design unknown delivery wording and checked the current epoch and ticket in the slash-command assertion. All 17 then passed across Brief submission, command ordering, tab menus, composer, Single Entry, navigation, recent work and Subagent roles. No full browser suite claim.
- Native Windows Tauri control validation passed 9 Rust run_tests including the added unknown outcome round trip, and 2 control_handles authenticated ConPTY tests with a dedicated Python protocol fixture. Cargo was available under the user profile. A locked attempt lacked a checkout lockfile, so used the offline cache. Updated the native fixture for three missing Recover fields after E0063. Removed the generated lockfile and empty fixture directory.
- Real Runner production code with disposable Git projects and controlled Advisor replies passed tests.test_design_run.DesignTests.test_control, test_recovery and test_interaction. These verify Local Control invocation, status and command recovery, lost publication acknowledgement without duplicate commits and refusal to consume a new discussion. A separate probe injected failure after admission and loss of the dispatch reply. It observed RUN_DISPATCH_ACTIVE during dispatch and RUN_DISPATCH_UNKNOWN with outcome_unknown true after the exception. Reselecting just the domain failed because /clear reset the project. With /target and /domain reselected, /resume published revision 0d3de69bec8fe7e6bd364505620eff4f6342f7dc matching the disposable project's Git HEAD.
- npm run build passed with the Vite large-chunk warning. Git diff whitespace, LF, UTF-8, localized text and specification links passed. No packaged desktop window, live provider, production publication, macOS or Linux execution was verified. The native and real Runner checks are separate from the mounted Hub transport simulation.

## 5. User Verification Message
- In an interrupted Design Run, inspect the Design status and Runner terminal. Use /resume in the original discussion or reselect the same project and domain in an empty discussion. Confirm that the final revision matches the project publication. Runner may reject recovery if another discussion owns the work or no interruption exists. Without a correlated invocation or verified recovery, the Hub continues to guard against duplicate registration.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"762","task_workload_id":"c288cdda68bf45b5a8d19fded0cd696c"}
<!-- TASK_END_RUNTIME_METADATA_END -->
