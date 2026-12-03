# Session Report

## 1. Task Info
- Task Number: 391
- Task Title: Parallel Runner Startup and Workspace Recovery
- Task Title (KR): Runner 병렬 시작 및 작업 공간 복구
- Summary: Start fresh Runner processes independently and preserve exact recovery intent and failed terminal evidence across Hub restarts.
- Summary (KR): 새 Runner 프로세스를 독립적으로 시작하고 Hub 재시작 후에도 정확한 복구 참조와 실패한 터미널 출력을 보존합니다.

## 2. Work Plan
- Trace native PTY startup, authenticated Local Control, workspace recovery, and instance-scoped storage. Remove elapsed-time startup failure across native and frontend consumers while preserving operation-specific failure protections.
- Share process lifecycle handling across allocation and replacement. Keep sidebar allocation, new-tab configuration, restored-tab recovery, and Single Entry policy distinct.
- Persist the latest tab failure with its diagnostic, exit code, and terminal output. Preserve recovery intent through failed startup and let Runner reconcile the exact workload before adoption.
- Update the affected specifications and check focused state transitions and Windows Hub integration, recording each reported symptom against the evidence available.

## 3. Work Summary
- Shared process lifecycle code now owns PTY launch, early control delivery, input queuing and verified termination. Sidebar Add and workspace restoration start fresh processes independently. New-tab mode configuration and restored-tab state have separate owners. Single Entry still uses its existing allocation policy and spare catalog.
- Removed the native hello, frontend connection and spare preparation cutoffs. Operation deadlines and authenticated control checks still apply. The tab shows connection progress and offers explicit, confirmed replacement for a disconnected live Runner.
- Saved exact recovery intent stays with the tab across interrupted startup. Runner remains the authority for observing and adopting a workload. An uncertain prior adoption stays recorded and is reconciled without automatic resubmission or Resume.
- The instance workspace retains the latest failed terminal tail, exit code and diagnostic. Persistent Mode restores the evidence in the same tab, and Transient Mode holds it in memory. The failure snapshot is displayed separately from Runner-owned replay and live output.
- Consulted the AgentRunnerHub Project Policy Index and applied the Runner Information Retrieval Policy to readiness and recovery requests. Updated the terminal ownership specification and its implementation index.

## 4. Validation Evidence
- **Cache-related startup failure.** The source showed three elapsed-time startup cutoffs. Browser fixtures advanced beyond 40 seconds and verified late usable control and spare readiness. The installed Runner started through the ordinary Windows Hub path. The historical cache failure and a real cache wait extending past the old deadlines were unavailable as native reproduction evidence.
- **Unknown-state recovery tab.** The frontend startup timer could call the permanent control stop path and ignore later valid snapshots. Browser fixtures verified recovery after simulated delay and explicit replacement after a disconnected control snapshot. Reload with adoption still queued retained the exact reference, reconciled it after startup, and left the composer usable without another adoption request. The historical tab's original transport evidence was unavailable.
- **Missing failed output after restart.** The workspace previously saved recovery metadata while the failed terminal lived in memory. Browser tests produced a failed terminal and verified its output, exit code and diagnostic after reload without pressing Recover. They also checked unsuccessful replacement retention and cleanup after successful adoption. The Windows instance-storage probe restored a seeded failure snapshot after an actual Hub restart and verified instance isolation.
- The Rust control integration target passed 112 tests, including late authenticated initial observation. Two opt-in pipe cases were skipped by that target's default selection. The separate Rust library harness could not compile because the existing Project Management test matches `Notice` without handling `Notice::Drained`. The Windows application build passed.
- **Native parallel workload recovery passed.** The installed Runner completed two read-only Direct conversations before Windows Hub exit. The restarted Hub restored both exact references to their original tabs, received Runner-owned terminal replay, and exposed Quick Settings and the composer. Rapid Add during restoration gave four distinct PTY sessions across the restored and new tabs. The recovered sessions showed no automatic Resume. The probe verified resource teardown. Evidence is under `temp/native-probe/aa131dd3-a0b6-4402-9bf0-8eae9cb864eb/parallel-workspace-recovery/evidence.json`.
- **Native workspace and instance storage passed.** The background-workspace probe verified fresh replacement, settings and order restoration, and rapid mode-specific Add. An earlier attempt read the sidebar before the saved installation finished verification. The probe now waits for tab publication and passed on rerun. The instance-storage probe verified seeded output and diagnostic restoration after a real Persistent Hub restart and isolation from an ordinary installed Runner in a Transient peer.
- Focused Chromium cases passed for exact recovery across supported mode families, delayed and interrupted startup, independent additions, latest and consecutive failures, evidence cleanup, and memory-only Transient failure output. An existing concurrent mode-assignment fixture now gates the second fresh launch directly, and its plan-failure case passed. English and Korean message catalog checks passed.

## 5. User Verification Message
- Native Windows recovery and instance storage were verified. Native reproduction of the original cache delay, shutdown during an in-flight adoption, and a real nonzero installed Runner exit followed by Hub restart remain unverified. The browser fixtures exercise those state transitions. The retained failure pane shows a bounded plain-text terminal tail, with Runner replay in the live terminal.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"391","task_workload_id":"dbc04d04a18f4865b21e6a8384a351bb"}
<!-- TASK_END_RUNTIME_METADATA_END -->
