# Session Report

## 1. Task Info
- Task Number: 764
- Task Title: WG-03 Run Mode location choices in Quick Settings
- Task Title (KR): WG-03 실행 모드별 빠른 설정 대상 선택
- Summary: Show the applicable Target or directory and preserve independent Runner and Single Entry selections.
- Summary (KR): 실행 모드에 맞는 대상 또는 디렉터리를 표시하고 Runner와 단일 입력의 선택을 독립적으로 유지한다.

## 2. Work Plan
- Trace committed settings, reservations, picker ownership and preconfiguration through both bindings.
- Share destination visibility across the menu and trigger, isolate edits and guard stale actions.
- Update localized text, specifications and focused interaction tests. Check rendered behavior and document native coverage limits.

## 3. Work Summary
- The shared menu and trigger use RunnerConfigService.settings for live tabs and entry.defaults.runMode for Single Entry. Runner reservations come from pendingSettings. Changing the effective mode dismisses the menu and unmounts its picker. RunnerQuickConfig rechecks applicability before dispatch and Apply.
- Task Run and Issue Run offer registered projects and Workspace. Subagent Run offers the optional registered Target with existing role restrictions. Direct Run and Pure Direct Run offer only directory controls. The same matrix applies to explicit Single Entry modes. Design keeps its previous menu.
- Runner shows — when the active destination is empty. Single Entry retains a field name plus — and offers both destinations when the mode is unset. Target menus retain the — choice. The localized /clear explanation is absent in the five modes. The command and confirmation continuation retain their existing authority and translations.
- A Runner directory clear sends `root: ""`. A reserved clear leaves the current path in the trigger with a localized clock description. Cancel sends `root: null`. A Root-only receipt cannot commit a mode, and a project-mode receipt no longer republishes its incidental Root. Single Entry clears its local directory via null without a live request. Its assignment snapshot, role behavior and preference store are unchanged.
- Updated runner_session_config.md and the browser and Windows probes. The Task availability probe checks that Root controls are absent and verifies an invalid plan separately. The desktop directory editor check now enters Direct Run.
- Applied AgentRunnerHub/PROJECT_POLICY_INDEX.md and runner_information_retrieval_policy.md. Rendering reuses the existing observations and catalogs without new reads.

## 4. Validation Evidence
- `npm.cmd run build` and `npm.cmd run test:i18n` passed, including 4 catalog tests and 1,317 keys. Vite warned about chunk size. Both changed WebDriver modules passed Node syntax checks. Git diff whitespace checks passed. Localized patches preserved UTF-8, LF and untouched bytes. The existing specification index still resolves to Runner Quick Settings and the updated section matches both bindings.
- The project Playwright fixture served the checkout on loopback with controlled Runner and Tauri responses. Initial checks exposed the dash title as an accessible description and a Task-mode fixture in the invalid directory check. Corrected both test assumptions and reran 15 checks successfully. A broader run hit the 120-second limit after 56 passes and an ambiguous Default button selector. Used the exact option name and increased the suite deadline.
- The expanded run (5ad83b22) passed 200 of 202 across quick-settings-*, runner-navigation-domains, runner-add-directory, single-entry-work, subagent-roles, startup-defaults, hub-selections and session-config-ui. The two failures were a stale expectation of Root cancellation in Task and a reconnect fixture reusing the previous presentation generation. The corrected reservation test, restart and ten strengthened Add checks passed (641e6d5b). Reconnect still failed there. After rotating the fixture generation, all three reconnect/restart cases passed (0c43f57b). All 202 have passing evidence across runs.
- Chromium showed Exact in Task, a dash in Direct, the pasted long path after Apply, Exact after switching back, and the same path on re-entry. Clearing showed — and Task still showed Exact. Apply payloads separated `target: "project:Exact"`, mode-only changes, path-only changes and `root: ""`. Pending clear cancellation sent `root: null` in plan and Apply while retaining /kept. Unset Target reservation cancellation sent `target: null`. Bound release used /clear, preserved the Target on decline and allowed re-selection after confirmation.
- All five modes kept the same active sidebar tab, affinity, executed mode list and zero new work observations through location edits after fresh launch and standby promotion. Single Entry covered both editors without a mode, explicit modes, reload, local clear, optional Subagent Target and assignment. No automatic directory substitution was observed.
- Inspected rendered Target and directory screenshots at 640 px. Removed a repeated Direct heading and verified the single field label, input, Browse, Apply and clear action with no orphan sections. Layout checks covered 520–1440 px, full titles, keyboard focus, Escape, outside dismissal, disabled choices, Korean and English. Directory tests exercised typing, clipboard paste, rejected plans, picker selection and cancellation, late results after mode change, draft edit, tab switch and process exit.
- Browser evidence uses a simulated native bridge. No isolated installed Runner or disposable producer was selected for this browser validation. Real desktop folder dialogs, native tab replacement during a dialog, installed Runner policy decisions and native receipt settlement remain unverified. The Windows probes require a separate isolated installation or staged producer.

## 5. User Verification Message
- Quick Settings now follows the committed or explicitly selected mode. Switch between Task and Direct to see each saved destination. Clearing the directory leaves the project intact. Browser checks passed across focused runs. Native desktop interaction remains unverified.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"764","task_workload_id":"91d6860889f740ba89c5d5be7dd91f4a"}
<!-- TASK_END_RUNTIME_METADATA_END -->
