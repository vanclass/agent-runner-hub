# IssueRun Candidate Report

## Task Info
- Task Number: 449
- Task Title: Deduplicate Runner profile rejection warnings
- Task Title (KR): 허브 상단 경고 중복 제거
- Summary: Hub removes duplicate Task Run profile warnings after the corresponding Runner rejection and its complete recovery action appear in the same tab.
- Summary (KR): 같은 탭의 러너 터미널에 해당 거부 진단과 복구 조치 전체가 표시되면 허브가 Task Run 프로필 경고의 중복 표시를 제거합니다.

## Work
### Plan

- Exercise the missing selected Codex profile and adjacent discovery failures through the existing isolated Runner Work fixture. Compare output and settlement with the pre-dispatch account prerequisite.
- Extend the existing Hub warning gate only for matching complete rejection trees. Check partial output, ambiguous attribution, prior reviewed routes and draft recovery. Update the existing Runner terminal specification and record the route dispositions.

### Implementation

- Added missing selected profile, invalid profile root and case-colliding profile names to the existing Task Run Work and terminal correlation. Each route requires the matching rejection code, producer operation and complete recovery action after the same submission's styled input card.
- Exercised these discovery failures by changing only the disposable fixture's configuration after Runner readiness. The actual Runner resolver emitted each rejection before Task preparation, and the existing Work API settled each request as a terminal input-admission rejection with its code. The Hub retained its fallback through receipt-only, card-only and incomplete guidance observations. Submission and draft recovery continue through their existing owners.
- Updated [Runner terminal header behavior](../docs/implementation_specs/runner_terminals.md#tab-status-and-closing). The existing specification index, `runnerSubmission.ts` and `RunnerSessions.ts` owners, and composer test routes still apply. Checked the AgentRunnerHub project policy index. Its information retrieval and request-path specialization was outside this presentation change.

### Upper warning inventory

| Route | Disposition and grounds |
| --- | --- |
| Fresh Runner-tab Task Run, conflicting Target | Hide after the same card and complete `TARGET_BINDING_MISMATCH` tree with `validate_target_binding`, `/target` and `/clear`. The Korean 80-column trace includes wrapped reason and action rows. |
| Fresh Runner-tab Task Run, missing leading Target with a bound or unbound Target | Hide after the same card and complete `TARGET_REQUIRED` tree with `resolve_prompt_target` and leading-Target guidance. Both composers forward the original text. |
| Compatible Task Run Target, selected Codex profile directory disappears after readiness | Hide after `CODEX_PROFILE_MISSING`, `resolve_named_codex_profile` and the complete `/account` action appear after the same card. The Work result carries the same code. |
| Task Run with a profile root that becomes a file after readiness | Hide after `CODEX_PROFILE_ROOT_INVALID`, `discover_codex_profiles` and the full action to fix the root and rerun. The Work result carries the same code. |
| Task Run with case-colliding profile names after readiness | Hide after `CODEX_PROFILE_NAME_CASE_COLLISION`, `discover_codex_profiles` and the full rename or removal action. The Work result carries the same code. |
| Account setup required before Work admission | Keep. With setup required and no selected profile, the eligibility decision blocks on account before dispatch. The post-dispatch profile matcher requires a completed accepted submission and settled input-admission rejection. |
| Malformed Target, pending Task release and later Task preparation or resume | Keep. Target parsing can raise before returning the structured rejection, release reconciliation supplies its own diagnostic and later work uses separate preparation or resume owners. No complete applicable same-card code, operation and action was verified for those routes. |
| Ordinary instruction in unbound Subagent Run | Hide after the same card and the complete localized `TARGET_BINDING_REQUIRED` message with `/target`. |
| Ready, bound Versioning role without a selected report | Hide after the same card and the localized `SUBAGENT_RUN_REPORT_REQUIRED` message with `/handoff`. |
| Bound Subagent Run awaiting role or session selection | Hide after the same card and the localized `SUBAGENT_RUN_SELECT_ROLE_OR_NEW_SESSION` message with `/run`. |
| Bound Research role with invalid structured input | Keep. Runner prints the `ValueError` warning and `RESEARCH_INPUT_INVALID` detail. Work rejects with an empty code, so its result cannot identify that terminal diagnostic. |
| Other Subagent preparation, execution and output failures, including separate `/handoff` settlement | Keep. Preparation can lack a matchable code, and execution and output failures have their own results and recovery. Equivalent terminal evidence was unverified. |
| Fresh bound Issue Run fails configured SCM source admission after dispatch | Keep the unconfirmed-delivery warning. Runner prints `ISSUE_RUN_SCM_CLIENT_UNAVAILABLE` with recovery guidance. Work returned `unknown` without an allocated identity or proven `not_started`. The Hub warning tells the user to verify delivery before resending. |
| Other fresh Issue Run starts and active Issue Run Discussion | Keep. Start settlement can be uncertain, and Discussion follows the active Run's wait revision and input result. No equivalent was verified for the remaining routes. |
| Work refuses before dispatch, including fresh unbound Issue Run or busy Runner | Keep. The refusal can arrive before a submitted card or equivalent diagnostic exists. |
| Direct and Pure Direct, active-work follow-up, typed Run, commands and Brief | Keep their delivery and uncertainty feedback. These have separate admission and settlement paths. No corresponding terminal diagnostic was verified for these warnings. |
| Single Entry allocation and delivery | Keep central Hub Activity and Hub Log feedback when the destination terminal is outside the current view. Allocation, destination readiness, configuration and reference preparation can fail before dispatch. Missing Target instructions are forwarded to Runner. |
| Runner-tab local preparation and delivery | Keep. Freshness, ownership, active-work attachment restrictions, configuration and reference preflight can stop dispatch. Unsent and uncertain delivery retain independent guidance. |
| Missing, partial, plain-only, truncated, stale or ambiguous terminal output | Keep. A receipt, Hub Log row or earlier incident provides no complete terminal proof for this attempt. A later independently attributable submission can still qualify. |
| Mode assignment, configuration, startup, connection/recovery progress and normal exit | Keep independent progress and status in Hub Activity and the header. |
| Launch, connection, unexpected exit, close and termination | Keep. Hub and native failures can occur outside Runner output. |
| Retained crash, replacement, recovery failure, incomplete or unverified replay and history truncation | Keep. Retained output can belong to a different process or omit the complete diagnostic. History, dismissal, retry and recovery retain their individual controls. |
| Geometry, clipboard, file-drop fallback, preferences, workspace persistence, window lifecycle and Hub Log storage | Keep. These local or native producers can report feedback independently of Runner. |

### Retained review findings

- `e3bfdf2fa7f2593712bf26ea5853953c31d828b01134cb9f3093076c649f085f`. `later-confirmed-mismatches-retain-duplicate` was exercised by the independent later attempt after missing output. `missing-target-duplicates-omitted-from-audit` was exercised with bound and unbound Task Run.
- `350a6c603ec6cf84e34fa2ea4a789835be8dfb0b5c79ae6eafc70a5786b6c8ca`. `missing-target-card-matches-its-own-diagnostic` was exercised with `resolve_prompt_target` as the whole draft. `unbound-subagent-rejection-omitted-from-audit` was exercised with both localized terminal traces.
- `3b098fad418b3ef28b711a0d993fd80ee0851448a79070c79ce568ba1d164788`. `submitted-card-and-diagnostic-content-collide` was exercised with a quoted mismatch tree and an exact no-Target warning draft, each checked with only the card visible. `bound-versioning-report-rejection-omitted-from-audit` was exercised with the localized Versioning traces.
- `f5321d6273ffd935626aca93ff8dd5933506e15bd710b6760bcba4fe2201968d`. `runner-side-hard-wrap-leaves-duplicate-task-warning` was exercised at 80 Runner columns with a partial action, then full guidance and exact draft and attachment recovery.
- `483caa442b1d6534bc6a2cecd2c6aebcc5eb69e4459eba99e36867ace4dd75c5`. `warning-inventory-misses-integrated-delivery-routes` was exercised through the Research rejection, bound missing Target and exact forwarding and feedback in both composers.
- `f20d6c8883514ad485173d7e2b70299d3eda1f8961f158638318c7c46ce860d6`. `issue-run-source-admission-warning-missing-specific-disposition` was exercised with the isolated SCM admission diagnostic and retained Work uncertainty. Pre-dispatch refusal and Discussion have separate dispositions.
- `93e310eb58cd80a409954cd79f02aed48f040f4a5d4fa30bba8cf75a0b4ca476`. `task-run-missing-profile-warning-duplicates-terminal` was exercised with both localized trees, including a hard-wrapped Korean action. The observed profile-root and profile-name discovery failures share its Work settlement and each now has a distinct disposition and test.

## Validation

- TypeScript type check passed. The Chromium batch passed 26 checks, including 14 isolated Runner traces replayed through the Candidate renderer with the matching Work result. Profile checks observed the upper warning before the matching diagnostic, its removal after complete guidance and exact draft recovery. The Korean mismatch check recovered both the exact draft and `draft.txt`.
- The 29-check regression batch passed. It covered repeated and ambiguous mismatch output, output before receipt settlement, pre-dispatch rejection, text forwarding in both composers, unknown or unsent delivery, and local reference preflight. The first batch also exercised crash-history dismissal.
- Verified the specification route, scoped diff, protected report fields, UTF-8 without BOM and LF.

## Review

- Validation used disposable Runner repositories and a headless Candidate renderer with the project-owned native bridge fixture. The installed Tauri window and Windows PTY transport were outside the observation.
- To verify in an installed Hub, submit a conflicting Target in a bound Task Run and wait for the full Runner recovery action. The duplicate upper warning should disappear and Restore failed draft should recover the instruction and selected attachment.

<!-- ISSUE_RUN_CANDIDATE_IDENTITY_BEGIN -->
artifact_ref_json: {"schema_version":"issue-run-candidate-report-v3","issue_run_id":"ir-184","work_group_id":"hub-runner-warning-deduplication","generation":8}
<!-- ISSUE_RUN_CANDIDATE_IDENTITY_END -->
