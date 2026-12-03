# Session Report

## 1. Task Info
- Task Number: 388
- Task Title: Protect Runner work during Windows tray exit
- Task Title (KR): Windows 트레이 종료 시 러너 작업 보호
- Summary: Require confirmation before tray Exit can interrupt active or uncertain Runner work.
- Summary (KR): Windows 트레이에서 종료할 때 진행 중이거나 상태가 불확실한 러너 작업이 있으면 확인을 요청합니다.

## 2. Work Plan
- Reuse RunnerSessions removal risk at tray Exit admission and preserve the existing shutdown sequence for safe and confirmed exits.
- Share the accessible confirmation presentation with tab removal. Keep each flow's copy, state, and callbacks local, and restore hidden window state after cancellation.
- Extend the focused browser regressions, check the actual Windows tray through the existing native facilities where available, and update the affected specifications.

## 3. Work Summary
- Added a tray Exit decision that reads the canonical removal risk for current Runner tabs at the time of the request. Safe and confirmed requests use the existing Project Management settlement, Runner workspace save, and native destruction path.
- Extracted shared modal presentation for tab removal and Hub exit. Each flow owns its target copy, decision and callback. Hub exit lists the affected tabs, restores visibility on cancellation, and reports presentation errors through the existing Hub window alert.
- Updated the existing Windows tray, Hub preference, Project Management, and native automation specifications, with the root index routing to their owners. Checked the AgentRunnerHub project policy index. Its Runner information retrieval policy did not apply to this shutdown and presentation change.

## 4. Validation Evidence
- Frontend production build and English/Korean catalog validation passed. All 18 focused Playwright cases passed. They covered immediate exit with no tabs or a settled tab, one shutdown for repeated requests, active and unknown work, cancellation and draft preservation, presentation failure, and existing tab removal behavior. Tray events and window visibility were simulated in these tests.
- All 20 native lifecycle fixture checks passed. The Windows `installation-entry` probe also passed with a hidden, isolated WebView2 Hub and no Runner tabs. Following the injected Exit event, the owned process exited with code 0, released its listener, and required no forced termination or foreground activation.
- Actual Explorer tray Exit and the main-window X with live Runner work remain unverified. Desktop discovery did not establish an input target for a task-owned tray icon. The WebView event and browser simulations provide narrower evidence for admission and shutdown.
- Scoped diff and UTF-8/LF checks passed. Existing Korean CSS comments were preserved.

## 5. User Verification Message
- The remaining Windows check requires identifying the tray icon of a dedicated Hub instance with unfinished Runner work. Use the main X to hide the Hub, choose tray Exit, verify that the confirmation is visible, then cancel and confirm the original tab, work and draft are intact. Reopen tray Exit and confirm normal shutdown.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"388","task_workload_id":"da3942e0cf534d7db3e3c534aa7383a4"}
<!-- TASK_END_RUNTIME_METADATA_END -->
