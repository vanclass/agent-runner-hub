# Session Report

## 1. Task Info
- Task Number: 365
- Task Title: Keep Windows Hub sessions running in the system tray
- Task Title (KR): Windows 시스템 트레이에서 허브 세션 유지
- Summary: Hide the existing Hub window on X, restore the same window from the tray or a completion notification, and persist and shut down owned Runner sessions on explicit Exit.
- Summary (KR): 창 닫기 버튼을 누르면 허브를 트레이에 숨기고, 트레이나 완료 알림으로 같은 창을 복원한다. 명시적으로 종료하면 작업 공간을 저장하고 허브가 소유한 Runner 세션을 정리한다.

## 2. Work Plan
- Add Windows tray ownership to the native Hub and route tray and notification activation to the existing main window.
- Handle explicit Exit through the existing Hub workspace save before native destruction. Preserve window-owned PTY and Job Object cleanup and Runner tab removal behavior.
- Update launcher guidance and native probe shutdown. Build the Windows application and observe the close, hidden Runner progress, restoration, notification activation, and explicit Exit paths independently on the host.
- Run focused lifecycle and tab removal regressions and update the affected implementation specifications from the results.

## 3. Work Summary
- The native Windows Hub owns the application icon, localized Open Hub and Exit menu, and the main-window close request. X hides the existing window once the tray is reachable. Tray and completion-card activation share one Tauri show and unminimize operation followed by a Windows foreground request.
- The Hub listens for explicit Exit, calls the existing workspace save and recovery shutdown, and requests native destruction. The existing destroyed-window handler closes the toast window and settles the owned PTYs through `Sessions.close_window()` and the existing Job Objects.
- The Windows root launcher and Tauri development messages explain how to exit. Background native probes use the same explicit Exit event and verify process settlement through their original handles.
- Updated the existing lifecycle and notification specifications in `docs/implementation_specs/runner_terminals.md`, `hub_preferences.md` and `native_automation.md`, with an index route to the native owner, WebView handoff and background restart case. Checked the AgentRunnerHub project policy index. Its Runner retrieval policy concerns a separate responsibility.

## 4. Validation Evidence
- **Windows X and hidden work.** On the Windows host, the task-owned Tauri probe used the installed Runner and an isolated Hub profile. The actual `WM_CLOSE` request hid HWND 21766498 in PID 15504 without a dialog while authenticated Work was active. The same process, HWND and Explorer-registered icon remained live. That Work completed successfully and delivered its reply marker into the live xterm buffer while the HWND was still hidden.
- **Tray restoration.** Invoking the registered Hub icon through the Windows Explorer accessibility control restored and brought HWND 21766498 to the foreground. The same selected tab, PTY 1, authenticated generation 2, earlier terminal history and unsent draft were present. A subsequent `/help` request reached the same session.
- **Completion notification.** A second actual close hid the same HWND. The Work completion card was visible while the Hub was hidden. Clicking the live card in its WebView restored the original foreground HWND and selected the originating tab.
- **Explicit Exit and restart.** The native tray displayed the exact Korean and English labels. Selecting Exit with the owned Win32 menu command closed the Hub with code 0 and no forced cleanup. All 15 retained descendant handles, including both installed Runner roots and their observed children, had exited. The same isolated profile restored the tab ID and name under a new Hub PID and PTY. A separate native menu Exit run independently settled 15 tracked descendants and restored its saved tab.
- **Tray failure.** Removing only the fixture's tray icon and issuing `WM_CLOSE` kept the exact HWND visible and produced a Hub diagnostic. The fixture subsequently exited through the normal shutdown handoff.
- **Native probe regression.** `node tools/native-probe/hub.mjs --case background-workspace --runner-root …` passed with the installed Runner. Both processes exited with code 0, released their driver listeners and stayed nonactivating through shutdown. Its restart and tab removal assertions passed independently of the earlier Unicode/multiline presentation case. The Node lifecycle and native probe suites passed 24 checks.
- **Tab removal regression.** The focused Chromium selection passed 45 checks, including the active, settled and unknown confirmation cases. The delayed PTY open case failed at `tests/e2e/runner-tab-races.mjs:316` and reproduced on an isolated copy of the unmodified base revision. Both executions observed an empty close list where the fixture expected `pty-1`.
- Host evidence is in `temp/hub-tray/365/host/evidence-final-host.json` and `evidence-unavailable-tray.json`. The background probe recorded `temp/native-probe/6dd0b8be-ee2b-42d2-98a6-a33d9ce53b41/background-workspace/evidence.json`. The native window, authenticated Work and process exit observations came from the isolated Tauri probe. The unavailable-tray check used a fixture fault. A Win32 hide API failure was not independently induced on the final build.
- **Ordinary Windows build.** `build.cmd --build windows-tauri` exited 0 and verified the release EXE and NSIS installer with stable inputs. The Build System recorded result `556ebca4-e7d7-41cf-9ae6-1a283cebdd20`. An earlier packaging run rejected the result because its input fingerprint changed during edits.
- Checked the modified source EOLs and compared the retained Korean notification comments against the base bytes. The native Korean menu labels also matched on the Windows host.

## 5. User Verification Message
- Press X in the Windows Hub while a Runner is working. Select the Hub tray icon to resume the same session. Select Exit from the tray when you want to save the workspace and terminate the Hub and its owned Runner processes.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"365","task_workload_id":"cc8b4a1a412c462aa8b2c38e790b5220"}
<!-- TASK_END_RUNTIME_METADATA_END -->
