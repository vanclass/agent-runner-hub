# IssueRun Candidate Report

## Task Info
- Task Number: 449
- Task Title: Deduplicate Runner warnings using submitted card boundaries
- Task Title (KR): 허브 상단 경고 중복 제거
- Summary: Hide verified duplicate Task Run and Subagent Run warnings after the matching terminal diagnostic appears. Preserve the upper warning when output is missing or ambiguous.
- Summary (KR): 같은 제출의 터미널 진단이 표시되면 Task Run과 Subagent Run의 상단 중복 경고를 숨깁니다. 출력이 없거나 어느 제출의 출력인지 확인할 수 없으면 상단 경고를 유지합니다.

## Work
### Plan

- Check how Runner draws submitted cards and rejection guidance, including the Versioning report route.
- Use the existing tab marker and parsed terminal buffer to distinguish the records. Keep per-attempt fallback feedback and existing dispatch and draft handling.
- Exercise both reported text collisions and the related rejection routes in the isolated Runner and Hub checks, then update the existing terminal specification.

### Implementation and retained findings

- Review `e3bfdf2fa7f2593712bf26ea5853953c31d828b01134cb9f3093076c649f085f`, `later-confirmed-mismatches-retain-duplicate`. An unresolved earlier attempt limits correlation only for overlapping cards in the same tab presentation. A distinct later card can still prove its own matching diagnostic. The focused case also covers the earlier warning and ambiguous repeat.
- Same review, `missing-target-duplicates-omitted-from-audit`. The fresh Runner-tab Task Run path can forward a draft with no verified Target and receive a terminal `TARGET_REQUIRED` rejection. The audit distinguishes this from Hub preparation and API admission refusal.
- Review `350a6c603ec6cf84e34fa2ea4a789835be8dfb0b5c79ae6eafc70a5786b6c8ca`, `missing-target-card-matches-its-own-diagnostic`. Actual submitted-card cells identify a draft containing only `resolve_prompt_target`. The later operation row cannot count as a second card.
- Same review, `unbound-subagent-rejection-omitted-from-audit`. Ready, unbound Subagent Run has its own localized rejection route and remains eligible once the matching console guidance is present.
- Review `3b098fad418b3ef28b711a0d993fd80ee0851448a79070c79ce568ba1d164788`, `submitted-card-and-diagnostic-content-collide`. The Hub joins xterm soft wraps and identifies the card from cells carrying Runner's submitted-input style. It checks the complete card and searches the output after that card. Quoted rejection trees and copied Subagent guidance stay part of the card. A card alone leaves the warning visible.
- Same review, `bound-versioning-report-rejection-omitted-from-audit`. The ready, bound Versioning route uses the same accepted, settled Work receipt and card check, with its own complete localized `/handoff` guidance.
- Checked the adjacent bound Subagent path without a ready role or session. Its pre-Work `SUBAGENT_RUN_SELECT_ROLE_OR_NEW_SESSION` result has a separate localized console warning and `/run` guidance.
- Runner remains the source of the Work outcome and emitted records. The Hub reads the existing tab-local xterm buffer once it has a relevant receipt or a parsed write. Flattened text lost the record boundary. Parsing raw ANSI would duplicate xterm's cursor and wrapping behavior. The Hub uses the existing Work receipt, tab marker and parsed cells without introducing a second output stream or changing input, draft, recovery, or command handling.
- Updated the existing Runner terminal specification and kept the index and focused test routes. Checked the AgentRunnerHub Project policy index. Correlation consumes existing terminal and Work data without adding requests or changing information retrieval.

### Upper warning inventory

| Producer and route | Disposition and grounds |
| --- | --- |
| Fresh Runner-tab Task Run with a conflicting bound Target | Hide after the matching card and `TARGET_BINDING_MISMATCH` rejection tree with `validate_target_binding`, `/target` and `/clear`. Runner settles the same accepted API dispatch as rejected before Work starts. |
| Fresh Runner-tab Task Run with no leading Target and no verified default | Hide after the matching card and `TARGET_REQUIRED` tree with `resolve_prompt_target` and the leading-Target action. Runner emits the tree from target resolution before task preparation. |
| Ordinary Subagent instruction with no bound Target | Hide after the matching card and complete localized no-Target message. Runner displays `/target` and resubmission guidance as part of the dispatch that returns `TARGET_BINDING_REQUIRED`. |
| Ordinary instruction in ready, bound Versioning role | Hide after the matching card and complete localized Project-report instruction. The Versioning early return emits the `/handoff` prompt and settles the same API dispatch with `SUBAGENT_RUN_REPORT_REQUIRED`. |
| Ordinary instruction in bound Subagent Run without a ready role or session | Hide after the matching card and full localized `SUBAGENT_RUN_SELECT_ROLE_OR_NEW_SESSION` console warning with `/run` guidance. Runner returns this result from the readiness check before role execution. |
| Pre-dispatch API refusal, including unbound Issue Run | Keep. API admission may settle without a submitted card or a diagnostic in the terminal. |
| Other fresh Task Run outcomes | Keep. Malformed Target parsing can throw into uncertain API settlement. Profile/account changes and later task pipeline failures have distinct diagnostic and settlement paths. Current Candidate checks did not establish equivalent, attributable output for these paths. |
| Other Subagent outcomes, including `/handoff` and role preparation or execution failure | Keep. Typed commands have separate settlement. Preparation and execution can return variable detail, additional guidance or another result state. Their same-attempt display and receipt combinations were unverified. |
| Direct Run and Pure Direct Run, Issue Run start and discussion delivery, follow-up input, typed Run, commands and Brief settlement | Keep. Each has separate admission or settlement. Their upper feedback remains available where no same-attempt terminal counterpart was established. |
| Composer, attachment, destination, and configuration failure before dispatch | Keep. Hub checks can stop delivery without Runner output. Single Entry's missing-default failure is local even though a Runner-tab missing Target may be forwarded. |
| Not-sent, uncertain, missing, plain-only, truncated, or ambiguous submission output | Keep while the same-attempt diagnostic or submitted-card boundary is unconfirmed. An earlier unresolved overlapping attempt can prevent attribution on a repeat. |
| Mode assignment, settings activity, startup, connection and recovery progress, and normal exit | Keep. Status and controls have their own owners. Single Entry allocation and settlement also appear in Hub activity when no Runner terminal is visible. |
| Process launch, abnormal exit, close, termination, and connection or observation errors | Keep. Native and Hub failures can predate Runner output or occur on a separate connection path. |
| Recovery failure, incomplete or unverified replay, retained crash, failed replacement and history truncation | Keep. Retained output can belong to another process or omit the affected record. Recovery, dismissal and retry controls remain available. |
| Terminal geometry and clipboard failure | Keep. The Hub terminal sizing and clipboard owners emit their own messages. |
| Preferences, workspace persistence, window lifecycle, file-drop fallback and Hub Log storage | Keep. These Hub shell and native feedback paths lack a verified equivalent Runner terminal record. |

## Validation

- TypeScript and Vite build passed. Vite reported its existing large-chunk advisory.
- The 22 selected Chromium cases passed across two runs. The first completed four real Runner cases before the suite timeout. The continuation passed the remaining 18. Seven cases used the isolated Runner Work API and retained terminal writer. The browser checks submitted the exact draft, rendered the card alone, and observed the header warning disappear after the same dispatch's diagnostic. The mismatch restored both the full draft and its attachment. The Subagent cases restored their text through composer undo.
- The remaining selected cases covered output arriving before the receipt, independent and ambiguous repeats, plain and stale output, rejection before Work exists, uncertain and not-sent delivery, attachment preflight, retained crash output, header dismissal, and language and theme changes.
- The initial checks identified lost styling on empty xterm rows, a fixture Target delimiter and localization argument error, and physically wrapped Runner console guidance. The final checks cover each correction.
- The broader exploratory run reached its time limit. Both local-preview URL lifetime assertions also failed at the same line against the frozen source revision. They check preview revocation during uncertain delivery, before the eligible Work rejection and terminal correlation. The broader run did not establish the separate pre-readiness `/files` presentation case before its time limit.
- An earlier exploratory command with missing fixture teardown remained unsettled. The final fixture checks close the dedicated retained backend.

## Review

- The isolated renderer checks used production Runner dispatch and writer paths with a disposable repository and seeded readiness. The Hub test bridge delivered the exact Work results and output to the Candidate xterm renderer. The installed Tauri window and native PTY transport were outside this observation.
- To spot-check the change after independent Review, submit an instruction with a conflicting Target in a bound Task Run tab. The terminal should show the rejection with `/target` and `/clear`, and the duplicate header warning should disappear when that guidance appears. Use Restore failed draft to recover the instruction and attachment.

<!-- ISSUE_RUN_CANDIDATE_IDENTITY_BEGIN -->
artifact_ref_json: {"schema_version":"issue-run-candidate-report-v3","issue_run_id":"ir-184","work_group_id":"hub-runner-warning-deduplication","generation":4}
<!-- ISSUE_RUN_CANDIDATE_IDENTITY_END -->
