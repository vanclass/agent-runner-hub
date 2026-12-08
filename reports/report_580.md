# Session Report

## 1. Task Info
- Task Number: 580
- Task Title: Recoverable workload detachment from Runner tabs
- Task Title (KR): Runner 탭의 복구 가능한 작업 분리
- Summary: Add authenticated detachment for eligible Task and Issue workloads while retaining the Runner session and recent export selection.
- Summary (KR): 분리 가능한 Task 및 Issue 작업을 인증된 제어 경로에서 분리하고 Runner 세션과 최근 내보내기 대상을 유지한다.

## 2. Work Plan
- Wire the documented Runner detach capability through native and frontend Local Control. Bind the menu action to the inspected tab, connection and claim, then use completed receipts and existing recovery observations for settlement. Verify recent export identity and exercise focused regressions and isolated Windows acceptance with the installed Runner.

## 3. Work Summary
- Added English and Korean Detach Workload labels and explicit confirmation to the Runner tab menu. Hub asks Runner for availability and sends the exact selection on its originating authenticated connection. The completed release receipt confirms detachment. Uncertain delivery uses the existing observation and recovery owners.
- RecentRunnerWork retains the last export selection across release, adopts a newer recovery reference, and accepts a new Issue allocation even when the initial submission carried an older follow-up hint.
- Updated the existing Runner tab work controls specification in `docs/implementation_specs/runner_terminals.md`. The AgentRunnerHub project policy index selected `runner_information_retrieval_policy.md` for the on-demand inspection path.

## 4. Validation Evidence
- The TypeScript/Vite build, English and Korean catalog checks, and focused native Local Control tests passed. The 118-test native control suite covered authenticated dispatch and correlation, and the exact detach protocol test also passed after the final receipt retention edit.
- Focused Chromium checks passed for completed release, queued admission, stale claim rejection, uncertain release with Ready still projected, unsupported mode, active execution, Auto Resume On, connection replacement, background tab isolation, and a subsequent instruction delivered through the same tab. Recent export checks passed for exact Task and Issue recovery and for a newer independently allocated Issue.
- Windows `task-tab-detach` passed with a disposable suspended Task and the installed Runner. The same session returned to Ready, retained its settings and committed scrollback, accepted a new help command, exported the original ZIP, recovered the exact Task without execution, and switched the export target after a different Task was recovered. Evidence at `temp/native-probe/1fa16a55-285a-44e2-9196-c88238a42039/task-tab-detach/evidence.json`.
- Windows `issue-tab-detach` passed with eligible idle Issue fixtures and the installed Runner. The actual context menu released the exact Issue on the same session. The session returned to Ready with settings and scrollback retained, accepted a new help command, retained its export selection, and recovered the same and then a different Issue without execution. Evidence at `temp/native-probe/28bcf364-506d-4902-b20d-48f88bfeba56/issue-tab-detach/evidence.json`.
- The first Windows Task probe compared the whole viewport, including a repainted prompt. The passing rerun checked committed scrollback. In the first Issue probe the Workload Management picker did not expose the fixture. Runner inventory confirmed eligibility, and the passing rerun used the exact authenticated recovery reference to bind the fixture before the menu interaction.
- Worker-suspended Issue acceptance remains unverified because the isolated desktop fixture supplies eligible idle Issues. New workload delivery was verified through the renderer transport fixture. The Windows cases verified command input and bind-only recovery of independent workloads.

## 5. User Verification Message
- Open the context menu of an eligible Task or Issue tab, select Detach Workload, and confirm. The same tab should return to Ready. Use Export Recent Workload for its ZIP and Recover in Workload Management to reopen its retained context. If the outcome is uncertain, check the exact workload in Workload Management and follow the Runner diagnostic.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"580","task_workload_id":"276094af6e5e4125a3376f0a6841c23b"}
<!-- TASK_END_RUNTIME_METADATA_END -->
