# Session Report

## 1. Task Info
- Task Number: 393
- Task Title: Persist authoritative subsequent Runner work after uncertain recovery
- Task Title (KR): 불확실한 복구 이후 Runner의 새 작업 참조 저장
- Summary: Preserve unresolved recovery intent until Runner establishes the exact connected reference for deliberately admitted subsequent work.
- Summary (KR): Runner가 새로 시작한 작업의 정확한 연결 참조를 확인할 때까지 미해결 복구 참조를 유지한다.

## 2. Work Plan
- Trace Runner's admission and connected-context evidence through reconciliation and the existing workspace persistence owner.
- Allow an exact authoritative subsequent workload to supersede unresolved history in either delivery order while preserving interrupted recovery and failure-evidence retirement.
- Update affected implementation specifications and run focused persistence and restoration checks. Reuse completed native evidence and record any remaining native limitations.

## 3. Work Summary
- RunnerRecovery now matches an authenticated connected reference against RunnerWork's admitted workload in the same session and generation before replacing an unresolved attempting or partial record. Either observation can arrive first. A newer connected result or connection invalidation supersedes the pending observation.
- The workspace writer still commits the run mode and exact reference together. Same-reference adoption, ordinary Runner recovery commands, and subsequent-work retirement of earlier failure evidence keep their existing paths.
- Updated the durable recovery contract in [Runner terminals](../docs/implementation_specs/runner_terminals.md). The existing implementation specification index already routes to it. Applied the AgentRunnerHub Project Policy Index and Runner Information Retrieval Policy to reuse the evidence already held by RunnerControl.

## 4. Validation Evidence
- TypeScript compilation and `git diff --check` passed. The focused Chromium run passed all six selected cases. It verified persistence and restart targeting for Pure Direct, TaskRun, and IssueRun, both observation orders, retention after conflict or unrelated evidence, exact interrupted-adoption reconciliation, and failure-evidence retirement. The first browser run reached persistence but its fixture held startup on reload. The passing run exercised restart with the saved reference. [Chromium results](../test-results/web-app/b705db6c-f2fe-466d-ad59-f01d9aa39f71/report/index.html)
- Reused [report 391](report_391.md) for native parallel Direct recovery, startup-path and instance-isolation evidence, [report 392](report_392.md) for native failure retention and interrupted Pure Direct recovery, and [report 129](report_129.md) for native TaskRun adoption.
- Actual Windows startup beyond the former deadlines remains unverified. Existing native probes observe ordinary readiness and the retained controlled-clock browser test provides the delayed condition. No representative native delay was available through those paths.
- Fresh native IssueRun adoption remains unverified. The native exact lifecycle check observes an explicitly supplied reference without adopting it. No isolated native IssueRun adoption target was supplied, and the earlier disposable fixture projects were detached. No additional native environment was created.

## 5. User Verification Message
- After uncertain recovery, Hub keeps the historical reference until Runner admits subsequent work and establishes its matching connected reference. The Chromium restart cases recovered the new exact workload without sending an instruction during recovery. Native delayed startup and fresh IssueRun adoption remain open.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"393","task_workload_id":"7edc01d40e0c4e9bb39e46c66daed356"}
<!-- TASK_END_RUNTIME_METADATA_END -->
