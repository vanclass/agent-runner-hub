# IssueRun Candidate Report

## Task Info
- Task Number: 449
- Task Title: Audit unknown Runner command warnings
- Task Title (KR): 허브 상단 경고 중복 제거
- Summary: Unknown slash commands have a distinct warning disposition. Hub keeps its upper warning because the Runner terminal diagnostic carries no command request identity.
- Summary (KR): 알 수 없는 슬래시 명령의 경고 표시 기준을 별도로 기록했습니다. 러너 터미널 진단에 명령 요청 식별자가 없어 허브 상단 경고를 유지합니다.

## Work
### Plan

- Trace the unknown slash command from Runner-tab admission through the command acknowledgement and terminal diagnostic. Compare its correlation boundary with Work submission.
- Exercise both outputs from one isolated attempt in the Candidate renderer. Keep the upper warning if the Hub cannot reliably attribute terminal output to the acknowledgement. Recheck earlier warning routes and update the existing terminal specification.

### Implementation

- Extended the isolated Runner fixture to send an unknown slash command through the local-control command handler and retain its acknowledgement and terminal bytes from one invocation. The Candidate replay maps Runner's `error_code` to the native command result's `code`, then feeds the original terminal bytes to the same tab.
- Kept the warning deliberately. `RunnerSessions.ts` routes these attempts through `RunnerControl.command`. The command receipt correlates by request and connection generation. `route_unknown_slash` emits the diagnostic with the requested input and `/help` guidance, but its terminal tree carries no command request identity and has no styled submitted Work card. A repeat of the same command can yield the same visible fields. Terminal arrival after a local marker would still leave delayed or repeated command output indistinguishable. Suppression would require a verified link from the command acknowledgement to its published terminal output.
- Updated [Runner terminal header behavior](../docs/implementation_specs/runner_terminals.md#tab-status-and-closing) through the existing specification index. The owning paths are `RunnerSessions.ts`, `runnerControl.ts` and `runnerSubmission.ts`. The focused checks are `composer-submission.mjs`, `slash-commands.mjs` and the isolated producer in `target-binding-rejection.py`. The AgentRunnerHub Project policy index was checked. Its request-path policy applies to any change to command retrieval or dispatch, and this correction adds no such change.

### Upper warning inventory

| Route | Disposition and evidence |
| --- | --- |
| Fresh Runner-tab Task Run with a conflicting Target | Suppress after the linked submitted card and the complete `TARGET_BINDING_MISMATCH` tree with `validate_target_binding`, `/target` and `/clear`. |
| Fresh Task Run without a leading Target, whether already bound or unbound | Suppress in the Runner tab after the same card and complete `TARGET_REQUIRED` diagnostic with `resolve_prompt_target` and leading-Target guidance. Both composers forward the original text. |
| Named Codex profile disappears after ready, profile root becomes invalid, or profile names collide | Suppress per code, operation and full action after the same card. `CODEX_PROFILE_MISSING` uses `resolve_named_codex_profile` and `/account`. `CODEX_PROFILE_ROOT_INVALID` and `CODEX_PROFILE_NAME_CASE_COLLISION` use `discover_codex_profiles` with distinct actions. |
| Account setup required before dispatch, malformed Target, pending Task release, later Task preparation or resume | Keep. Pre-dispatch refusal has no same-card Work rejection. The other paths have separate error and settlement owners, without a verified complete attributable diagnostic for the upper warning. |
| Ordinary instruction in unbound Subagent Run | Suppress after the same submitted card and the complete localized Runner message for `TARGET_BINDING_REQUIRED` with `/target`. |
| Bound Versioning role without a Project report | Suppress after the same card and complete localized `SUBAGENT_RUN_REPORT_REQUIRED` message with `/handoff`. |
| Bound Subagent Run awaiting role or session selection | Suppress after the same card and the complete localized `SUBAGENT_RUN_SELECT_ROLE_OR_NEW_SESSION` message with `/run`. |
| Bound Research role with invalid input | Keep. Runner prints `ValueError` with `RESEARCH_INPUT_INVALID`, but the terminal Work rejection has an empty code and gives the Hub no matching diagnostic identity. |
| Other Subagent preparation, execution and output failures | Keep. These can lack a matching result code or have separate outcome and recovery owners. Applicable same-attempt equivalence is unverified. |
| Fresh bound Issue Run fails configured SCM source admission | Keep the unconfirmed-delivery warning. The same dispatch prints `ISSUE_RUN_SCM_CLIENT_UNAVAILABLE` and recovery guidance, but Work remains unknown without an allocated identity or confirmed `not_started`. The Hub tells the user to check before resending. |
| Other fresh Issue Run starts and active Discussion | Keep. Starts can remain uncertain. Discussion uses the active Issue Run and admitted wait revision with an independent input result. Terminal equivalence for remaining routes is unverified. |
| Native or Work refusal before dispatch, including unbound Issue Run or busy Runner | Keep. The refusal is possible before Runner publishes an applicable diagnostic. |
| Dispatched unknown slash command from the Runner tab | Keep. The isolated attempt supplies a completed rejection acknowledgement and a terminal tree with `UNKNOWN_SLASH_BLOCKED_BY_STATE`, the input, `route_unknown_slash` and `/help`. The acknowledgement has a request ID, but the terminal output has no matching ID or submitted Work card, so the Hub cannot distinguish identical diagnostics across attempts. |
| Other authenticated slash results, including incorrect usage, disabled commands and `/handoff` | Keep. Commands have their own acknowledgement path. Even when Runner emits a rejection tree, no verified command-to-terminal identity permits suppression. Incomplete, pre-dispatch and unknown command delivery keep independent feedback. |
| Direct, Pure Direct, active-work follow-up, typed Run and Brief | Keep. Their admission and settlement are separate from fresh Work input-admission correlation. Same-attempt equivalence is unverified. |
| Single Entry allocation and delivery | Keep central feedback. Allocation, readiness, configuration and reference preparation can stop dispatch, and the destination terminal need not be displayed. |
| Runner-tab preparation, unsent or uncertain delivery | Keep. Freshness, tab ownership, active-work restrictions and configuration or reference preflight can fail before dispatch. Unknown delivery requires its own no-replay guidance. |
| Missing, partial, stale, truncated or ambiguous terminal output | Keep. A receipt or Hub Log row does not establish publication. A later distinguishable attempt can qualify on its own evidence. |
| Startup, configuration and mode assignment, connection or recovery progress, normal exit | Keep independent status, results and progress. |
| Launch, connection, process exit, close and termination failures | Keep Hub or native feedback. These can occur outside the Runner terminal owner. |
| Retained crash, replacement, recovery and incomplete or unverified replay | Keep retained messages, truncation notices, dismissal and recovery controls. Earlier output can belong to another presentation or omit the diagnostic. |
| Geometry, clipboard and file drop, preferences, workspace or window lifecycle, Hub Log storage | Keep. These Hub and native producers can warn independently of Runner. |

### Retained review findings

- `e3bfdf2fa7f2593712bf26ea5853953c31d828b01134cb9f3093076c649f085f`. `later-confirmed-mismatches-retain-duplicate` is covered by the missing-output case followed by an independently attributable retry. `missing-target-duplicates-omitted-from-audit` is covered by bound and unbound `TARGET_REQUIRED` traces.
- `350a6c603ec6cf84e34fa2ea4a789835be8dfb0b5c79ae6eafc70a5786b6c8ca`. `missing-target-card-matches-its-own-diagnostic` is covered with `resolve_prompt_target` as the entire instruction. `unbound-subagent-rejection-omitted-from-audit` is covered by the localized no-Target traces.
- `3b098fad418b3ef28b711a0d993fd80ee0851448a79070c79ce568ba1d164788`. `submitted-card-and-diagnostic-content-collide` is covered by the quoted mismatch tree and an instruction identical to the no-Target message. `bound-versioning-report-rejection-omitted-from-audit` is covered by the localized Versioning traces.
- `f5321d6273ffd935626aca93ff8dd5933506e15bd710b6760bcba4fe2201968d`. `runner-side-hard-wrap-leaves-duplicate-task-warning` is covered by the 80-column Korean mismatch trace, partial and full guidance, and draft and attachment recovery.
- `483caa442b1d6534bc6a2cecd2c6aebcc5eb69e4459eba99e36867ace4dd75c5`. `warning-inventory-misses-integrated-delivery-routes` is covered by the Research rejection, bound missing Target and both composer forwarding routes.
- `f20d6c8883514ad485173d7e2b70299d3eda1f8961f158638318c7c46ce860d6`. `issue-run-source-admission-warning-missing-specific-disposition` is covered by the isolated source-admission route, where the Runner diagnostic coexists with retained Work uncertainty.
- `93e310eb58cd80a409954cd79f02aed48f040f4a5d4fa30bba8cf75a0b4ca476`. `task-run-missing-profile-warning-duplicates-terminal` is covered by both localized missing-profile traces and the related invalid-root and colliding-profile traces.
- `8b2f91dccc0f6797df37680653d11d7ac958e673773e5e31d5d4705956a68a20`. `unknown-slash-command-rejection-missing-warning-disposition` is covered by the isolated command acknowledgement and Runner tree rendered for one composer submission. The disposition and attribution limit are recorded above.

## Validation
- The production TypeScript and Vite build passed. Vite emitted its bundle-size advisory.
- The 24-check Chromium batch passed. For the unknown slash command, the renderer showed the upper warning from the completed acknowledgement before receiving terminal output and kept it after the full Runner tree appeared. The same batch exercised output before settlement, repeated and ambiguous submissions, Work refusal before dispatch, both composers' forwarding, and native command not-sent and unknown outcomes. The first command test attempt failed during fixture setup because guarded configuration was missing. Enabling the existing Work fixture resolved the setup failure.
- The 15-check trace batch passed with fresh isolated Runner output for 14 cases and a reference preflight check. The Korean 80-column mismatch preserved the rejection and kept its header through partial guidance. The full action suppressed the duplicate, and Restore failed draft recovered the exact instruction and `draft.txt`.
- The focused crash-history check passed. Dismissing an alert preserved retained evidence and a new incident with identical wording still appeared.
- Verified the existing terminal specification route, scoped Git diff, report footer and UTF-8/LF integrity.

## Review
- The Runner process ran against disposable fixture repositories. The Candidate used a headless renderer with the existing native bridge fixture. The installed Tauri window and physical Windows PTY path were outside this observation.
- In the installed Hub, submit an unknown slash command from a ready Runner tab. The terminal should show the command and `/help` guidance, and the Hub should keep its upper rejection. For a Task Run with a conflicting Target, wait for the complete `/target` and `/clear` guidance. Its duplicate upper warning should clear and Restore failed draft should recover the instruction and any selected attachment.

<!-- ISSUE_RUN_CANDIDATE_IDENTITY_BEGIN -->
artifact_ref_json: {"schema_version":"issue-run-candidate-report-v3","issue_run_id":"ir-184","work_group_id":"hub-runner-warning-deduplication","generation":9}
<!-- ISSUE_RUN_CANDIDATE_IDENTITY_END -->
