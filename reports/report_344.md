# Session Report

## 1. Task Info
- Task Number: 344
- Task Title: Validate Runner tab dragging on Windows
- Task Title (KR): Windows Runner 탭 드래그 검증
- Summary: Complete the outstanding native Hub checks from TaskRun 330 using the configured Runner and determine the retained Task resume outcome.
- Summary (KR): 구성된 Runner로 TaskRun 330에 남은 Hub 네이티브 검증을 수행하고 기존 작업의 재개 결과를 확인한다.

## 2. Work Plan
- Review the retained TaskRun 330 results and check whether the existing Runner can safely resume that Task.
- Use the ordinary Windows Hub and configured Runner with task-owned resources. Observe native mouse dragging, same-mode ordering, idle and working Runner eligibility, and an external file drop.
- Verify desktop ownership return and record each native result independently of the historical resume outcome.

## 3. Work Summary
- Reused TaskRun 330's 31 passing Chromium cases and its scripted Windows Tauri observations for the behavior they exercised. The remaining acceptance boundary is trusted Windows input, an external OS file drop, and desktop resource settlement.
- Verified that the existing Runner source includes both corrections, Computer Use revision `67c7b1253` and MAIN_EXEC revision `3c842dfd7`. Used the configured installation at `D:/Codex/agent-workspace`.
- Verified all four native sidebar interactions and desktop ownership return. The external file drag was issued and settled but produced no attachment. This validation was performed with task-owned test resources and made no product source changes.

## 4. Validation Evidence
- Historical resume. TaskRun 330's retained workload `43c2eb3f70454fa3b0ac988094e2ad17` has a `MAIN_EXEC` suspension in `contained` state and lifecycle `TERMINAL_FAILURE`. Its recorded manual attempt ended with `OSError: [Errno 22] Invalid argument` in the old desktop transport and stopped the Runner. Runner Task 6320 traced the exception to closing the former provider's buffered stdin before new Task execution and found two retained ExecRuns with no successor Turn for that attempt.
- The recorded `scm/330` worktree is absent, including its active report path. The historical worker's exact settlement remains unverified. TaskRun 344 left the retained execution state intact and did not attempt another resume.
- Fresh Windows Hub. The existing focus-required native probe built the checked-out Hub and opened it at `http://tauri.localhost` in an isolated WebView2 profile. The configured Runner authenticated three distinct tab connections. Two preliminary attempts ended during fixture setup, first because an empty grouped sidebar had no Add control and then because the Direct mode directory form needed submission. Both windows exited normally before native input. The corrected setup opened PID 6572 / HWND 74515108 at 120 DPI.
- Idle same-mode reorder. A native left drag moved B344 before A344 in Pure Direct Run. WebView2 observed trusted mouse down, pointer capture, held move, up and capture loss. The insertion marker appeared with the move cursor, disappeared on release, and both sessions reported Pure Direct Run.
- Working same-mode reorder. A344 returned ahead of B344 while its Runner reported a live Direct execution and Hub showed it running. The insertion marker and move cursor appeared during the drag and cleared on release.
- Working cross-mode rejection. A344 was dragged onto the Task Run list. The prohibited cursor appeared and the insertion marker cleared. The original order and actual Pure Direct Run mode remained in place in the post-drop observation, with A344's execution still live.
- Idle cross-mode change. B344 moved from Pure Direct Run to the Task Run list ahead of C344. The same B344 connection changed its reported Run Mode to `task-run` and remained idle.
- Sidebar desktop settlement. All four native actions reported issued input. Normal Computer Use release and subsequent status confirmed native input cleanup, presentation cleanup, desktop lease return and worker exit. The fresh TaskRun 344 desktop continuation delivered successfully. This was a new execution separate from the historical manual resume.
- External drop preparation. The first source launched nonactivating. Windows refused foreground three times and Runner reported `FOREGROUND_RECOVERY_EXHAUSTED` with input `not_issued` and complete preparation cleanup. During the delayed continuation, the original Hub fixture timed out before it received its settlement signal. Its Hub process and loopback listener subsequently exited. A fresh Hub opened with an idle Runner and empty attachment inventory. An initial replacement source inherited a hidden startup flag and was closed before input. Runner rediscovered the next WinForms source using its captured process identity.
- External drop result. Runner first reported `SESSION_LOCKED` during a desktop handoff. When the desktop became available, the exact source PID 18788 / HWND 17377856 and destination Hub PID 23700 / HWND 9119910 were verified again. A fresh Computer Use scope issued one Windows OLE cross-window left drag of `Hub344-native-drop.txt` onto the Runner composer. The independent WebView2 attachment inventory was empty before and after the drag, with no alert. The composer remained enabled. Native dispatch was confirmed and Hub receipt and attachment staging remain unverified. The evidence does not isolate whether the drag payload, native event delivery, or Hub handling prevented staging.
- External-drop settlement. Normal Computer Use release and status confirmed return of native input, presentation, desktop lease and worker resources. The file-source and replacement Hub exited with code 0 and the owned Hub listener closed. The fixture observer had timed out during the desktop handoffs, so its staging and profile cleanup stayed unconfirmed. A shell execution policy rejected the combined task scratch and Cargo cache cleanup command, and those files were retained.

## 5. User Verification Message
- Native sidebar acceptance and desktop ownership return are verified. External file ingestion remains open because the issued native drag produced no attachment. Closure requires observing a real Windows file drop stage the file in the Hub and confirming normal desktop release.
- TaskRun 330 stayed in terminal containment with its original worktree absent. No new historical continuation was attempted or observed.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"344","task_workload_id":"acf3cf2c78324b66891043df16c69484"}
<!-- TASK_END_RUNTIME_METADATA_END -->
