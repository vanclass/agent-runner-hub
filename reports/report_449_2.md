# IssueRun Candidate Report

## Task Info
- Task Number: 449
- Task Title: Scope duplicate Runner warnings to each submission
- Task Title (KR): 허브 상단 경고 중복 제거
- Summary: Restore duplicate suppression for independently attributable submissions and cover the fresh Task Run missing-Target rejection.
- Summary (KR): 개별 제출을 식별할 수 있는 경우 중복 경고를 다시 숨기고, 새 Task Run에서 Target 블록이 누락된 경우도 처리합니다.

## Work
### Plan

- Reuse the per-tab terminal marker and Work history to distinguish later submissions from earlier rejections with missing output.
- Verify the fresh Task Run missing-Target emission contract before extending suppression. Exercise both Runner rejection routes and the Hub fallback, then update the indexed terminal specification.

### Correction and warning audit

- Replaced the tab-wide ambiguity flag with a comparison against earlier Work attempts in the same presentation. Each attempt gets a fresh terminal marker. An earlier unconfirmed attempt can keep overlapping cards with the same code ambiguous, while a distinct card can establish its own diagnostic. Runner Work history owns the receipts and xterm owns the parsed output.
- Verified the missing-Target resolver, terminal emitter and Work settlement before extending suppression. The two eligible routes require the same accepted API request, a terminal pre-Work rejection, the submitted card, and the matching code, operation and action in the parsed output.

| Upper warning producer and route | Disposition and evidence |
| --- | --- |
| Fresh Runner-tab Task Run, target-binding mismatch | Suppress after the same tab parses the card, `TARGET_BINDING_MISMATCH`, `validate_target_binding`, and the `/target` and `/clear` guidance. The real Runner trace ties the Work rejection and writer output to the submitted request. |
| Fresh Runner-tab Task Run, no leading Target and no verified default | Suppress after the same tab parses the card, `TARGET_REQUIRED`, `resolve_prompt_target`, and the leading-Target action. The Runner accepts this fresh dispatch and its resolver emits the rejection before Work starts. |
| Work admission receipt only, follow-up input, or other Work mode, owner or rejection code | Keep. The receipt can precede dispatch or describe another Work or input owner. Equivalent ordered terminal evidence was established only for the two routes above. |
| Command rejection and typed Run or Brief settlement | Keep. These use separate delivery and settlement contracts. No equivalent same-incident terminal block was verified. |
| Local composer, Target preparation, attachment, destination or configuration failure | Keep. Preparation can stop before dispatch. Single Entry requires a verified default when it must supply missing Target fields. |
| Delivery unavailable, not sent, or outcome unknown | Keep. The Hub has no accepted same-request terminal rejection evidence. |
| Assignment, control observation, connection, startup and recovery progress or normal exit | Keep. These report Hub connection, operation progress, or process outcome. The Single Entry status also reports allocation and destination feedback when the Runner terminal is out of view. |
| Process launch, abnormal exit, closing and termination | Keep. The native process owner can fail before or outside Runner output. |
| Live recovery, incomplete or unverified replay, retained failure, failed replacement and truncated history | Keep. The available terminal can omit the incident or show an earlier process. Dismissal and recovery remain available through the header owners. |
| Terminal geometry suspension and clipboard-copy error | Keep. Hub geometry and clipboard operations supply their own feedback. |
| Hub preferences, workspace and window alerts | Keep. Settings persistence, workspace persistence and the window lifecycle own these alerts. |
| Workspace file-drop fallback and Single Entry Hub Log storage alert | Keep. These report Hub drag-and-drop availability and log storage. |

- Updated the existing Runner terminal specification under its current index route. Checked the AgentRunnerHub Project policy index and reused existing Work and terminal data without issuing an additional Runner request.

## Validation

- `npm run build` passed TypeScript and Vite compilation. Vite reported its large-chunk advisory.
- Both Candidate Chromium cases passed with an isolated real Runner Work API and terminal writer. Each showed its upper warning before terminal delivery and removed it after the Korean Runner output reached the same tab. The mismatch preserved its rejection and recovery commands, and Restore failed draft recovered the original instruction and attachment. The missing-Target case retained the leading-Target guidance.
- Three correlation checks passed for stale and receipt-only output, terminal-first repeats, and a distinct rejection after an earlier missing-output rejection. An ambiguous same-draft repeat retained its warning.
- Eight focused regression checks passed for unknown and not-sent delivery, recovery and dismissal, preferences failures, attachment preflight, and Hub file-drop routing.
- Earlier validation batches failed in the fixture before dispatch. The first lacked a Runner control claim and timed out as a suite. The next used a projected context that still required account setup. The passing fixture supplies an explicit ready context, runs Runner's real admission predicate, and allows both real rejection paths to settle before task preparation.

## Review

- The Candidate ran in isolated Chromium and used the project's test bridge to deliver exact requests and Runner output. The installed Tauri window and native transport were outside this validation.
- A repeat whose card and code still overlap an earlier unconfirmed rejection keeps its upper warning until the presentation boundary. The terminal diagnostic carries no request ID that can distinguish those attempts.
- For a spot-check after Review, send an explicit conflicting Target from a bound Task Run tab, then send a draft with no leading Target in an unbound Task Run tab that has no verified default. Each terminal should show its remedy and the upper warning should disappear once the diagnostic is visible. In the mismatch case, the failed-draft action should restore the text and any attachment.

<!-- ISSUE_RUN_CANDIDATE_IDENTITY_BEGIN -->
artifact_ref_json: {"schema_version":"issue-run-candidate-report-v3","issue_run_id":"ir-184","work_group_id":"hub-runner-warning-deduplication","generation":2}
<!-- ISSUE_RUN_CANDIDATE_IDENTITY_END -->
