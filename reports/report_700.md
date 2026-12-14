# Session Report

## 1. Task Info
- Task Number: 700
- Task Title: Runner tab actions and restart recovery
- Task Title (KR): Runner 탭 메뉴 및 재시작 복구
- Summary: Audit menu admission and let operators restart abnormal Runners while protecting executing Work.
- Summary (KR): 메뉴 실행 조건을 점검하고 실행 중인 작업을 보호하면서 비정상 Runner를 재시작할 수 있게 한다.

## 2. Work Plan
- Trace each action from session facts to dispatch. Separate execution evidence from replacement safety, align individual and global requests, update specifications and verify menu and native replacement paths.

## 3. Work Summary
- Separated execution evidence from idle assignment, control delivery and close risk. Both restart entry points now share per-session revalidation and a localized interruption warning. The queue retains scheduled Work through evidence gaps. The replacement owner preserves staged unsent attachments alongside existing draft, log, tab and recovery transfer.
- Audited RunnerSession.actions → runnerTabWork / RunnerTabMenu → control, command and feature owners. The matrix describes source behavior before correction and the resulting decision. Runtime coverage is separate below.
- Checked the AgentRunnerHub project policy index and applied runner_information_retrieval_policy.md. The menu reads retained state. Restart reuses operation-bound verification. Independent batch execution and native close ownership are unchanged.

| Action | Required state and dispatch | Prior behavior and disposition |
| --- | --- | --- |
| Run | Authenticated current visible enabled /run plus typed run.invoke support in any advertised mode | Matched. Typed receipt owns initiation. No composer submission. |
| Resume | Current enabled /resume and free command admission | Matched. Duplicate or unacknowledged delivery remains protected. |
| Interrupt | Enabled /interrupt with confirmed same tab and Work | Matched. Distinct acknowledged Resume can remain queued or timed out. Foreground and unidentified commands retain ownership. |
| Finalize | Catalog permits /finalize, free Task action and submission slot | Matched. Selects tab and rechecks command under the Task lock. |
| Detach | Task or Issue capability, exact inspected claim and persisted release intent | Matched. Stale or unresolved claims cannot be resent. |
| Settle | Idle authenticated tab, detached Task, free action slot and workload.settle | Missing capability was checked only at delivery. Projection now checks it too. Exact discovery or management selection still applies. |
| Auto Resume | Exhaustion, verified Off, enabled catalog and interaction support | Matched. Selects tab and opens structured /auto-resume. |
| Cancel Auto Resume | Verified On and enabled command | Matched. Sends off and checks final success and observation. |
| Recover Last Workload | Idle empty slot, exact eligible available suspension and recovery capability | Matched. Rechecks ownership before adoption. |
| Export Recent Workload | Management available and exact RecentRunnerWork selection | Matched. Rechecks saved selection independently of current execution. |
| Restart | No active Work, warn on uncertainty | Live idle, delivery, recovery and inventory checks hid or refused replacement. Removed these vetoes and kept confirmed close before launch. |
| Schedule Restart | Verified active Work, including mixed IssueRun | Attention or other uncertain attempts could mask execution. Active evidence now wins. Existing reservations wait through release. |
| Cancel Scheduled Restart | Pending item on this tab | Connection comparison could invalidate the click. Bound cancellation to tab session and pending item. |
| Restarting | Replacement in progress | Disabled queue row retained and extended to crash replacement. |
| Recover Runner | Recoverable failure or disconnect, process ownership and no competing replacement | Matched. Existing live confirmation and crash recovery retained. |
| Rename | Existing tab | Matched. Sidebar edit uses stable tab identity. |
| Close Tab | Existing tab | Matched. Removal preferences, risk confirmation and exact termination remain independent. |

## 4. Validation Evidence
- Chromium through npm run test:e2e passed all 103 runner-tab-menu and runner-restarts cases. Two additional runner-auto-recovery cases passed for disconnected Recover Runner and detached Recover Last Workload after reload. The matrix is a source audit, not a runtime cross-product.
- The suspended Task reproduction submitted Resume from the actual menu, injected attention, TASK_SUSPENDED and the queued CONTROL_COMPLETION_TIMEOUT receipt, then clicked Restart. The target alone closed, a successor appeared, the draft survived and the command log held one Resume. Disconnected Restart warned and proceeded, exited Restart replaced the terminated session, and cancelling an unknown Work warning left the old session intact.
- Verified active reservation and tab cancellation, mixed IssueRun waiting through coverage loss, automatic replacement after settlement and release, independent global targets, duplicate suppression, generation change, cleanup failure and unconfirmed exit. Staged attachments and log retention passed. The Settle test withheld the row without capability and exercised discovery, retry and settlement after support returned.
- Early runs exposed incorrect fixed PTY IDs in tests, an incorrect warning cancel label, a missing expected epoch in Settle and a coalesced observation in a release race. Updated the tests to observe actual successor identity, include the epoch and publish the release blocker directly. The corrected suites passed.
- Native runner-tab-menu passed on Windows with installed Runner, including real background replacement, previous PTY exit, retained selection, draft and help scrollback. The installed task-deferred-global-restart case blocked at readiness because external Task notifications are configured. No live Task was submitted there.
- Windows task-suspended-restart passed with the isolated capacity fixture. The actual menu restarted a suspended Runner, the original PTY exited, and the successor recovered the same workload on the same tab. CONTROL_COMPLETION_TIMEOUT was exercised in Chromium only.
- The broader native task-availability case failed before restart at the missing replaced Run Mode receipt. That settings interaction remains unverified. The focused task-scheduled-restart variant passed using the same isolated producer and scripted peer. Active Work remained pending without premature exit, succeeded, then the original exited and the replacement retained tab and draft. Native evidence under temp/native-probe uses 1feaa1f3-6da9-4907-93cf-1d1b2e217405, 56908a81-7cb4-488c-b937-6d59d79236e5 and b2be9069-a371-4af9-ac32-cb0d8c8bae13 respectively.
- npm run test:i18n failed. In-memory comparison with HEAD through checkCatalogs confirmed the identical ten diagnostics for ProjectSettingsScreen, project.adapt and hubLog.view. No new catalog error. Native frontend compilation passed. Git diff whitespace and LF checks passed. Reviewed the updated feature and native case routes against the session, queue and replacement owners.

## 5. User Verification Message
- Open a suspended Runner's tab menu and choose Restart. If execution cannot be verified, review the named interruption warning. For active Work, select Schedule Restart and check that Cancel Scheduled Restart remains available until replacement begins.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"700","task_workload_id":"53253361a86f4006925acf748dc9f9ca"}
<!-- TASK_END_RUNTIME_METADATA_END -->
