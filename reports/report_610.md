# Session Report

## 1. Task Info
- Task Number: 610
- Task Title: Native acceptance of active-work Quick Settings and reservations
- Task Title (KR): 실행 중 빠른 설정과 예약의 네이티브 인수 검증
- Summary: Verify active-work Quick Settings access, ordered requests, Runner-owned reservation confirmation and post-Run settlement through the Windows Hub and an isolated Runner.
- Summary (KR): 격리된 Runner와 Windows Hub에서 실행 중 빠른 설정 접근, 요청 순서, Runner 소유 예약 확인과 실행 후 정산을 검증합니다.

## 2. Work Plan
- Reuse the Task 608 WG3 implementation and evidence, and Runner Tasks 6655, 6658 and 6659 at Workspace revision `8c2cac55c`. Do not repeat completed implementation.
- Run the existing `task-settings-reservation` case against a disposable Runner installation staged as in Task 601. It will have no Telegram registry, use file-only Git, link the configured test account and leave installed preferences byte-identical.
- Extend that probe only where an outstanding property is not yet observed. During one real TaskRun it will:
  - open all seven menus;
  - submit a next-execution Reasoning change and a second selection while the first is processing, then check ordered delivery and retained receipts;
  - decline and then accept the Run Mode reservation confirmation;
  - check the pending marker and frozen execution settings.
- After Run release, observe the Runner settlement, the committed Run Mode and Reasoning, the Hub presentation, the saved tab preference, unchanged unrelated settings, and all seven menus again.
- Fix production code only for an in-scope defect that native evidence establishes. If a path stays blocked, record the exact missing observation and prerequisite.

## 3. Work Summary
- Native validation found and this task fixed an in-scope Hub defect. After any queued composer submission, `RunnerSessions.submit` re-read `SubmissionQueue.pending` two microtasks before the queue retired its tail, which left `view.submitting` permanently `true`.
  - Quick Settings `waitForSelection` therefore held every explicit selection undispatched for the rest of the Run. No plan request reached the Runner.
  - The flag also gates saved-selection restoration and pool assignment availability.
  - `src/hub/runnerSubmission.ts` now retires the tail before awaiting callers resume. FIFO order, delivery results and rejections are unchanged. Single Entry and the control command queue share the corrected primitive.
- Extended the existing `task-settings-reservation` native case in `tests/native/webdriver/task-interrupt-resume.mjs`. No new production surface or reservation mechanism was added.
  - TaskRun phase: one real Run covers all seven menus during work, and a Fast selection made while a Reasoning request is still processing. It also covers Target and Run Mode reservations, pending markers, frozen settings, post-release settlement, Hub presentation, the saved tab preference, unrelated settings, and all seven menus after completion.
  - Pure Direct phase: the same tab declines and then accepts Runner-owned consent for a Run Mode reservation and observes its settlement.
- Supporting probe changes:
  - `semantic-work.mjs` splits `reserveDuringWork` into reusable steps. `reservationReceipt` can now answer No, scope receipts and match a Target step.
  - `mounted-runner.mjs` gained read-only `hub-selections` and `selection-gate` views.
  - The TaskRun instruction now carries the Target block that the current Runner requires (`TARGET_REQUIRED` otherwise).
  - Fixture configuration reuses one `applyFixtureSettings` helper.
- Added the browser regression `Runner Quick Settings dispatches a selection after a composer work submission` in `tests/e2e/runner-quick-settings.mjs`.
- Ran the case against a disposable Runner staged as in Task 601. It used a one-shot `temp` wrapper, since deleted, with Workspace revision `39ca87c`, which contains Runner Tasks 6655, 6658 and 6659. The disposable Runner had no Telegram registry, used file-only Git, a linked test account and an owned Project registry.
- Specification decision: existing specification updated. `docs/implementation_specs/runner_session_config.md` now records that settled deliveries no longer hold selections and describes the extended probe and its isolation prerequisite. The per-tab FIFO wording in `runner_terminals.md` remains accurate, so it has no specification impact.
- Reused the Task 608 WG3 implementation and its browser, protocol and focused Runner evidence without repeating them.

## 4. Validation Evidence
- The final isolated Windows run passed (`task-settings-reservation`, 432.6 s). [Evidence](../temp/native-probe/368e89c8-1882-4567-b023-5c7f030994a5/task-settings-reservation/evidence.json)
- Active work and ordered delivery:
  - The Runner bound the fixture Target and advertised reservation availability during the active Run. All seven menus opened, each returning focus.
  - Reasoning `low` was selected first. Fast was selected 46 ms later, while `aria-busy` was still `true`.
  - Apply receipts 17 and 19 were both accepted and applied, with request 18 for the second plan between them. The Runner's post-commit settings show Reasoning committed first and then `service_tier` `fast` with Reasoning retained.
  - The frozen execution stayed `gpt-6.2-sol`/`medium`/`default`. Next-execution values were `low`/`fast`, and the Hub showed "medium · Next execution: low".
- TaskRun reservations:
  - The Target reservation (receipt 21) and the Run Mode `issue-run` reservation (receipt 24) registered without consent. The Runner requires consent only to release a Direct session, Target conversation or Brief.
  - While pending, both clock markers showed, Run Mode stayed `task-run`, and the Target and execution settings were unchanged.
- TaskRun settlement:
  - After release, the Run Mode action settled `completed` (`CONFIG_SETTINGS_COMMITTED`). Runner then reported `issue-run`, Reasoning `low` and `fast`.
  - The Hub showed Issue Run without markers and "Run Mode reservation applied.". The tab preference updated to `runMode` `issue-run` with Reasoning `low` and `fast`.
  - Provider `codex`, the Account and the Model stayed unchanged. All seven menus reopened after completion, and every receipt was still retained on the originating Runner.
- Pure Direct consent:
  - The Runner opened its consent interaction for an Issue Run reservation during active Pure Direct work.
  - No produced `CONFIG_CONFIRMATION_DECLINED` (receipt 52) and left no pending reservation or marker.
  - Yes registered the reservation (receipt 71, `confirmed: true`) with the Direct context and Run Mode frozen and the clock marker shown.
  - After release, the action settled `completed`, the Hub showed Issue Run, and the preference recorded `issue-run`.
- Containment: teardown released all owned resources. Installed Runner settings, preferences, Direct policy and Telegram registry stayed byte-identical. The fixture Target never reached the installed Project registry, and the owned Pure Direct root was removed.
- Defect evidence:
  - Before the fix, run 7 showed `view.submitting: true` with an idle configuration service and no request within 3 s of the Reasoning click.
  - An isolated reproduction of the original queue shape reported the caller still submitting after the queue drained. The corrected shape preserved FIFO order and rejections.
  - The new browser regression failed against the original `runnerSubmission.ts` bytes, with Fast never pressed, and passed with the fix.
- Browser and build checks:
  - The affected browser modules (Runner quick settings, composer submission, Single Entry work, session configuration UI, promotion) had 73 passed, 15 skipped and 4 failed.
  - The 4 failures are composer startup and queued-draft cases. They fail identically on the original queue, so they are pre-existing and unrelated to Quick Settings.
  - `tsc --noEmit` passed.
  - The native Node probe suites passed 15 of 16. The remaining case is the `dispatchWork` projection failure Task 608 already recorded.
- Unresolved Runner observation, out of scope for the Hub: the Target reservation registered during the TaskRun without consent, then failed at settlement with `CONFIG_CONFIRMATION_REQUIRED`. The completed Run had created a retained Target conversation that the release check requires consent for. The Hub presented "Project / Target reservation failed (CONFIG_CONFIRMATION_REQUIRED).", and the probe checks that the Hub matches the settled outcome. Fixing the consent timing belongs to a separate Workspace Runner task.
- Not run or not executed:
  - The IssueRun `issue-settings-reservation` case and `quick-settings-work` were not rerun. This TaskRun case established their outstanding properties.
  - `issue-sidebar-lifecycle` still calls the refactored `reserveDuringWork` but was not re-executed.
  - After the passing run, the probe file received only a comment change and the removal of a duplicate `quickButton` definition.
- Setup failures during convergence were not product defects:
  - Git Bash resolved GNU `tar`, so runs launch from PowerShell.
  - The concurrently changing installed `projects.json` was replaced with a fixture-Target containment check.
  - The TaskRun instruction lacked its Target block.
  - Retired plan receipts required apply-based ordering.
  - Pure Direct rejected a root inside the Workspace policy tree.

## 5. User Verification Message
- In a connected Runner tab, submit an instruction and change Reasoning or Fast while it runs. The change should apply immediately, and the control should show "Next execution" until the Run ends.
- During active Pure Direct work, choose Issue Run. Answer No once to check that no clock marker remains, then Yes to check that the clock marker stays until Runner applies Issue Run after the Run.
- A Target reservation made during a Task Run can still fail after release with `CONFIG_CONFIRMATION_REQUIRED`. This is Runner behavior that the Hub reports, not a Hub defect.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"610","task_workload_id":"e779e96d5181409f9c3ce2e9e1e43dac"}
<!-- TASK_END_RUNTIME_METADATA_END -->
