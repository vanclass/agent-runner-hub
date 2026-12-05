# IssueRun Candidate Report

## Task Info
- Task Number: 449
- Task Title: Audit Runner warning delivery across both composers
- Task Title (KR): 허브 상단 경고 중복 제거
- Summary: Verify which Runner rejections can be attributed to the same submission and reconcile how both composers handle Target metadata.
- Summary (KR): 같은 제출에서 발생한 러너 거부를 식별할 수 있는 조건과 두 작성기의 대상 정보 전달 방식을 검증합니다.

## Work
- Plan before implementation. Exercise the bound Research rejection with the isolated Runner Work API and Candidate renderer. Verify what Work preserves from the terminal diagnostic before changing any suppression rule. Check the bound and unbound Task Run paths, both composers' exact forwarded text, and central Single Entry feedback. Reconcile the warning inventory and the indexed terminal specification, and verify the correction cases retained from earlier review.

- The bound Research route displays the localized Subagent warning with `ValueError` and the detail `RESEARCH_INPUT_INVALID` for `{}`. Runner's Work projection preserves the API submission identity and terminal rejection but drops the mixed-case error code. The Hub's existing card and Work-result match therefore cannot identify that specific rejection. The probe checks the upper fallback before the card, after the card, and after the complete diagnostic. The suppression rule stays limited to identifiable Work rejections.
- `RunnerSessions.ts` and `singleEntry.ts` deliver the captured instruction verbatim through `RunnerWork`. Runner's fresh Task Run resolver checks the draft for a leading Target block even when the session already has a bound Target. The composer regression matrix now checks verbatim delivery for explicit, partial and missing blocks, with and without usable Target options. Single Entry's central rejection feedback stays available when its destination terminal is outside the current view.
- Updated the existing terminal specification and removed its obsolete Target-synthesis paragraph and dead test reference. The existing index, source owners and composer test route remain in use.
- Corrected the header regression test to verify that dismissal preserves the retained crash and recovery action before recovery, confirmed recovery retires the snapshot, and a subsequent identical crash appears as a new warning.

### Retained review findings

- `e3bfdf2fa7f2593712bf26ea5853953c31d828b01134cb9f3093076c649f085f`. `later-confirmed-mismatches-retain-duplicate` is covered by the later distinguishable submission after an unresolved mismatch. `missing-target-duplicates-omitted-from-audit` is covered by the unbound and bound `TARGET_REQUIRED` traces and inventory entry.
- `350a6c603ec6cf84e34fa2ea4a789835be8dfb0b5c79ae6eafc70a5786b6c8ca`. `missing-target-card-matches-its-own-diagnostic` is exercised with `resolve_prompt_target` as the entire submission. `unbound-subagent-rejection-omitted-from-audit` is covered by the localized unbound Subagent traces and its own inventory entry.
- `3b098fad418b3ef28b711a0d993fd80ee0851448a79070c79ce568ba1d164788`. `submitted-card-and-diagnostic-content-collide` is exercised by quoting the rejection tree in the Task Run card and submitting the exact no-Target console message in Subagent Run. The tests check the card alone before sending the diagnostic. `bound-versioning-report-rejection-omitted-from-audit` is covered by the localized Versioning traces and its own inventory entry.
- `f5321d6273ffd935626aca93ff8dd5933506e15bd710b6760bcba4fe2201968d`. `runner-side-hard-wrap-leaves-duplicate-task-warning` is exercised with the Korean Runner writer at 80 columns. The test checks the physical wraps, complete guidance, warning suppression, and draft and attachment recovery.
- `483caa442b1d6534bc6a2cecd2c6aebcc5eb69e4459eba99e36867ace4dd75c5`. `warning-inventory-misses-integrated-delivery-routes` is addressed by the Research trace and code-less fallback, bound Task Run missing-Target trace, verbatim delivery checks for both composers, and the central Single Entry warning checks.

### Warning inventory

| Upper feedback and delivery route | Disposition and grounds |
| --- | --- |
| Fresh Runner-tab Task Run with a conflicting bound Target | Suppress after the styled card and the same dispatch's `TARGET_BINDING_MISMATCH` tree, including `validate_target_binding`, `/target` and `/clear`. Preserve the terminal, rejection, draft and attachments. |
| Fresh Runner-tab Task Run missing a leading Target, with either bound or unbound session Target | Suppress after the card and the same dispatch's `TARGET_REQUIRED` tree, including `resolve_prompt_target` and the leading-Target action. Neither composer fills this block from a default. |
| Ordinary Subagent instruction with no bound Target | Suppress after the card and the matching localized `TARGET_BINDING_REQUIRED` console message with `/target` guidance. |
| Ordinary instruction in a ready, bound Versioning role | Suppress after the card and the matching localized `SUBAGENT_RUN_REPORT_REQUIRED` console message with `/handoff` guidance. |
| Ordinary instruction in bound Subagent Run awaiting role or session selection | Suppress after the card and the matching localized `SUBAGENT_RUN_SELECT_ROLE_OR_NEW_SESSION` console message with `/run` guidance. |
| Bound Research role with invalid structured input | Keep. The Runner warning and detail are visible after the card, and the correlated Work rejection has an empty code. A generic rejection and a localized console message do not establish the diagnostic identity the Hub uses for suppression. |
| Single Entry submission and allocation | Keep central feedback for both Task Run target rejections and other settlement outcomes. The allocation owner reports via Hub Activity and Hub Log even when the destination terminal is undisplayed. Allocation, destination readiness, mode/provider mismatches and reference setup can fail before dispatch. |
| Work refused before dispatch, including unbound Issue Run or a busy Runner | Keep. Work can refuse the request before writing a submitted card or an attributable diagnostic. |
| Other Task Run outcomes | Keep. Profile/account rejection can use Runner's rejection tree, but the corresponding receipt and rendered diagnostic were not established for those incidents. Malformed Target parsing can interrupt dispatch, and later task preparation settles through separate Work paths. |
| Other Subagent outcomes | Keep. `/handoff` uses command settlement. Other specialist preparation errors can project a generic rejection without a diagnostic identity. Role execution and output failures have separate result and recovery paths whose terminal equivalence was not established. |
| Direct and Pure Direct Run, active-work follow-up, Issue Run start and discussion, typed Run, commands and Brief | Keep. Their own admission/result paths can produce receipt-only feedback or uncertainty. No same-incident terminal counterpart was established for those upper warnings. |
| Hub-local preparation, reference and settings failures | Keep. Freshness, ownership, mode, reference preflight, attachment admission and configuration checks can block delivery before Runner can emit a diagnostic. |
| Unsent, uncertain, missing, truncated, plain-only, or ambiguous output | Keep. A submitted card, generic receipt, recorded Hub Log event, or a prior matching incident alone cannot establish terminal delivery. A later independently attributable card can still qualify. |
| Mode assignment, settings activity, startup, connection/recovery progress and normal exit | Keep independent status and progress indications. Hub Activity and per-tab headers own different presentation states. |
| Launch, connection, unexpected exit, close and termination | Keep. Hub and native failures can happen outside or before terminal output. |
| Retained crash, replacement or recovery failure, incomplete or unverified replay and history truncation | Keep. Retained output can come from another process or omit the diagnostic. Dismissal, recovery and retry stay independent. |
| Terminal geometry, clipboard, file-drop fallback, preferences, workspace persistence, window lifecycle and Hub Log storage | Keep. These Hub and native presentation owners can report conditions independently of Runner. |

## Validation
- Nine Chromium cases combined actual isolated Runner Work API settlements and retained terminal bytes with the Candidate Hub renderer. The 80-column Korean mismatch retained the warning through the partial action and hid it after complete guidance. Restore failed draft recovered the exact instruction and `draft.txt`. The bound Research case kept the upper alert after both the warning and detail appeared, and Undo recovered the exact submitted text.
- Fourteen composer checks verified verbatim delivery. The Single Entry checks used correlated bridge-fixture receipts for `TARGET_REQUIRED` and `TARGET_BINDING_MISMATCH` and observed each central warning with the Runner terminal undisplayed. The Runner producer emissions for both codes were exercised separately.
- Twelve other composer and attachment checks passed, covering repeated and independent incidents, output before settlement, pre-Work refusal, uncertain and not-sent delivery, and Hub-local reference preflight. Three focused header and recovery checks passed after correcting the test's stale expectation about the retired crash snapshot.
- The first pass failed on stale Single Entry controls and an incorrect Research banner assertion. The corrected assertions passed. An additional manual recovery scenario kept crash output and the recovery diagnostic, then failed its later context-release run-mode assertion. It recorded `task-run` where the test expected `pure-direct-run`. This check is in the unchanged context-release path and supplies no pass for release-state persistence.
- TypeScript and Vite build passed with the large-chunk advisory. The Candidate diff, UTF-8 and LF integrity, report footer, and specification routes were checked.

## Review
- Candidate evidence uses headless Chromium with the Hub bridge fixture and isolated Runner repositories. The installed Tauri window and native PTY transport were outside the observation. Independent Review can use the retained Work and rendered-terminal traces to verify the same-submission warning decision.
- To verify in the installed Hub, submit a conflicting Target in a bound Task Run with a narrow terminal. After the terminal shows the complete rejection and its recovery commands, check that the duplicate warning disappears and Restore failed draft brings back the instruction and attachment.

<!-- ISSUE_RUN_CANDIDATE_IDENTITY_BEGIN -->
artifact_ref_json: {"schema_version":"issue-run-candidate-report-v3","issue_run_id":"ir-184","work_group_id":"hub-runner-warning-deduplication","generation":6}
<!-- ISSUE_RUN_CANDIDATE_IDENTITY_END -->
