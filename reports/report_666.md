# Session Report

## 1. Task Info
- Task Number: 666
- Task Title: Preserve Runner status and submission settlement in Hub
- Task Title (KR): Hub의 Runner 상태 및 제출 정산 표시 개선
- Summary: Reproduce Task startup failure and subsequent submission against the corrected Runner, then repair independently confirmed Hub behavior.
- Summary (KR): 수정된 Runner에서 작업 시작 실패와 후속 제출을 재현하고 Hub에서 별도로 확인된 문제를 수정합니다.

## 2. Work Plan
- Exercise the corrected Runner's rollback, lock contention and recovery paths and establish the native Hub validation prerequisites.
- Trace authenticated activity, fresh-work disposition and terminal Work observations through native Hub, Single Entry and the Runner composer. Change confirmed consumer defects while preserving Runner decisions and Hub destination ownership.
- Verify focused native and renderer behavior and record producer-side findings and any unavailable observations separately.

## 3. Work Summary
- Runner Tasks 6696 and 6727 resolve ordinary repository lock contention, release the accepted Run after a verified zero-delivery rollback, and settle authenticated API-origin Task failures as terminal `failed` with `execution_outcome: not_started`. Hub's existing Work merge accepts that terminal transition, clears delivery uncertainty and preserves unresolved attempts when no terminal evidence arrives.
- Hub's native bridge discarded all five fresh-work disposition fields from Runner's execution observation. The bridge now forwards them. The sidebar retains Runner's activity classification and shows the current blocking reason and next command in the marker tooltip and accessible description.
- Single Entry now uses authenticated `fresh_work_eligible` for visible instruction reuse. It no longer infers fresh-work release from lifecycle, process and attention flags. The existing allocation preferences, reservations, reference checks and requested settings still select and protect the destination. Untargeted commands use the existing idle reuse policy, and the Runner-tab composer submits commands and follow-ups through their current paths.
- Both composers now use the shared submission result format. An authoritative pre-execution failure has a distinct failure notice with its Runner code when the client owns presentation. Runner-published diagnostics still retire their correlated duplicate notice. No polling or automatic replay was added.
- Remaining Runner defect: `_handle_interactive_instruction_submission` enters `WorkEvidence.terminal_instruction`. On a post-allocation exception that context manager marks the admitted terminal-origin row `unknown` even after successful rollback and Run release. The released API-origin path in `WorkAPI._execute` uses `_settled_before_execution` to publish terminal `failed/not_started`. The stale terminal-origin row makes `WorkEvidence.reserve` return `WORK_ALREADY_OWNED` on the subsequent API request. Hub preserves this producer evidence and rejection.
- Project policy: consumed the AgentRunnerHub index and its Runner information retrieval policy. Updated the existing `docs/implementation_specs/runner_terminals.md` assignment, submission settlement and sidebar descriptions. The existing specification index already routes these responsibilities.

## 4. Validation Evidence
- Windows Runner source at `522d6ef21` contains both repairs. All 18 checks in `tests.test_task_start_settlement` and `tests.test_task_repository_mutation` passed. A controlled clock checked waiting beyond the former budget, and a separate native cross-process lock case verified contention and recovery after release. The fixture covered terminal rollback and a subsequent authenticated submission, source failure precedence, and recoverable preparation followed by one simulated Main delivery on `/resume`.
- A separate real-time Windows Git replay held the repository lock in an owned process for 12 seconds. Task worktree creation returned after 16.47 seconds and reached the scripted Main exactly once.
- A separate replay through Runner's real terminal instruction handler injected the same lock acquisition failure. It observed `TASK_START_WORKTREE_LOCK_ACQUISITION_FAILED`, successful rollback and Run phase `released`. The terminal-origin Work remained nonterminal `unknown` with no start event. The next authenticated `work.submit` returned `WORK_ALREADY_OWNED` from the Work reservation owner. This was reproduced without Hub.
- The existing Windows `terminal-commands` probe passed against the installed Runner and an isolated Hub profile. Authenticated commands reached the owned Runner, and the probe correlated rejection codes and canonical output with original xterm scrollback. The focused Rust bridge test passed and proved all five disposition fields survive an authoritative idle snapshot.
- The isolated displayed Windows Hub probe used current Runner revision `61ee523fb` with real Local Control, a disposable Git repository, two injected lock faults and a scripted Main. The first submission settled as `failed/not_started`, returned to Verified idle and showed the original acquisition code and successful rollback in xterm. No duplicate or unresolved submission card remained. The second instruction reached the same Runner tab, created a worktree and suspended after the injected release failure. While the marker reported Verified idle, its tooltip showed Runner's admission blocker and `/resume`. The original suspension and release failure code were visible in xterm. The displayed, nonactivating Hub accepted `/resume` from the composer, and the original instruction reached the scripted Main once.
- Native observations and the renderer image are under `temp/native-probe/d147837f-4e0b-4d89-8923-4cc3ac0b05ba/task-666-start-settlement/`. Node's native case and the retained evidence report a pass with owned resources released. The PowerShell log-redirection wrapper returned exit code 1. An earlier probe reached terminal settlement but skipped Runner's outer diagnostic handler in its fixture loop. The final probe ran that handler and verified the original output. Live Provider completion and non-Windows behavior were outside the observations obtained.
- Focused Chromium checks passed across three batches. They exercised terminal `failed/not_started` after an unknown update, a second submission in the same composer, duplicate notice retirement, genuinely uncertain delivery with no automatic replay, sidebar classification, both command routes, Task and Direct follow-ups, IssueRun input and configuration receipts. Allocation covered all three user policies, same-mode affinity, and simultaneous reservations. TypeScript, the English/Korean catalog checks, and the source diff and encoding checks passed.

## 5. User Verification Message
- The Runner tab indicator reports activity. Its tooltip shows the current fresh-work blocker and next command when Runner supplies them. A settled pre-delivery failure looks like a failed start and permits another submission in the same composer. The independently reproduced terminal-origin case still requires correction in Runner's Work settlement.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"666","task_workload_id":"d5a38bae667d4f4f8b528cceeaa846ec"}
<!-- TASK_END_RUNTIME_METADATA_END -->
