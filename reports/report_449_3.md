# IssueRun Candidate Report

## Task Info
- Task Number: 449
- Task Title: Deduplicate verified Runner rejection warnings
- Task Title (KR): 허브 상단 경고 중복 제거
- Summary: Hide a Runner tab's upper rejection warning after the same submission card and actionable terminal diagnostic are confirmed. Cover Task Run target mismatches, missing Task Run targets, and unbound Subagent Run submissions.
- Summary (KR): 같은 제출 카드와 조치 안내가 터미널에서 확인되면 러너 탭의 상단 중복 경고를 숨깁니다. Task Run 대상 불일치와 Target 누락, 대상이 연결되지 않은 Subagent Run을 처리합니다.

## Work
### Plan

- Match the submitted card and Runner diagnostic as separate terminal records. Keep the existing per-submission ambiguity fallback.
- Check the ready, unbound Subagent Run dispatch and review neighboring warning routes for equivalent output. Extend the focused real-Runner and Hub tests, then update the terminal specification.

### Implementation and retained findings

- Candidate 1, `later-confirmed-mismatches-retain-duplicate` (review `e3bfdf2fa7f2593712bf26ea5853953c31d828b01134cb9f3093076c649f085f`). Retained per-attempt markers and same-presentation Work history. The overlap check keeps feedback for an ambiguous repeat while a distinct later card can establish its own diagnostic.
- Candidate 1, `missing-target-duplicates-omitted-from-audit` (same review). Retained the fresh Runner-tab Task Run missing-Target route and its distinct action and fallback.
- Candidate 2, `missing-target-card-matches-its-own-diagnostic` (review `350a6c603ec6cf84e34fa2ea4a789835be8dfb0b5c79ae6eafc70a5786b6c8ca`). The Hub joins xterm soft wraps and checks whole logical card rows. Rejection tree fields cannot count as another card. The real `resolve_prompt_target` draft exercises the operation-name collision.
- Candidate 2, `unbound-subagent-rejection-omitted-from-audit` (same review). The Hub tracks ready Subagent submissions using the existing marker, checks the accepted API receipt for an exact pre-Work `TARGET_BINDING_REQUIRED` rejection, and requires the complete English or Korean Runner console message after the submitted card. The suppression changes only the tab header.

### Upper warning inventory

| Producer and route | Disposition and grounds |
| --- | --- |
| Fresh Runner-tab Task Run with a conflicting bound Target | Suppress when the same tab shows the matching card and the `TARGET_BINDING_MISMATCH` tree with `validate_target_binding`, `/target`, and `/clear`. The real Work dispatch and emitted tree share the submitted request. |
| Fresh Runner-tab Task Run with neither a leading Target nor a verified default | Suppress when the same tab shows the matching card and `TARGET_REQUIRED` tree with `resolve_prompt_target` and the leading-Target action. Runner accepts the dispatch and rejects in target resolution before task preparation. |
| Ready, unbound Runner-tab Subagent Run | Suppress when the same tab shows the matching card and full localized no-Target message. Runner's Subagent session displays `subagent.target_required` before returning the `TARGET_BINDING_REQUIRED` rejection from the same dispatch. An incomplete or unrecognized line leaves the upper warning visible. |
| Receipt-only Work refusal, including an unbound Issue Run | Keep. Work API admission can return `RUNNER_NOT_IDLE` before a dispatch or submitted card. A receipt or Hub Log row alone does not establish a terminal counterpart. |
| Other Task Run pre-Work errors, post-admission failures, Direct Run and Pure Direct Run, Issue Run start and discussion delivery, and other Subagent outcomes | Keep. These can come from different owners and dispatch paths. No same-request terminal counterpart was verified for those distinct Work outcomes. |
| Follow-up input, typed commands, typed Run, and Brief settlement | Keep. Each has a separate input or settlement projection. Its receipt does not establish the ordered terminal evidence used by the three target rejection routes. |
| Local composer, Target preparation, attachment, destination or configuration failure | Keep. Preparation can stop before Work dispatch. Single Entry can fail locally when it must supply missing Target defaults. |
| Unavailable, not-sent, uncertain, or overlapping delivery | Keep while the receipt or same-attempt diagnostic is unconfirmed. Missing output from an earlier overlapping attempt cannot prove which repeat produced later output. |
| Mode assignment, settings activity, startup, connection and recovery progress, and normal exit | Keep. These are independently owned progress, control, or process outcomes. Single Entry allocation and settlement remain in the separate Hub activity/status surface, including when no Runner terminal is visible. |
| Process launch, abnormal exit, close and termination | Keep. Hub or native process failures can occur before or outside Runner terminal output. |
| Recovery failures, incomplete or unverified replay, retained crashes, failed replacements and truncated history | Keep. Available output can belong to an earlier process or omit part of the incident. Dismissal, recovery, retry and retained-output controls have separate lifetimes. |
| Terminal geometry and clipboard-copy failures | Keep. Hub terminal sizing and clipboard operations own these warnings. |
| Preferences, workspace persistence, window lifecycle, file-drop fallback and Hub Log storage | Keep. These Hub and native shell producers have no verified same-incident Runner terminal output. |

- Updated the existing Runner terminal specification at `docs/implementation_specs/runner_terminals.md`. Its route in `docs/implementation_specs/IMPLEMENTATION_SPEC_INDEX.md` still identifies the terminal header owner, and the specification links the focused composer checks. The AgentRunnerHub Project policy index was checked. Correlation consumes existing Work and xterm data without issuing additional Runner requests.

## Validation

- TypeScript and Vite build passed. Vite reported its large-chunk advisory.
- All 19 focused Chromium checks passed. Four used an isolated Runner Work API and terminal writer with the Candidate renderer. The mismatch retained its rejection and recovery guidance, and Restore failed draft recovered both the instruction and attachment. The missing-Target case used `resolve_prompt_target` as its entire draft. The English and Korean Subagent cases kept the header warning until the terminal displayed the localized remedy, then hid it. The Runner retained the Subagent instruction and Hub composer undo recovered its text.
- The remaining checks covered stale output, receipt and output arriving in either order, repeated and independently attributable incidents, pre-Work receipt-only rejection, not-sent and unknown delivery in both composers, attachment preflight, file routing, retained crash output, header dismissal and a preferences save failure.
- The first focused run failed its two Subagent display assertions because each expected a single physical row for a message that wrapped. The corrected assertion checks the complete message across rows. Both reruns passed, including the upper warning and draft checks.

## Review

- The renderer checks ran in isolated Chromium. The test bridge delivered the real Runner fixture receipts and exact writer output for the same requests. This evidence covers Work rejection, terminal rendering and Hub presentation. The installed Tauri window and native PTY transport were outside the run.
- Optional user spot-check after independent Review: submit a conflicting Target from a bound Task Run tab, then submit an instruction with no Target from a ready, unbound Subagent Run tab. Confirm the terminal shows the remedy and the upper warning disappears when that diagnostic arrives. Restore the Task Run draft and attachment using Restore failed draft.

<!-- ISSUE_RUN_CANDIDATE_IDENTITY_BEGIN -->
artifact_ref_json: {"schema_version":"issue-run-candidate-report-v3","issue_run_id":"ir-184","work_group_id":"hub-runner-warning-deduplication","generation":3}
<!-- ISSUE_RUN_CANDIDATE_IDENTITY_END -->
