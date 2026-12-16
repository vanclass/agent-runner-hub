# Session Report

## 1. Task Info
- Task Number: 785
- Task Title: Guard unsupported Run Modes and recover settings across Provider changes
- Task Title (KR): 미지원 런 모드 선택 차단 및 Provider 변경 후 설정 복구
- Summary: Keep unfamiliar modes observable while blocking unsupported requests. Separate prior mutation outcomes from verified current settings.
- Summary (KR): 알 수 없는 런 모드를 표시하되 미지원 요청을 차단하고, 이전 변경 결과의 불확실성과 현재 설정의 검증 상태를 분리한다.

## 2. Work Plan
- Trace mode identities from Runner observations and storage through menus, defaults, assignment and dispatch. Share Hub support checks and localize unavailable states.
- Reproduce obsolete Provider scope blocking, preserve receipts and require applicable inspection for recovery.
- Cover synthetic catalogs, restoration, transitions and supported controls with focused tests. Record native and simulated evidence separately and maintain affected specifications.

## 3. Work Summary
- Hub support is owned by supportsRunMode over the existing runModes contract in src/hub/runnerWork.ts. QuickSettings preserves Runner order, shows unavailable identities and localized reasons and leaves the current mode trigger openable. StartupStars, startupDefaults, Single Entry preconfiguration and submission, startupSettings and RunnerConfigService guard selection, saved values, planning, Apply and reservation confirmation. Provider and model restoration remain independent. Runner observation, inspection and receipt contracts still carry unfamiliar strings.
- RunnerWorkspace preserves unfamiliar initialization and navigation metadata. RunnerSession admits only supported initialization. Connected recovery stays within its existing mode families. No production Runner catalog, protocol, Account reservation or interaction-control change.
- Reproduced Task 783's stale lock before editing the service. After an unreadable completed Issue Run Apply and failed readback, switching to Claude and inspecting successfully still blocked Run Mode, Root and Target. The same three locks persisted after returning to Codex. blocksSettings consulted all unknown applications, but observeInspection could only reconcile within the original readbackScope and relied on foreground progress.
- RunnerConfigService now associates accepted inspect pages with request ID, connection and Provider revision. A newer applicable inspection can verify current settings for that revision while leaving the earlier receipt and unknown verification intact. Same-revision reconciliation still compares values. Background collection can satisfy the check, including when cached options lack current evidence. Missing reservation evidence, active uncertainty, cross-connection results and delayed replies cannot establish current values. No mutation replay or inferred assignment success.
- Checked AgentRunnerHub/PROJECT_POLICY_INDEX.md and used runner_information_retrieval_policy.md. The existing docs/implementation_specs/IMPLEMENTATION_SPEC_INDEX.md routes remain valid. Updated runner_session_config.md, runner_navigation.md and runner_terminals.md for the changed support, restoration and recovery boundaries, linking the service and UI checks.

## 4. Validation Evidence
- npm ci and npm run build succeeded. The Vite bundle size advisory remains. All four i18n catalog tests passed and git diff --check was clean.
- Focused Chromium checks with simulated Runner transport passed across 274 distinct cases after corrections. Under test-results/web-app, startup-defaults and subagent-roles passed 34 (3b41bef6), session-config-delivery and session-config 51 (2ac9cb2d), session-config-ui and quick-settings-interactions 39 (a915c0db), quick-settings-startup and hub-selections 27 (03851ef8), single-entry-work 56 (55356582) and quick-settings-config 35 (7a03f92b). Design Run and mode compatibility passed 22 (cd368d0f). The workspace rerun passed all 10 (dcb1f971).
- Simulated future-run coverage checked catalog order, muted disabled state, English and Korean reasons, keyboard and pointer attempts, unchanged startup stars, no unsupported dispatch, cold restoration, external observation, reconnect and explicit recovery. It checked retained logs and draft, connected UI and absence of spurious termination, identity and recovery states. Supported coverage included Design controls, Subagent roles, Issue, Direct Root, reservations and assignment.
- The service reproduction now shows Run Mode, Root and Target locked after failed inspection with Provider still usable. They unlock on current Claude inspection, lock again on return to Codex until current evidence arrives, and remain locked on continued failure. A delayed inspection was discarded. One Apply was sent, its receipt was unchanged and verification remained unknown. A separate delayed Apply never published a selection. The simulated UI exercised subsequent mode, Target and Root changes.
- Initial large Playwright groups reached the global timeout. Smaller groups isolated an overbroad startup guard, a standby catalog fixture gap and obsolete role counts. Preserved independent Provider restoration and corrected the fixtures and assertions. Six workspace cases initially failed in cd368d0f. Updated event publication, legacy recovery-hint setup, incident schema, rename and delivery diagnostics to match the current owners. Reran affected checks successfully.
- Windows WebView2 with the installed Runner passed Single Entry catalog (temp/native-probe/d2effd7b-fcb9-4ae7-ad46-4be444b1e252/single-entry-catalog/evidence.json) and Quick Settings (temp/native-probe/8bf8b094-dfff-4d6f-9748-d932325a7269/quick-settings/evidence.json). Observed supported mode and Target changes, invalid Direct Root rejection, Provider removal and restoration, account, model and reasoning changes. Fast Mode was not toggled because the selected model did not expose both required tiers.
- Earlier native Quick Settings attempts stopped at an unverified read and then a not-yet-mounted Root editor. Updated live catalog expectations and idle/render waits before fresh runs. System drive space interrupted npm and caused a Cargo cache warning. The worktree npm cache workaround and native build succeeded.
- The installed Runner did not advertise a future mode or provide fault injection for unreadable receipts and delayed replies. Those scenarios are simulated only. No macOS host was available.

## 5. User Verification Message
- In a mixed catalog, check that the unavailable mode remains in order, shows “현재 Hub 버전에서 지원하지 않는 런 모드입니다.” in Korean and cannot be chosen or starred. An already active unfamiliar mode should remain connected until you explicitly select a supported mode.
- After an unresolved Apply and independent Provider change, check that Run Mode, Root and Target become editable with current Runner evidence. The earlier outcome should remain unknown.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"785","task_workload_id":"87143ce41e8147be8b876f90e559b77a"}
<!-- TASK_END_RUNTIME_METADATA_END -->
