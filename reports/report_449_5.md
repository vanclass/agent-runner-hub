# IssueRun Candidate Report

## Task Info
- Task Number: 449
- Task Title: Deduplicate Runner warnings across terminal line breaks
- Task Title (KR): 허브 상단 경고 중복 제거
- Summary: Hide the duplicate Hub warning after the matching Runner rejection and its complete recovery guidance appear, including when Runner splits the diagnostic across physical lines.
- Summary (KR): 러너가 거부 진단을 여러 줄로 나누어 출력해도 같은 제출의 복구 안내가 모두 표시되면 허브 상단의 중복 경고를 숨깁니다.

## Work
- Plan recorded before implementation. Reproduce the rejected Korean Task Run trace at constrained Runner widths. Preserve the styled card boundary while recognizing physical continuations in the following diagnostic. Exercise missing and ambiguous output, existing Task Run and Subagent routes, and draft and attachment recovery. Update the indexed terminal specification after validation.
- The Hub now joins Runner's physical continuations inside a rejection-tree field when the terminal cells carry the same foreground color across the break. The check stops at a new field, a new diagnostic title, a blank row, a style boundary, or the next submitted card. It waits for the complete recovery action. The existing work receipt and tab-local xterm buffer remain the sources for settlement and displayed output. This uses xterm's parsed cells and cursor geometry directly. Parsing raw ANSI in the Hub would duplicate that state.
- Retained review `e3bfdf2fa7f2593712bf26ea5853953c31d828b01134cb9f3093076c649f085f`. `later-confirmed-mismatches-retain-duplicate` is covered by a later attributable submission after an unresolved one. `missing-target-duplicates-omitted-from-audit` is covered by the fresh Task Run `TARGET_REQUIRED` trace and its separate disposition below.
- Retained review `350a6c603ec6cf84e34fa2ea4a789835be8dfb0b5c79ae6eafc70a5786b6c8ca`. `missing-target-card-matches-its-own-diagnostic` is covered by submitting `resolve_prompt_target` as the entire card. `unbound-subagent-rejection-omitted-from-audit` is covered by the localized unbound Subagent traces and the separate disposition below.
- Retained review `3b098fad418b3ef28b711a0d993fd80ee0851448a79070c79ce568ba1d164788`. `submitted-card-and-diagnostic-content-collide` is covered by a styled Task Run card quoting a matching tree and a Subagent card equal to the no-Target message. The warning stays visible until the separate diagnostic arrives. `bound-versioning-report-rejection-omitted-from-audit` is covered by the localized Versioning traces and the separate disposition below.
- Retained review `f5321d6273ffd935626aca93ff8dd5933506e15bd710b6760bcba4fe2201968d`. `runner-side-hard-wrap-leaves-duplicate-task-warning` is covered by the 80-column Korean trace. The reason wraps before the code, a later field wraps before the action, and the action itself is split before `/clear`.
- Updated the existing `docs/implementation_specs/runner_terminals.md` header behavior passage. Its index route and source and test links still lead to the Hub session owner, composer checks, and recovery checks.

| Upper warning producer and delivery route | Disposition and grounds |
| --- | --- |
| Fresh Runner-tab Task Run with a conflicting bound Target | Hide after the submitted card and matching `TARGET_BINDING_MISMATCH` tree, including `validate_target_binding`, `/target`, and `/clear`. The isolated Runner API settled that dispatch before Work started and emitted the same diagnostic. |
| Fresh Runner-tab Task Run with no leading Target and no verified default | Hide after the card and `TARGET_REQUIRED` tree with `resolve_prompt_target` and the leading-Target action. The isolated Runner target resolver emitted the tree before task preparation. |
| Ordinary Subagent instruction when no Target is bound | Hide after the card and the complete localized `TARGET_BINDING_REQUIRED` guidance to select a Target and resubmit. The isolated Runner dispatch emitted the message for this rejection. |
| Ordinary instruction in the ready, bound Versioning role | Hide after the card and the complete localized `/handoff` guidance. The isolated Versioning dispatch emitted it when rejecting the instruction with `SUBAGENT_RUN_REPORT_REQUIRED`. |
| Ordinary instruction in bound Subagent Run without a ready role or session | Hide after the card and the complete `SUBAGENT_RUN_SELECT_ROLE_OR_NEW_SESSION` message with `/run` guidance. The isolated Runner dispatch emitted it before role execution. |
| Pre-dispatch API refusal, including unbound Issue Run | Keep. Admission can reject before an attributable submitted card or matching terminal diagnostic is produced. |
| Other fresh Task Run outcomes | Keep. Malformed Target parsing can settle delivery as uncertain. Profile/account changes and later task preparation failures have distinct settlement paths whose terminal equivalence was unverified. |
| Other Subagent outcomes, including `/handoff` and role preparation or execution failures | Keep. Typed commands settle separately and role failures may return different details or outcomes. The dispatch-to-terminal correspondence for these routes was unverified. |
| Direct Run, Pure Direct Run, Issue Run start and discussion delivery, follow-up input, typed Run, commands, and Brief settlement | Keep. Separate admission and settlement paths have no established same-attempt terminal counterpart for their upper feedback. |
| Composer, attachment, destination, and configuration failures before dispatch | Keep. Hub preflight can stop delivery before Runner emits any output. Single Entry's missing verified defaults are a Hub preparation failure. |
| Not-sent, uncertain, missing, truncated, plain-only, or ambiguous output | Keep until the card and complete diagnostic can be attributed. A pending earlier attempt with an overlapping card can prevent attribution for a repeat. |
| Mode assignment, settings activity, startup, connection and recovery progress, and normal exit | Keep. These statuses and controls have independent owners. Single Entry may show allocation and settlement in Hub activity without a visible Runner terminal. |
| Process launch, abnormal exit, close, termination, and connection or observation errors | Keep. Hub and native failures can predate terminal output or occur on a separate connection path. |
| Retained crash, failed recovery or replacement, incomplete or unverified replay, and history truncation | Keep. Retained output can belong to a different process or omit the relevant record. Recovery, dismissal, and retry remain available. |
| Terminal geometry and clipboard failures | Keep. The Hub sizing and clipboard owners produce these warnings. |
| Preferences, workspace persistence, window lifecycle, file-drop fallback, and Hub Log storage | Keep. These Hub shell and native warnings have no verified equivalent Runner terminal record. |

## Validation
- The 80-column Korean regression failed on the invocation-start parser after the complete diagnostic appeared and the upper warning remained visible. With the corrected parser, the warning stayed visible through the card and the first physical action row. After the rest of the guidance appeared, the warning disappeared. Restore failed draft recovered the full instruction and `draft.txt`.
- Seven selected Chromium checks passed using the isolated Runner Work API and retained terminal writer. They cover both Task Run target rejections, the Korean and English unbound Subagent and Versioning routes, and the Subagent role/session selection warning. The local bridge used the actual Work result and terminal bytes for each dispatch.
- Fifteen separate Chromium checks passed for missing and ambiguous output, output arriving before settlement, independent and repeated submissions, receipt-only rejection, uncertain and not-sent delivery, attachment preflight, recovery and header dismissal, and language and theme changes.
- TypeScript and Vite build passed with Vite's large-chunk advisory. The specification links, Candidate diff, report identity, UTF-8 text and LF line endings were checked.

## Review
- Candidate validation used headless Chromium with the Hub's native bridge fixture and an isolated Runner repository. The installed Tauri window and native PTY transport were outside this observation. The Candidate and its evidence are ready for independent Review.
- To verify in the installed Hub, submit a conflicting Target in a bound Task Run tab with a narrow terminal. Check that the terminal shows the rejection and both recovery commands and that the upper duplicate disappears once the guidance is complete. Use Restore failed draft to verify the submitted instruction and attachment.

<!-- ISSUE_RUN_CANDIDATE_IDENTITY_BEGIN -->
artifact_ref_json: {"schema_version":"issue-run-candidate-report-v3","issue_run_id":"ir-184","work_group_id":"hub-runner-warning-deduplication","generation":5}
<!-- ISSUE_RUN_CANDIDATE_IDENTITY_END -->
