# Task Report

## Task Info
- Task Number: 882
- Task Title: Hub terminal delivery recovery and current Runner status
- Task Title (KR): 허브 터미널 전달 복구 및 러너 상태 표시
- Summary: Isolated Windows delivery acknowledgments and stopped displaying stale Running. The cause of the original freeze remains unconfirmed.
- Summary (KR): Windows에서 출력과 제어 메시지의 수신 확인을 분리하고 오래된 실행 중 표시를 수정했다. 당시 화면 정지 원인은 확인되지 않았다.

## Purpose
- Users must be able to distinguish ongoing, completed, and temporarily unverifiable work without a frozen terminal or stale Running indicator misleading them about actual execution.

## Work
- TaskRun 7345 under runs/workloads/task-run/workspace-agent-workspace has lifecycle_status COMPLETED. In presentation_journal.jsonl, process 17980 committed the PID 71635 failure at sequence 306, PID 82779 at 310, and the 38m 18s completion at 1239 before capture_end at 1242. terminal_history.txt also contains completion. Command failure did not end Work. The reported 10m17s freeze cannot be localized to a particular Hub frame from these records.
- Native pty.rs keeps reading into stream.rs. Each subscriber can have one outstanding output and one receipt-bearing control message. runnerPty.ts acknowledges ordered output after startup filtering, xterm parsing, provenance and page updates. A stalled cursor holds later bytes, PTY animation and Exit behind it. A separate elapsed clock updates mounted structured activity. Neither the journal nor the terminal history proves WebView delivery or paint.
- Windows recovery.rs used one deadline for the document. Any receipt cleared it, and a responsive render challenge alone could clear a blocked channel. The existing watcher now tracks each PTY and sequence (zero for control) within its document. Receipt acceptance and removal stay serialized against the next send. Challenges require rendering and clearance of overdue receipts. Recovery retains the existing bounded WebView reload, epoch fencing, ordered replay and live handoff. Diagnostics identify overdue PTY, sequence and epoch. No timer starts from output silence.
- RunnerControl kept Running even after observation failure or coverage loss. It now projects current full or covered partial activity separately from retained evidence. RunnerSession publishes Unknown when unverifiable and Synchronizing during incomplete delivery with a live connection. RunnerSessions republishes the affected tab. Existing tabCommand and runnerTabWork checks still require fresh coverage, a visible enabled command and open interlocks. No command or Runner lifecycle changes.
- Applied the AgentRunnerHub PROJECT_POLICY_INDEX and runner_information_retrieval_policy. Reused existing event and baseline recovery without extra reads. The AgentRunnerHub root Product registered no design domains for the terminal, activity, sidebar or tab menu. Kept existing markers and updated runner_terminals.md and native_automation.md.

## Validation
- Chromium passed 9 focused tests for ordered replay, partial and missing observations, quiet activity and resumption, coverage reconciliation, tab completion and background command binding. Both affected status cases passed again after distinguishing disconnection from synchronization.
- Direct locked Cargo invocation could not create the absent source lockfile. The supported staged Hub build resolved its own lock, checked the library and passed three Windows recovery tests, including unrelated and rejected acknowledgments. Three more tests on that binary passed for cursor replay through exit, failed sink retention and event gap resubscription.
- Windows WebView2 task-live-output passed in native-probe 33b1563c-45ee-4d07-890f-7db87e1fea34. The isolated scripted Task kept PID 23252, showed Running and enabled Interrupt, displayed changing PTY frames 0 through 9 and a subsequent command token, then displayed success, Verified idle and no Interrupt. The acknowledged cursor progressed from 3 to 17. The fixture rendered the actual terminal Work outcome as a test line. It did not replay the original animation or the 38-minute workload.
- The first native suite was blocked by build lease turnover. Retrying after release ran both cases. The initial control fault case and an isolated retry stopped in TASK_STARTING before fault injection. The retry showed matching serial 5 and all three batches acknowledged. The fixture now waits for admitted Work with a start event under the existing Task settlement limit before checking execution and injecting the fault.

- Windows task-control-fault passed on the focused recheck e501397d-7b1e-4691-bbf4-2dc8d1090103. The same live PID produced new PTY tokens before, during and after a malformed observation and after pipe closure. Running and Interrupt changed to Unknown and absent, returned on valid observation and disappeared on disconnect. The fixture also confirmed separate process exit. git diff --check and localized LF byte checks passed.
- Lookup corrections were confined to inspection. Get-ChildItem under runs/workloads/task-run/agent-workspace/7345 returned PathNotFound. The registered namespace is workspace-agent-workspace. Select-String at D:/Codex/resources/project_management/components/web_app/README.md returned PathNotFound. The guide was read under D:/Codex/agent-workspace/resources instead. rg on src/hub/RunnerControl* returned Windows error 123 and was narrowed with a directory and file filter. A transient signals directory disappeared during fixture teardown. The settled native case evidence was available.

## Findings
- Frozen output and stopped animation progressed in the Windows fixture. The missed-acknowledgment defect is demonstrated independently. No native forced loss of a single WebView acknowledgment was exercised through automatic reload. Rust checks cover the challenge and replay boundaries separately. A renderer-only freeze after successful parsing remains unverified. The installed Hub events.jsonl ends before TaskRun 7345 and gives no incident cursor or rendering challenge.
- Stale Running was corrected for lost evidence. Missing Interrupt was legitimate during loss and after completion in tests. The original command catalog and admission interlocks are unavailable. Completion is verified in the original journal and history and visible in the scripted Windows case, but historical Hub paint is unknown.
- A stalled subscriber can delay Exit because stream.rs waits for pending receipts. RunnerProcess.settleClose can then report unconfirmed termination if native close did not already confirm it. No correlated receipt or termination diagnostic proves this occurred for 7345. Independent termination behavior remains unchanged.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"882","task_workload_id":"95a0a53ccab144059937e6f3ec71ead1"}
<!-- TASK_END_RUNTIME_METADATA_END -->
