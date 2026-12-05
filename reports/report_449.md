# IssueRun Candidate Report

## Task Info
- Task Number: 449
- Task Title: Deduplicate Runner warnings in the Hub
- Task Title (KR): 허브 상단 경고 중복 제거
- Summary: Audit the upper Hub warnings and suppress duplicates only when the same Runner terminal carries the actionable diagnostic.
- Summary (KR): 허브 상단 경고를 조사하고 동일한 러너 터미널에 조치 가능한 진단이 표시된 경우에만 중복 경고를 숨깁니다.

## Work
### Plan

- Trace each upper warning to its producer and distinguish Runner output, delivery receipts and Hub-only feedback.
- Match the target-binding rejection to the current submission and its terminal output. Check draft restoration, independent warnings and recovery controls with isolated validation, then update the terminal specification.

### Implementation and warning audit

- The upper terminal header suppresses the fresh Task Run mismatch only after the Hub has both the correlated API rejection and the submitted instruction and diagnostic in the same parsed terminal. The diagnostic evidence includes the code, validation operation and recovery commands. No new Runner requests are needed.
- This rejection uses the existing failed-draft queue for the original instruction and selection. The result still settles as rejected, including when the diagnostic is delayed or never reaches the tab. Hub Log and independent recovery actions continue to use their existing owners.
- The Runner Work receipt and xterm buffer remain the sources for settlement and visible output. The session keeps only a transient marker and the current presentation decision. Matching against the entire scrollback could reuse an old error. Hiding the header from a receipt alone could leave the user without the diagnostic.

| Upper producer and route | Disposition and evidence |
| --- | --- |
| `RunnerSessions.ts` fresh Task Run work admission | Suppress the mismatch after its same-tab submitted card and rejection block are observed. An accepted dispatch followed by the correlated `input_admission` rejection establishes the exact route. The Runner writes the code, `validate_target_binding` and both recovery commands before returning the rejection. |
| Work rejection with a receipt only, other Work IDs or modes, and input/follow-up rejection | Keep. An admission-only receipt can precede dispatch, while follow-up, Issue Run and other modes use different owners. No matching terminal publication was established for those routes. |
| Command rejection, typed Run and Brief settlement | Keep. Their command, Run and Brief outcomes use distinct delivery contracts. The same code or a Hub history entry cannot establish terminal delivery. |
| Local composer or attachment preparation, destination/configuration changes, delivery unavailable or not sent | Keep. These checks can stop the attempt before Runner sees it. |
| Unknown Work outcome or uncertain command delivery | Keep. The submission may never have reached Runner, and a terminal message from another attempt does not settle delivery. |
| Mode assignment, control inspection and connection | Keep. Local assignment or authenticated observation can fail independently of terminal display. The reserved-session and Single Entry status paths also explain allocation, configuration and unavailable delivery when the destination terminal is out of view. |
| Startup, connection and recovery progress, plus normal exit | Keep. These indicate progress or results independent of the rejection. |
| Process launch, live exit, closing and termination | Keep. Hub can receive a native launch, exit or termination error without an available Runner terminal. |
| Live recovery, connection recovery failure and incomplete or unverified replay | Keep. These describe Hub recovery or history state and preserve the associated controls. |
| Retained failure, failed replacement and truncated recovered output | Keep. The retained snapshot can predate a new process or omit the original output. |
| Terminal sizing suspension | Keep. This comes from Hub's geometry owner and may occur without a Runner diagnostic. |
| Terminal log copy failure | Keep. `RunnerLogViewport.tsx` reports the Hub clipboard operation independently of Runner. |
| `Hub.tsx` preferences, workspace and window alerts | Keep. Their owners are settings persistence, navigation/tab persistence and native window lifecycle. |
| `Workspace.tsx` file-drop fallback and Single Entry Hub Log storage alert | Keep. The Hub owns drag-and-drop capability and log storage independently of Runner output. |

- Updated the existing `docs/implementation_specs/runner_terminals.md` specification. Its route from `IMPLEMENTATION_SPEC_INDEX.md` still leads to the header owner, and the feature document now links the composer checks. Checked the AgentRunnerHub policy index and applied its in-memory retrieval rule.

## Validation

- `npm run build` passed TypeScript and Vite compilation. Vite reported its large-chunk advisory.
- A Candidate Chromium submission sent its exact request number and instruction to an isolated real Runner Work API and terminal writer. The Runner accepted dispatch, rejected the conflicting target before task preparation, and kept its pending attachment. The Candidate rendered the returned Korean diagnostic with `TARGET_BINDING_MISMATCH`, `validate_target_binding`, `/target` and `/clear`. The upper alert disappeared after parsing, and Restore failed draft recovered the original text and attachment.
- Focused Chromium cases for stale output, receipt-first and terminal-first ordering, repeated submissions, unknown and not-sent delivery, preferences and workspace fallback, draft attachment recovery and independent header dismissal all passed. All ten selected cases completed. The aggregate reached its 120-second limit during teardown and reporting. A wider batch recorded 31 passing cases before its time limit. The four-case follow-up covering the warning, repetition, preferences fallback and header dismissal completed successfully.
- The startup-failure fixture did not show its expected launch message on either the Candidate's initial run or the untouched source baseline. That case holds a startup command before a Work dispatch and does not reach the changed submission-warning path.
- Verified the existing specification anchor and test link, the report scaffold and protected footer, UTF-8 and line endings, and the Candidate path inventory.

## Review

- The isolated check used the Candidate renderer and the real Runner writer through the test bridge. The installed Tauri window and its native transport were outside that check.
- To spot-check the same behavior after independent review, open a Task Run tab with a bound target and send a draft with an attachment and a conflicting explicit target. The terminal should show the rejection and recovery commands. The upper alert should disappear once that diagnostic is visible, and Restore failed draft should recover the text and attachment.

<!-- ISSUE_RUN_CANDIDATE_IDENTITY_BEGIN -->
artifact_ref_json: {"schema_version":"issue-run-candidate-report-v3","issue_run_id":"ir-184","work_group_id":"hub-runner-warning-deduplication","generation":1}
<!-- ISSUE_RUN_CANDIDATE_IDENTITY_END -->
