# Session Report

## 1. Task Info
- Task Number: 579
- Task Title: Investigate Claude Runner desktop notification popup delivery
- Task Title (KR): Claude Runner 데스크톱 알림 팝업 누락 여부 조사
- Summary: Investigation and validation only. Trace Runner work notifications from Provider result through Runner settlement, Local Control events, Hub observation and deduplication, dispatch and the native popup, compare Claude with Codex across run modes and categories, and attribute any confirmed loss path to its owner.
- Summary (KR): 조사 및 검증 전용 작업이다. Provider 실행 결과부터 Runner 작업 정산, Local Control 이벤트, Hub 관찰과 중복 제거, 알림 전달, 네이티브 팝업 표시까지 Runner 작업 알림 경로를 추적한다. 실행 모드와 알림 종류별로 Claude와 Codex를 비교하고, 확인된 누락 경로를 책임 소유자에게 귀속한다.

## 2. Work Plan
- Scope: read-only investigation of the project-owned Hub (`src/hub/*`, `src-tauri/src/desktop_terminal/*`, `src-tauri/src/desktop_notifications.rs`) and read-only inspection of the Workspace Runner event producers. No production source edits. The only write is this active report. Diagnostic and probe output goes to task-owned temporary locations.
- Static trace, per stage: (1) Provider execution result for Claude and Codex in Runner, (2) Runner work settlement and the events it emits for completion, interruption and user request, (3) Local Control event publication, (4) Hub reception in `desktop_terminal/events.rs` / `control.rs` / `work_acceptance.rs`, (5) Work observation and deduplication in `runnerWork.ts` / `HubWorkNotifications.ts`, (6) dispatch in `notificationDispatch.ts` / `useWorkNotificationPopups.ts` / `desktopNotifications.ts`, (7) native popup in `desktop_notifications.rs`. At each stage, look for Provider-specific branches, missing settlement events, identity mismatches, ordering issues and unsupported results. Cover Pure Direct, Direct, TaskRun, IssueRun and Subagent run modes. For TaskRun, check how `published_revision` is consumed.
- Evidence review: diagnostics for Runner task 6439 and Hub task 572 (report and retained evidence, where available).
- Native validation on Windows: reuse `desktop-work-toast-claude` (`tests/native/webdriver/semantic-work.mjs`) through `tools/native-probe/hub.mjs` with an isolated test Hub instance. This exercises a real Claude Pure Direct Run while the originating tab is inactive and another application is in the foreground. Compare with the equivalent Codex `background` case where needed. Run a TaskRun notification case (`task-interrupt-resume` notification variant) only against an authorized disposable target, if one is available; otherwise record it as unavailable. Do focused reproduction for other modes only where the static trace shows a distinct or unresolved path.
- Classify each finding as generation, transport, deduplication, native visibility or Z-order. Separate confirmed defects, potential defects, expected behavior and verification gaps. Record the owner (Runner or Hub) and the smallest correction for each confirmed defect, without implementing it.
- Safety: preserve user preferences and active workloads. Do not terminate user-owned processes. Do not publish to production projects. Clean up only fixture-owned processes, using their captured handles.

## 3. Work Summary
- Investigation only. No production source, test, specification or setting was changed. The only edit is this report.
- Traced path (Hub at HEAD `1de8563`, which already includes the task 572 Z-order fix):
  1. Provider result: Codex `direct_run_lifecycle._submit_turn_once`; Claude `_execute_native_turn` → `_settle_native_turn`.
  2. Runner settlement: `local_control/work.py` `WorkEvidence` (`direct_result`, `exec_run`, `runner_state`, `issue_state`, `subagent_state`, `event`).
  3. Local Control publication: `work.changed`.
  4. Hub reception: `src-tauri/src/desktop_terminal/events.rs` (sequence, identity, envelope) and `work.rs`.
  5. Observation and deduplication: `runnerControl.ts` → `runnerWork.ts` `upsert`/`observeSuccess`, then the per-tab sets in `HubWorkNotifications.ts`.
  6. Dispatch: `notificationDispatch.ts`, `useWorkNotificationPopups.ts`, `desktopNotifications.ts`.
  7. Native popup: `desktop_notifications.rs`.
- Hub finding: no Provider-specific branch exists anywhere from step 4 through step 7. The Hub notifies only from a live, start-confirmed, non-uncertain Work observation. Any `unknown` outcome or admission marks the attempt uncertain and suppresses completion and interruption cards. Provider differences can therefore enter only through the Runner Work facts.
- Confirmed defect D1 (Runner, interruption/failure category, notification generation failure):
  - Owner: `src/runner/session/direct_run_lifecycle.py` `_settle_native_turn` (Claude only).
  - Affected path: Claude Direct Run and Pure Direct Run turns that start and then end with a settled native error result.
  - Causal chain: the Claude FAILURE result never sets `execution_outcome` (only `not_started` for unissued queries). `WorkEvidence.direct_result` treats FAILURE as proven only with `execution_outcome` in {`failed`, `not_started`}, so it publishes `state=unknown`, `outcome=unknown`, `terminal=false`. Hub `upsert` then marks the attempt uncertain, `observeWork` returns before the interruption rule, and no "Work Interrupted" card or sound is produced. The tab activity also stays `unknown`.
  - Codex: the equivalent path sets `execution_outcome = backend_result.terminal_status`, so a failed started turn becomes terminal `failed` and the Hub notifies.
  - Smallest correction (Runner, separate Workspace task): in `_settle_native_turn`, when the native turn is settled and `result.status == 'failed'`, set `outcome['execution_outcome'] = 'failed'`, matching the Codex result contract. Revisit the `failed` row of `tests/test_claude_direct_control.py::test_local_work_keeps_non_success_outcomes_distinct`, which currently pins `unknown`, and add the started-then-error variant. No Hub change is needed.
- Expected behavior, not defects:
  - Claude completed turns that are unsettled or need input reconciliation publish Work `unknown` and give no completion card. Codex does the same when App Server cleanup is unverified (FAILURE with `execution_outcome=completed` → `unknown`). This is truthful unproven settlement and is equivalent across Providers.
  - TaskRun completion plays only a sound. The "Task Published" card comes solely from the first `result.published_revision`, which `WorkEvidence.runner_state` projects from the committed SCM receipt while the Task is still nonterminal. This is independent of later finalization, and `session_complete` only adds the generic `revision`.
  - Event coverage loss or a malformed event retires delivery and resubscribes. After the baseline, `syncInventory` re-reads `work.list`. Entries beyond the first-page watermark are applied as live, so a missed terminal event still notifies once; the per-tab `completed`/`interruptions` sets and `notifiedSuccesses` prevent duplicates.
- Potential issue, inconclusive: 19 of 31 retained Claude Direct `completed` exec records (2026-11-26 to 2026-11-30) fail the current `task_process_settled` predicate. They all use an older process-observation format (`before/after/reader_settled`). All 12 records in the current format (since 2026-12-04) are settled. This does not establish a current intermittent cause, but it may explain historical missed Claude completion cards from Runners of that period.
- Comparison matrix (Provider | Run Mode | category | expected trigger | actual observation | status):
  - Claude, Codex | Pure Direct, Direct | completion | terminal `succeeded` with confirmed start | shared Work producer; Claude Work success over Local Control verified in Runner 6439; Hub path Provider-neutral | Runner and Hub semantics verified; native Claude popup BLOCKED (see Validation)
  - Claude | Pure Direct, Direct | interruption (user interrupt) | settled `interrupted` → terminal `interrupted` | Runner fixture: `interrupted`, started | verified at Runner Work level; popup not natively observed
  - Claude | Pure Direct, Direct | interruption (failed after start) | terminal `failed` | Runner production path with controlled host: `unknown/unknown`, `terminal=false`, `started_event_id=3` → Hub suppresses | CONFIRMED DEFECT D1 (Runner)
  - Codex | Pure Direct, Direct | interruption (failed after start) | terminal `failed` | `execution_outcome` from backend terminal status → terminal `failed` → popup | static source evidence; not natively run
  - Claude, Codex | TaskRun | completion ("Task Published") | first `published_revision` while nonterminal | Runner ordering test passes; Hub e2e passes; Provider-neutral `runner_state` projection | verified at Runner and Hub fixture level; real Claude TaskRun popup NOT RUN
  - Claude, Codex | TaskRun | interruption | `task_suspension` with user interrupt, or `TERMINAL_FAILURE` | Provider-neutral lifecycle projection; Hub e2e passes | fixture-verified; native not run
  - Claude, Codex | IssueRun | completion and interruption | committed typed Run receipt and Work | Provider-neutral `issue_state`; Hub e2e passes | fixture-verified; native not run
  - Claude, Codex | Subagent Run | completion and interruption | accepted or settled invocation | explicit Claude start evidence (`claude_code_cli` + `native_session_id`) in `subagent_state`; Hub e2e passes | fixture-verified; native not run
  - Claude, Codex | all | user request | observation attention fields (`account_setup_required`, restart confirmation, `AWAITING_USER_COMMAND` reasons, IssueRun user action, subagent correction) | Hub logic Provider-neutral; Runner production of these reasons for Claude not traced end-to-end | static only; verification gap
  - all | all | native visibility and Z-order | shared nonactivating topmost popup | task 572 fix present at HEAD; not re-observed in this task | prior evidence only
- Further implementation is necessary: one Runner correction (D1) as a separate Workspace-owned task. No Hub correction is indicated.

## 4. Validation Evidence
- Native Claude Pure Direct (`desktop-work-toast-claude` through `tools/native-probe/hub.mjs`, installed Runner `D:/Codex/agent-workspace`, owned Hub profile): BLOCKED twice, no Work submitted.
  - Run 1 (evidence `temp/native-probe/b1de3ba0-7e16-4c1e-8d6c-79eeddd0d410`): the shared Direct Root preference points to the deleted worktree `.../AgentRunnerHub/568/task-568`. The case therefore fell back to this checkout, and Runner rejected it with `DIRECT_POLICY_DETECTED` (an ancestor `AGENTS.md`).
  - Run 2 (evidence `temp/native-probe/7ec0cefb-0f6f-4de2-b562-ab3475ff4748`): a disposable policy-free Root under the user temp was planned as `direct_root_preference: official_owner_update`. The case blocks rather than change the user's saved preference.
  - The disposable Root was removed. The preference file is unchanged (revision 124).
  - Not observed as a result: the Claude completion-to-popup path, inactive-tab and foreground-application conditions, popup visibility and focus preservation.
- Codex native comparison (`desktop-work-toast-background`): not run. That case edits the Direct Root to this checkout without a preference guard and would overwrite the same saved user preference.
- Real Claude TaskRun publication popup: not run. No existing native case observes a real "Task Published" card. `task-interruption-toast` uses the configured Provider, covers interruption only, and needs Telegram settlement isolation. No authorized disposable Target was supplied.
- Runner focused tests (installed Python env, workspace checkout, read-only):
  - `tests.test_claude_direct_control...test_local_work_keeps_non_success_outcomes_distinct`: OK (96 s). Pins Claude `failed` (no start) → `unknown`, `interrupted` → `interrupted`, unsettled → `unknown`.
  - Task-local diagnostic reusing that production fixture with events `init`, `message_start`, error `result`: Work `state=unknown`, `outcome=unknown`, `terminal=False`, `started_event_id=3`, `owner=direct_settlement`. This confirms D1 on the Runner production path with a controlled native host; it is not live Claude evidence.
  - `tests.test_runner_completion...test_publication_success_keeps_terminal_completion_path`: OK (171 s). `published_revision` appears in a nonterminal `work.changed` before Task-End notification handling and is retained with `revision` after completion.
- Hub renderer, synthetic Runner packets (`npm run test:e2e -- runners.spec.mjs --grep ...`): 5 passed. Cases: live events across inactive tabs and reconnects, TaskRun interruption, IssueRun receipts, SubagentRun, popup action exclusion. These prove Hub semantics only, not native visibility.
- Retained-history tally (read-only, 32 Claude and 112 Codex Direct exec records): see the inconclusive item in Work Summary.
- Not verified: native popup visibility, Z-order and focus preservation for any real Provider run in this task; Claude production of user-request attention reasons; native Direct Run, IssueRun and Subagent Run with Claude.
- Cleanup: helper scripts removed. Blocked-run logs (`temp/579-claude-toast*.log`) and native-probe evidence directories are retained as reproduction records. All of these are git-ignored. No user processes or settings were touched.

## 5. User Verification Message
- Result: the Hub notification pipeline treats Claude and Codex identically. One Claude-only gap is in Runner. When a Claude Direct or Pure Direct turn starts and then fails, Runner reports the outcome as "unknown" instead of "failed". For that case the Hub shows no "Work Interrupted" popup, while Codex shows one. A small Runner fix (separate Workspace task) is recommended. TaskRun "Task Published" popups correctly use the published revision before finalization.
- The real end-to-end Claude popup check could not run because your saved Pure Direct Root points to a deleted folder (`.../AgentRunnerHub/568/task-568`). To unblock it, choose Pure Direct Run in Hub Quick Settings and apply an existing folder you want to keep as the Direct Root. That folder must have no `AGENTS.md` in it or above it. Then rerun: `node tools/native-probe/hub.mjs --case desktop-work-toast-claude --runner-root "D:/Codex/agent-workspace"`.
- Still unverified: actual popup visibility for a real Claude run, a real Claude TaskRun publication popup, and the user-request popups.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"579","task_workload_id":"02a79463f29b49c9957304f310695336"}
<!-- TASK_END_RUNTIME_METADATA_END -->
