# Task Report

## Task Info
- Task Number: 885
- Task Title: Retain Runner settings and terminal history until cleanup settles
- Task Title (KR): 종료 확인까지 Runner 설정과 터미널 기록 유지
- Summary: Retired tabs keep read-only settings and pages. Cleanup waits for ordered output and releases the original session on confirmed exit.
- Summary (KR): 제거한 탭의 설정과 페이지를 읽기 전용으로 유지합니다. 출력 처리가 끝나고 종료가 확인되면 원래 세션을 정리합니다.

## Purpose
- Users must be able to inspect and retry an unresolved Runner termination without losing their original settings or mistaking an unconfirmed process exit for successful cleanup.

## Work
- RunnerSessions previously forgot preferences and recent Work immediately after saving the remaining workspace. RunnerSession then dropped its tab record, including the URL. Capture now uses RunnerSelectionCopy, applicable observations and navigation before retirement. The session and live document checkpoint retain the name, settings, placement, URL, trigger and eligible workload identity. The workspace excludes the tab. A refused save leaves it active.
- Workspace shows frozen Quick Settings and a read-only URL dialog. It omits the live composer and uses the same terminal and page owner. Rebinding live configuration or rebuilding it from Runner requests would risk mutation and loss of unset choices. RunnerPool releases the tab preferences, recent Work and checkpoint on settlement, including retry and late Exit.
- In pty.rs, the waiter settles the child and Windows job and joins the reader. stream.rs holds Exit behind output parsing and control receipts. A stalled receipt could therefore leave RunnerProcess unconfirmed at its deadline even with successful native settlement. Windows retry could return true and release the registry before ordered Exit. The stream now signals draining separately, runnerPty preserves receipt order, and RunnerProcess waits on Exit without polling. Windows direct confirmation on retry requires prior Exit delivery and successful native teardown. Attempts remain serialized per PTY.
- Applied the Workspace AgentRunnerHub PROJECT_POLICY_INDEX.md and runner_information_retrieval_policy.md. AgentRunnerHub at the checkout root registered no web-app-ui concepts for the retained terminal, settings, URL or composer. Updated the existing closing contract in docs/implementation_specs/runner_terminals.md. No Agent Runner protocol or menu changes.
- 설정과 최근 작업을 즉시 삭제하던 경로를 수정했습니다. 실행 목록에서 먼저 제외하고, 출력 확인 대기와 종료 실패를 구분하며, 같은 PTY의 종료가 확인되면 보관 정보를 해제합니다.

## Validation
- Chromium passed 17 focused cases and five follow-up cases, including close, missing launch evidence, save refusal, retry, delayed settlement, restart races, recovery capture, domain deletion and cold restoration without the removed tab. The retained view matched the original Quick Settings for the second Codex account, s2, high effort, Fast, Issue Run and Exact. The URL and Send Revision were read-only, open and save disabled, and the live input absent. Repeated failure updated the diagnostic. Earlier and latest pages remained navigable.
- Seven of eight final affected Chromium cases passed on the first run. The expanded workload assertion first read the generation before readiness and then used a nonnumeric IssueRun ID. After waiting for fresh control and using ir-885, the focused recheck passed. Placement, recent selection and checkpoint survived failure. Two retry calls closed the same PTY once, cleared the retained data and left the standby usable.
- The staged Windows build and ordinary library check passed. Five Rust tests passed for pending output through settlement, replay cursor and geometry through Exit, termination with unacknowledged output, pre-spawn rejection and stalled receipt isolation.
- The first Windows probe stopped during isolated Git indexing without stderr. Indexing each archive root separately under the existing limit allowed runner-view-replacement to pass in ecf05082-9670-46e8-b89b-6ac87ddf4d08. PTY 1 sent 117 with 116 acknowledged. The Hub logged overdue sequence 117 in epoch 1 and automatically reloaded to epoch 2. Process creation identities, PTY bindings and generations matched, history replayed, high-water marks advanced from 116 to 119 and 100 to 111, and subsequent help commands 43 and 53 completed. Updated docs/implementation_specs/native_automation.md. This closes report 882's automatic recovery observation.
- Inspection of tests/native/webdriver/task-live-output.mjs returned Windows error 2 (file not found). The registered replacement probe supplied the relevant observation.
- Chromium에서 설정과 URL, 페이지 이동, 재시도, 지연 종료와 다른 탭의 격리를 확인했습니다. Rust 테스트 5건이 통과했고 Windows에서 수신 확인 누락 후 자동 복구와 동일 프로세스의 후속 명령 완료를 확인했습니다.

## Findings
- Report 882 records TaskRun 7345 completion in the producer journal and terminal history. Its Hub log predates the incident. No incident cursor, render challenge or close receipt distinguishes a blocked Exit from an actual teardown failure. The isolated stall and separate settlement tests establish the mechanism. They do not establish which event caused the original freeze or whether the reported retry coincided with delayed settlement.
- TaskRun 7345의 Hub 수신 기록과 종료 응답이 없어 당시 멈춤과 재시도 시점의 정확한 원인은 확정할 수 없습니다.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"885","task_workload_id":"06615672276943bb97d04028fdd2664f"}
<!-- TASK_END_RUNTIME_METADATA_END -->
