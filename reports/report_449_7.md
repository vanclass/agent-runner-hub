# IssueRun Candidate Report

## Task Info
- Task Number: 449
- Task Title: Verify the Issue Run source-admission warning
- Task Title (KR): 허브 상단 경고 중복 제거
- Summary: Verify that an Issue Run SCM admission failure leaves the Hub's delivery warning visible alongside the Runner diagnostic.
- Summary (KR): 이슈 실행의 SCM 시작 검사에 실패하면 러너 진단과 함께 허브의 전송 미확인 경고가 유지되는지 확인합니다.

## Work
- Plan before implementation. Trace fresh Issue Run source admission through Runner's terminal and Work results, separately from pre-dispatch refusal and active Discussion. Extend the isolated producer-to-renderer check, record the route in the inventory and terminal specification, and verify the earlier suppression and fallback cases.
- Extended the existing Runner trace and composer test to inject an unavailable SCM client at the readiness check inside a disposable repository. The real Runner presented the failure code, cause, operation and repair guidance. Its command returned `FAILURE` without `not_started`. Work remained nonterminal with unknown admission and outcome and no work ID or start event. Hub showed its delivery warning before and after the same terminal diagnostic. Undo restored the exact instruction.
- Updated the existing [Runner terminal specification](../docs/implementation_specs/runner_terminals.md#tab-status-and-closing). Its index, `RunnerSessions.ts` and `runnerSubmission.ts` ownership, composer test route and delivery semantics remain applicable. Checked the AgentRunnerHub project policy index. This fixture and documentation change leaves the production request and information-retrieval paths intact.

### Warning inventory

| Route | Disposition and grounds |
| --- | --- |
| Fresh Runner-tab Task Run with a conflicting Target | Suppress after the styled submitted card and complete `TARGET_BINDING_MISMATCH` tree from the same dispatch. The tree carries `validate_target_binding`, `/target` and `/clear`. The rejection, draft and attachments remain recoverable. |
| Fresh Runner-tab Task Run with a missing leading Target block, both bound and unbound | Suppress after the matched card and `TARGET_REQUIRED` tree with `resolve_prompt_target` and the leading-Target action. Both composers forward the text verbatim. |
| Ordinary instruction in unbound Subagent Run | Suppress after the matched card and localized `TARGET_BINDING_REQUIRED` message with `/target`. |
| Ready, bound Versioning role without a selected report | Suppress after the matched card and localized `SUBAGENT_RUN_REPORT_REQUIRED` message with `/handoff`. |
| Bound Subagent Run awaiting role or session selection | Suppress after the matched card and localized `SUBAGENT_RUN_SELECT_ROLE_OR_NEW_SESSION` message with `/run`. |
| Bound Research role with invalid structured input | Keep the generic upper rejection. Runner displays the localized `ValueError` warning and `RESEARCH_INPUT_INVALID` detail. Work rejects with an empty code, so the Hub lacks the matching diagnostic identity. |
| Fresh, bound Issue Run fails configured SCM source admission after dispatch | Keep the uncertainty warning. The observed `ISSUE_RUN_SCM_CLIENT_UNAVAILABLE` result yields a Runner source-admission diagnostic and Work retains `unknown` without an allocated identity or a proven `not_started` outcome. Runner explains the source failure and Hub tells the user to verify delivery before resending. Other source-admission failures through this settlement boundary require the same distinction when the outcome is unknown. |
| Work refuses before dispatch, including a fresh unbound Issue Run or busy Runner | Keep. An admission receipt can arrive before any submitted card or same-incident terminal diagnostic. |
| Existing Issue Run Discussion | Keep. Its wait revision and input delivery result belong to the active Issue Run. A Discussion rejection or unknown result can be the only applicable feedback. Equivalent terminal publication was unverified. |
| Other Task Run admission and preparation | Keep. Account/profile rejection can emit a tree, malformed Target parsing can interrupt dispatch, and later preparation has its own Work settlement. A matching visible diagnostic and Work identity were unverified for those routes. |
| Other Subagent outcomes, including the `/handoff` command, specialist preparation, execution and output failures | Keep. Commands have separate settlement, generic preparation rejections can lack a usable code, and execution/output failures have independent result and recovery paths. Equivalent terminal evidence was unverified. |
| Direct and Pure Direct Run, other fresh Issue Run starts, active-work follow-up, typed Run, commands and Brief | Keep receipt and uncertainty feedback. Their delivery and admission paths can settle independently of terminal output. A same-incident terminal equivalent was unverified. |
| Single Entry submission and allocation, including the Task Run target rejections | Keep central feedback in Hub Activity and Hub Log when the destination terminal is outside the current view. Allocation, destination readiness, mode/provider mismatch and reference setup can fail before dispatch. |
| Hub-local preparation, references, attachments and settings | Keep. Freshness, ownership, mode, inventory and configuration can stop delivery before Runner can produce a diagnostic. |
| Unsent, uncertain, absent, truncated, plain-only or ambiguous output | Keep. A card, receipt, Hub Log entry or prior matching incident alone cannot prove the current diagnostic. An independently attributable later submission can still qualify. |
| Mode assignment, settings activity, startup, connection/recovery progress and normal exit | Keep independent progress and status. Hub Activity and the tab header report their own states. |
| Launch, connection, unexpected exit, close and termination | Keep. These Hub and native failures can occur outside the Runner terminal. |
| Retained crash, replacement and recovery failure, incomplete or unverified replay, and history truncation | Keep. Output can belong to an earlier process or lack the complete diagnostic. Dismissal, retry, recovery and retained history serve separate purposes. |
| Geometry, clipboard, file-drop fallback, preferences, workspace persistence, window lifecycle and Hub Log storage | Keep. Their local or native owners can emit feedback independently of Runner. |

### Retained review findings

- `e3bfdf2fa7f2593712bf26ea5853953c31d828b01134cb9f3093076c649f085f`. `later-confirmed-mismatches-retain-duplicate` is covered by the later independently distinguishable submission test. `missing-target-duplicates-omitted-from-audit` is covered by the bound and unbound `TARGET_REQUIRED` traces and disposition above.
- `350a6c603ec6cf84e34fa2ea4a789835be8dfb0b5c79ae6eafc70a5786b6c8ca`. `missing-target-card-matches-its-own-diagnostic` is covered by the `resolve_prompt_target` draft. `unbound-subagent-rejection-omitted-from-audit` is covered by the localized terminal traces and disposition above.
- `3b098fad418b3ef28b711a0d993fd80ee0851448a79070c79ce568ba1d164788`. `submitted-card-and-diagnostic-content-collide` is covered by the quoted mismatch rejection and the exact localized no-Target draft. The tests check the header with only the card visible. `bound-versioning-report-rejection-omitted-from-audit` is covered by the localized Versioning traces and disposition above.
- `f5321d6273ffd935626aca93ff8dd5933506e15bd710b6760bcba4fe2201968d`. `runner-side-hard-wrap-leaves-duplicate-task-warning` is covered by the 80-column Korean trace with a wrapped reason and action, followed by draft and attachment recovery.
- `483caa442b1d6534bc6a2cecd2c6aebcc5eb69e4459eba99e36867ace4dd75c5`. `warning-inventory-misses-integrated-delivery-routes` is covered by the Research trace, the bound missing-Target trace, exact forwarding in both composers and central Single Entry rejection feedback.
- `f20d6c8883514ad485173d7e2b70299d3eda1f8961f158638318c7c46ce860d6`. `issue-run-source-admission-warning-missing-specific-disposition` is covered by the fresh bound Issue Run observation and the distinct inventory entries for source admission, pre-dispatch refusal and Discussion.

## Validation
- The 13 focused Chromium checks passed. Ten used actual isolated Runner Work results and terminal bytes with the Candidate xterm renderer. The Korean mismatch warning stayed through the partial action, disappeared after the complete guidance and allowed restoring the exact instruction and `draft.txt`. The Issue Run case retained the uncertainty warning before and after output and recovered the instruction through Undo. The other checks covered ambiguity, partial output and local reference preflight.
- The regression batch had 21 passes and one failure. Passes covered exact composer forwarding, pre-dispatch Issue Run refusal, output before settlement, Single Entry target rejection feedback, unknown and unsent Runner composer states, crash history, recovery and dismissal. The startup-queue fixture expected `fixture process launch failed` after releasing its held open but the tab showed a live fixture PTY instead. It never reached the expected launch-failure branch.
- The dedicated configuration, launch failure and unexpected exit check passed. Another Single Entry test timed out waiting for `Spare unavailable:` before configuring its simulated launch failure or submitting. Both failed assertions precede the exercised Work and terminal correlation, and their fixture paths do not use the modified trace helper. The failures remain recorded in their respective runs.
- Verified the existing specification route and its composer test link, the protected report fields and footer, UTF-8 without BOM, LF and the scoped Git diff.

## Review
- The producer used disposable repositories and a simulated SCM readiness failure. The renderer ran in isolated headless Chromium with the native bridge fixture. The installed Tauri window and native PTY transport were outside this observation.
- For installed-Hub verification, submit a conflicting Target in a bound Task Run and wait for the complete rejection and recovery guidance. The duplicate upper warning should disappear. Restore failed draft should recover the instruction and selected attachment.

<!-- ISSUE_RUN_CANDIDATE_IDENTITY_BEGIN -->
artifact_ref_json: {"schema_version":"issue-run-candidate-report-v3","issue_run_id":"ir-184","work_group_id":"hub-runner-warning-deduplication","generation":7}
<!-- ISSUE_RUN_CANDIDATE_IDENTITY_END -->
