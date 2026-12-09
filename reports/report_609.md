# Session Report

## 1. Task Info
- Task Number: 609
- Task Title: Automatically restart Runners after their work settles
- Task Title (KR): 작업 종료 후 러너 자동 재시작
- Summary: Trace and repair deferred Runner restart admission so one global request replaces each captured Runner after verified settlement.
- Summary (KR): 전체 재시작 요청 한 번으로 작업이 종료된 러너가 검증을 거쳐 자동으로 교체되도록 대기 상태의 처리 흐름을 수정합니다.

## 2. Work Plan
- Reproduce the pending restart with Task Run completion through the existing Hub test path. Trace Work, control and recovery observations into restart verification. Correct the event-driven wakeup for visible and standby reservations, then verify settlement order, duplicate suppression and replacement preservation. Run the focused Windows native path with the installed Runner and update the affected specifications.

## 3. Work Summary
- Reproduced the stuck reservation in the Hub with simulated native transport. Restart All captured an active Task Run. After terminal Work arrived, verification saw a retained workflow. The authenticated release arrived before that deferred verification returned. The scheduler sampled the newer ready state as its wait baseline and stayed pending. A separate probe confirmed that a false-to-true ready edge was also ignored when the key was nonempty and unchanged.
- Verified the observation chain from Work and authenticated control through RunnerControl, including connected recovery updates, into RunnerSessions.changed() and RunnerRestarts.observe(). RunnerRestarts now preserves the observation at the blocking check and independently honors readiness transitions. Its comparison uses material Work, control, recovery, configuration, reference and ownership facts. An unchanged failed inspection remains deferred.
- Applied the same checkpoint to individual and standby restart verification. Standby admission now matches its existing reusable-idle guard and rechecks ownership after verification, including failed inspections. Verified process release, replacement and recovery still run through their existing owners.
- Reproduced a related visible disconnect race in the focused fixture. An original Runner could become unavailable after the initial guard and the reservation could remain pending. Ownership and availability are now checked again after verification and recovery capture. The reservation settles as unconfirmed without launching a successor.
- Extended the restart regressions for opposite settlement orders, staggered completion under one global request, Pure Direct Run and the in-flight race. Corrected the presentation-provenance test setup to seed the legacy record it exercises. Added a Windows probe to the existing native harness.
- Updated the existing Runner terminal and native automation specifications and linked the new probe from the project specification index. The AgentRunnerHub policy index was checked. Its information retrieval leaf did not govern this scheduling change.

## 4. Validation Evidence
- **Simulated transport reproduction.** Before the fix, the unchanged-key test produced one verification instead of two. The Task Run race drove the original Runner through real Hub Work and authenticated readiness handling against simulated transport. It timed out with zero replacements despite release. The corrected test explicitly observed Idle and restart eligibility before allowing the first verification to return. The original PTY then closed once and one replacement settled.
- **Focused regression.** All 62 selected Chromium cases passed across two runs. The first invocation hit its 120-second suite limit after 50 passes, and the remaining 12 passed separately. The final 14-case rerun passed after the disconnect guard was added. It included the new disconnect test, which previously timed out and now settles unconfirmed with no close or replacement. Coverage included unnamed and named tabs, settings, drafts, styled output, recovery, independent standby replacement and cancellation, failures, shutdown, removal, and unresolved inspections. One global request restarted the idle neighbor first, then each of two busy Task Runners after both settlement observations arrived, with no pending reservations and stable tab identity, names and order.
- **Build and integrity.** TypeScript and Vite built successfully. TypeScript checking passed again after the final guard change. Verified no whitespace errors or line-ending drift, and confirmed probe registration and affected specification links.
- **Installed Windows Runner.** The isolated WebView2 runner passed `restart-operation-panel`. It exercised native visible and standby replacement, retention of the pending guarded Runner, cancellation and removal of the operation. This build preceded the final disconnect-only guard. The native test did not exercise that guard.
- **Unverified Windows acceptance.** `task-deferred-global-restart` stopped at readiness with `Installed Runner has external Task settlement notifications configured.` The background Hub and listener settled and the fixture resources were released. The case did not submit a Task Run. The exact active Task Run completion, automatic replacement and pending row retirement sequence on the installed runtime remains unverified. The existing installation-scoped notification transport has no isolated per-probe destination exposed by this harness. Native evidence is in `temp/native-probe/a0364401-d8fd-4c52-b48f-4f07cf2f2166`.

## 5. User Verification Message
- The focused Hub tests confirm one restart request replaces each Runner once its work and control state settle. The installed Windows Task Run sequence remains unverified. Run `npm run test:native:probe -- --case task-deferred-global-restart --runner-root <installed-root>` with a configured Runner installation that has no external Task settlement notifications.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"609","task_workload_id":"3638ca02db34469bac7992a664439305"}
<!-- TASK_END_RUNTIME_METADATA_END -->
