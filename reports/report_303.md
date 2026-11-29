# Session Report

## 1. Task Info
- Task Number: 303
- Task Title: Simplify Hub communication with Runner
- Task Title (KR): Hub와 Runner 간 통신 간소화
- Summary: Remove redundant observations and admission checks, retain confirmed sidebar status across refreshes, and isolate individual observation failures from the control connection.
- Summary (KR): 중복 조회와 실행 조건 검사를 제거하고, 갱신 중에도 마지막으로 확인된 상태를 표시하며, 개별 조회 실패를 제어 연결 장애와 분리한다.

## 2. Work Plan
- Trace observation, event delivery, command results, and the assignment and reuse paths to identify which consumers need fresh Runner data.
- Simplify Hub decisions while preserving Runner admission, local ownership, delivery synchronization, and the existing log and Activity surfaces.
- Reconcile affected specifications and run focused tests. Use the configured Runner for applicable native checks and record any acceptance gaps.

## 3. Work Summary
- Removed the unused Codex provider notification subscription, native payload projection, frontend handler and test-only listener. Sequence gaps and `events.incomplete` still retire the subscription and trigger bounded resubscription and baseline synchronization.
- Removed the matching slash-command availability checks in TypeScript and Windows transport. Runner decides command eligibility and work admission. Hub still validates the command envelope, consumes exact receipts, and preserves pending delivery and session ownership. Runner output uses the original terminal stream. Activity reports Hub communication and delivery failures.
- Removed forced observations around the same assignment, reference scans and successful settings continuations that already have a command observation. Reuse reads the existing covered view and Runner’s release projections and checks pending references. Work submission retains verified settings, exact ownership and attachment inventory. Provider changes can still need a full observation for the new account and settings when the view has not caught up.
- Kept initial discovery, on-demand retrieval and observation invalidations for sidebar state, settings and command presentation. The invalidation carries no replacement data. One queued observation covers invalidations received before its request reaches Runner. A later invalidation can require another sample. Work, Brief and Run consume their event payloads. Images and recovery retain their existing event-driven reads.
- Confirmed the Hub failure chain. Invalidation cleared freshness and the sidebar treated that as Unknown despite holding a complete sample. An authenticated observe failure then escaped the request handler as a control error and disconnected unrelated services. Hub now retains the last confirmed display during refresh and individual failure, while operations that require current authority still check freshness. Transport/protocol failures and process exits keep separate handling. The cause of the original Runner-side `DISPATCH_FAILED` was not established.
- Checked the AgentRunnerHub project policy index and applied its Runner information retrieval policy. Updated the terminal ownership and session configuration specifications.

## 4. Validation Evidence
- Windows Rust control suite passed 89 tests. It covered authenticated observe rejection, independent command delivery, partial observations, malformed and crossed responses, queued observation sharing, sequence gaps, and bounded `events.incomplete` recovery. Work, configuration, recovery and reference protocol checks also passed in the same suite.
- Two Windows pipe integration tests passed against the compiled control client and a synthetic authenticated peer. They proved follow-up command delivery after `DISPATCH_FAILED` and separate handling of real pipe EOF. A concurrent GUI probe held the main executable open during the aggregate build command. The separately linked integration binary was executed directly.
- All 33 focused Chromium checks passed after fixtures were updated to deliver snapshots through the production event channel. They covered stable Running across refresh and individual observe failure, later Idle and transport/exit distinctions, Activity diagnostics, exact delivery, configuration, assignment, reuse and attachment preflight. The covered assignment and configured submission paths made no extra explicit observe calls.
- Eight additional Single Entry Chromium checks passed. They covered Provider handoff, simultaneous reuse reservations, all four exercised Base Run Modes, and a confirmed start followed by an unconfirmed completion.
- TypeScript checking, the English/Korean catalog tests and the scoped whitespace check passed.
- The installed Runner passed the WebView2 `terminal-commands` and `runner-read-only` cases. These verified original command output, completed receipts, and read-only session configuration on the configured installation.
- The installed Runner accepted Runner-tab Work request 18 and Single Entry Work request 16. Each probe reached its ten-minute deadline without observing a terminal Work result. Both released their owned test resources. Work start, completion and execution release remain unverified for these native requests. Neither request was replayed. Native evidence is under `temp/native-probe/130afffc-0844-408a-ac4b-7f9bc2cddc83`.
- Installed-Runner stability during a reproduced `DISPATCH_FAILED` and the original workload sequence remains unverified. The Windows synthetic pipe and Chromium fixtures established the Hub-side failure and status handling under controlled conditions.

## 5. User Verification Message
- Hub keeps the last confirmed sidebar status during a refresh or individual observation failure. The Activity footer shows the communication failure while eligible controls continue through the authenticated connection. The original Runner output stays in its existing log stream.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"303","task_workload_id":"0cb2b87c83874d76ab92e61e95a9e6f5"}
<!-- TASK_END_RUNTIME_METADATA_END -->
