# Session Report

## 1. Task Info
- Task Number: 363
- Task Title: Preserve Runner sessions when the Hub closes to tray
- Task Title (KR): Hub를 트레이로 닫을 때 Runner 세션 유지
- Summary: Trace the Hub's Windows close and restore path, then separate window hiding from workspace persistence and native PTY cleanup on exit if the existing tray owner is established.
- Summary (KR): Windows에서 Hub 닫기와 복원 경로를 확인하고, 기존 트레이 동작의 담당 기능이 확인되면 창 숨기기와 종료 시 작업 공간 저장 및 네이티브 PTY 정리를 분리한다.

## 2. Work Plan
- Trace the main window close request from the Hub to Tauri and check the supported Windows launch and automation paths for an existing tray owner.
- If the existing tray path is established, remove the shutdown coupling from that path and preserve page unload, React disposal, workspace persistence, and native destruction cleanup.
- Run focused browser and native lifecycle checks and use the existing native probe with a dedicated Windows Hub process to verify X, tray restore, and exit separately. If the tray path cannot be established, record the discrepancy before editing product behavior.

## 3. Work Summary
- Blocked on the existing tray path. At checkout `6b8fa6d33075edeec7c294caa7751ac58db68e6d`, the Hub's X action reaches the Tauri close-request listener in `src/hub/Hub.tsx:82`. Its callback calls `RunnerSessions.intentionalShutdown()`. Tauri's installed JavaScript adapter then calls `destroy()` because the callback allows the request.
- `RunnerSessions.intentionalShutdown()` marks tabs as closing, closes recovery, and saves the workspace through `RunnerWorkspace`. The Hub also connects page unload and React disposal to that owner. `src-tauri/src/desktop_terminal.rs:29` invokes `Sessions.close_window()` on destruction, which uses the existing Session and Windows Job Object cleanup. Application teardown also closes outstanding sessions through the registry's drop path.
- The supported Windows launcher builds and starts the Tauri executable directly. No tray handler or restore or exit integration was established in the checkout or the supported launch path. Product source was left untouched under the task's stop condition. The AgentRunnerHub policy index selects no applicable project leaf. There is no implementation specification impact.

## 4. Validation Evidence
- The existing Windows x64 `renderer-probe` passed. The dedicated process owned PID `26320` and HWND `23007128` before and after nonactivating display. Its native owner posted `WM_CLOSE` to the owned window and recorded exit code `0`, `forced=false`, and listener release. This is the Windows close-request path. The probe did not need a physical click or desktop focus. [Native evidence](../temp/native-probe/ae059897-3eeb-44f3-8e37-6864371e834f/renderer-probe/evidence.json)
- The Windows `background-workspace` probe passed with the existing Runner installation and an isolated Hub profile. The first Hub exited normally with live Runner tabs. Relaunch changed PID `17924` to `34736` and HWND `4195260` to `124454934`. The saved tab UUIDs, order, name, and settings were restored with new PTY bindings. The case also verified settlement of an explicitly removed Runner in the restarted Hub. [Workspace evidence](../temp/native-probe/ae059897-3eeb-44f3-8e37-6864371e834f/background-workspace/evidence.json)
- Seven focused Chromium tests and 23 native probe lifecycle and ownership tests passed. Focused Rust fixtures passed for window destruction, termination with pending output, and job termination failure. The Windows `runner_job` integration target passed four tests and ignored its child fixture entry. It verified owned descendant settlement and isolation.
- The separate installed-Runner Rust shutdown test failed at its Unicode and multiline output assertion in `src-tauri/src/desktop_terminal/tests.rs:106`, before reaching its per-PTY window-shutdown assertions. Direct per-PTY settlement at GUI exit remains unverified. Active work through hide and tray restore also remains unverified because the supported close path exited the application.

## 5. User Verification Message
- Please identify the Hub build, launcher, or utility that provides the tray behavior you use, including its restore and exit actions. The currently supported Windows close action ends the Hub process, so the tray-preservation change is blocked on that integration.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"363","task_workload_id":"084de2c5080b44eeb03463d4f55a72f8"}
<!-- TASK_END_RUNTIME_METADATA_END -->
