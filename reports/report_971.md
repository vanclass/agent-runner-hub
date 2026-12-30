# Task Report

## Task Info
- Task Number: 971
- Task Title: Recover Runners after control loss and continue specialist conversations
- Task Title (KR): 제어 연결이 끊긴 Runner 복구와 전문 대화 이어가기
- Summary: A tab whose Runner is alive but lost its control connection now offers Recover, and Subagent, Language, Design and Art conversations continue as the same workload. The current Runner (7624) refuses Design and Art recovery because of its own defect.
- Summary (KR): 제어 연결만 끊기고 Runner가 살아 있을 때 탭 메뉴에서 Recover를 쓸 수 있습니다. Subagent, Language, Design, Art 대화를 같은 작업으로 이어갑니다. 현재 Runner(7624)는 자체 결함으로 Design과 Art 복구를 거부합니다.

## Purpose
A DesignRun conversation completed normally in the Runner terminal, but the Hub tab displayed unknown activity. After several conversations, Local Control disconnected with "Runner control frame exceeded v1 limit".
The affected Runner remained inaccessible, configuration and generated-image connectivity disappeared, and the tab offered Restart without Recover.
Restore reliable interaction and make recoverable workloads accessible after control failure, including specialist dialogue modes.

## Work
- Unknown activity: the native Hub rejected specialist `recovery.changed` events from Runner 7623, which repeatedly dropped event coverage and left the tab unknown. Hub now accepts specialist modes, references and lifecycle evidence.
- Frame limit: Runner 7621 fixed the oversized messages by paging Work and referencing large results. Hub keeps its matching 65,536-byte limit and still treats an oversized line as a lost connection. A `RESPONSE_FRAME_TOO_LARGE` reply now affects only its own request, and an executed command keeps its accepted outcome.
- Recover: the existing tab menu offers it next to Restart when an established connection failed, the process still runs and the tab retains a reference or Product. Startup, stale observations and unknown activity do not qualify. Hub confirms the original process exit before adoption and submits no instruction. A failed recovery keeps its target and a diagnostic.
- Subagent uses `recovery.recover` with the exact role, workload name, run ID and original session.
- Design and Art use `recovery.adopt`, because Runner always asks the user to confirm them. The user answers in the recovered tab. Hub reads `recovery.current` after each settled turn, since Runner announces the turn before writing its checkpoint. If the digest is still old, Hub resolves the same run ID once through `workload.actions.resolve`.
- Language keeps the Product and `discussion_run_id` apart from the `language_advisor` reference. Recover binds the Product and calls `language.resume` only for the same discussion.
- An ordinary Restart or Hub start of a Design or Art tab still restores the Product selection without a question.
- Runner code, export selection and export menus were not changed. The terminal, Workload Management and native automation specifications were updated.

## Validation
- Actual Hub, new Windows case `control-loss-recovery`, with an isolated Runner 7623 and controlled Advisor replies: passed. Three Design turns with long Korean instructions each returned to Verified idle. A 70 KB control line then disconnected the tab while its process stayed alive. The menu showed Recover and Restart. After Recover and the confirmation, the original process had exited, the same run ID and digest were restored with no submission, and another turn completed. Provider and Run Mode controls stayed enabled.
- Actual Hub, same case with the current Runner 7624: Design recovery was refused with `RECOVERY_PREREQUISITE_UNAVAILABLE`. Hub kept the exact target and showed the diagnostic.
- Real Runner source with a simulated Advisor, rendered in headless Chromium: Language Recover continued the same `discussion_run_id` in a new session. A Runner 7623 test, edited in a disposable copy to call `recovery.recover`, restored and continued a Subagent without a confirmation.
- Simulated Runner in the browser: Recover for Subagent, Design and Art, an advanced digest, refusal, declining, ordinary Restart and reload, changed Language plans, and repeated large Korean Design replies with the generated-image gallery all passed.
- Affected browser regressions: 667 passed, 5 skipped and 9 failed. The same 9 fail on the unmodified baseline (4 `runner-tab-menu`, 4 `work-pages`, 1 `runner-auto-recovery`).
- Native library tests: 310 passed, 39 ignored. The type check and production build passed. `npm run test:i18n` fails on unused keys, with the same list on the baseline.

## Findings
- Original unknown status: cause not proven. The Hub logs hold one `CONTROL_INVALID_FRAME` at 01:34 on 2026-12-31 and no subscription or observation failure. The event rejection fixed here was reproduced, but it needs Runner 7623, which is newer than the incident. The request that sent the oversized frame is also unknown.
- Runner 7624 defect: Design and Art recovery always fails with "Product checkpoint changed". `recovery/product.py` lists candidates with `activity=True` and compares them with records read without it, so `last_used` always differs. Runner's own `test_replacement_discussion` fails on 7624 and passes on 7623. A Runner fix is required before users can recover these conversations.
- If a Design or Art discussion becomes a registration or inspection while control is lost, Hub knows only the discussion run ID. It keeps that target and does not guess the new run.
- Runners before 7623 supply no specialist reference, so their tabs offer only Restart unless another context was retained. After a disconnection the tab shows unknown activity until recovery, as before.
- For the later export work: `recovery` in the tab record holds exact Subagent, Design and Art references, and `productRun.discussion` holds the Language plan. `RecentRunnerWork` already reads `recovery.adopt` receipts, which Design and Art recovery now produces.
- Unverified: Art, Subagent and Language recovery in the native Hub window, generated images there, and live Provider replies. The native case covers Design with controlled replies only. The long replies and image gallery were checked with the simulated Runner.
