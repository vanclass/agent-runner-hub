# Session Report

## 1. Task Info
- Task Number: 699
- Task Title: Runner live terminal and execution history
- Task Title (KR): Runner 실시간 터미널과 실행 이력
- Summary: Separate execution pages at authenticated PTY boundaries and remove duplicate live rendering.
- Summary (KR): 인증된 PTY 경계에서 실행 페이지를 분리하고 실시간 중복 렌더링을 제거한다.

## 2. Work Plan
- Reuse Task 696 and verify display clearing and parser continuity with installed xterm. Trace delayed admission and replay before migration.
- If viable, display the source directly, freeze bounded styled history per occurrence, migrate navigation and remove projection and continuous controls.
- Update specifications and focused tests, compare equivalent workloads and observe Windows Hub behavior. Record any unresolved premise precisely.

## 3. Work Summary
- Migration blocked at the prerequisite. Reused Task 696's parser, capture and clear findings. Added three installed-xterm probes in tests/e2e/work-pages.spec.mjs. Updated the Work pages section of docs/implementation_specs/runner_terminals.md via IMPLEMENTATION_SPEC_INDEX.md to explain the verified timing limit. Checked AgentRunnerHub/PROJECT_POLICY_INDEX.md. No retrieval or request-path changes required a project leaf.
- In-band CSI 2J, CSI 3J and CSI H erase the screen and scrollback and home the cursor without resetting modes when inserted at the exact byte boundary. RunnerPtyProvenance.frame sees only a provisional cut there. Witness matching, batch counts, the final slash and RunnerPages.reconcile with RunnerPageStream bindings can settle later. A raw work_start can still fail or describe continuation. Submission gives no such authority.
- Queueing that erase from the OSC handler erased the new text too. Waiting until binding loses the information needed to separate overwritten cells. Removing prior rows as in runnerReplayRows preserves simple appends but cannot resolve a shared mutable row. Deferring parsing until a binding arrives would stall visible output, including unbound output and potentially the wake that requests the read. Speculative clearing would change malformed and unconfirmed output. Replaying or rolling back terminal state would require the complex workaround excluded by the goal.
- Missing capability is an authenticated, occurrence-specific decision available before payload parsing with an ordered insertion point, or a transactional terminal cut that can be committed later. No safe production transition selected. The main xterm remains the PTY parser. No projection, mutable-row, synchronization, continuous or aggregation paths were removed. Runtime, attachment, retention and cold-start behavior remain unchanged.

## 4. Validation Evidence
- npm ci installed locked xterm 6.0.0. npm run test:e2e -- work-pages.spec.mjs runner-pty-provenance.spec.mjs page-history.spec.mjs log-viewport.spec.mjs passed 47/47 in Chromium on the existing implementation with two new probes (00d0872b-d9ae-46cb-bb36-95bfc844ba12). This includes replay, delayed commits, eviction, navigation, search, copy and following. Final targeted run of all three boundary probes passed 3/3 (607f8367-86f8-4bb4-a49a-aaef91a6985b). git diff --check passed, LF preserved.
- Exact insertion removed 15 prior lines and a partial prefix, preserved red and bracketed paste, then accepted a fragmented green SGR. A handler-queued erase left an empty terminal after the same-write payload and later text still inherited red. With a split commit and delayed binding, appending new to prev and rewriting via CR + CSI 2K + prevnew both yielded prevnew at cut column 4. Both suffixes read new. Exact insertion instead produced new and prevnew respectively. The tests use real Hub parsing with simulated transport.
- Projection cost estimate only (44d7f60a-ea10-4c4a-82f0-d48a14a63063). One 60x10 Chromium presentation, 100 animation frames of 50 styled lines, two runs each, single worker. Compared normal following with fixture suppression of page following before admission. Verified one admitted page and viewer presence versus absence, plus final output. Discarded an earlier trial where admission overrode the toggle. Removed the measurement harness.
- Chromium renderer thread CPU time, mean of two deltas, and post-GC JS heap growth, decimal MB. Mounted projection 374 ms / 4.60 MB versus direct 261 ms / 3.50 MB. Detached projection 286 ms / 4.51 MB versus direct 218 ms / 3.48 MB. Includes measurement overhead. Small synthetic sample, detached host approximates inactivity. Excludes native process totals and migration costs.
- No production before/after comparison or changed Windows Hub flow exists. Flicker, scrollbar stability, A/B/A/C occurrence order, immutable history and native continuation under the proposed architecture remain unverified. Passing current regressions does not establish migration.

## 5. User Verification Message
- Review the delayed binding and queued erase probes before changing the producer or terminal contract. The requested execution pages remain unimplemented. No manual Hub action can resolve the admission timing conflict.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"699","task_workload_id":"8b20719fe55b4c6eafa0316770244a57"}
<!-- TASK_END_RUNTIME_METADATA_END -->
