# Session Report

## 1. Task Info
- Task Number: 358
- Task Title: Verify Windows file drops with Hub visible at startup
- Task Title (KR): 시작 시 표시되는 Hub의 Windows 파일 드롭 검증
- Summary: Compare the hidden native probe with visible-at-creation startup and verify file ingestion through both attachment owners.
- Summary (KR): 숨김 상태로 시작하는 네이티브 프로브와 생성 시 표시되는 창을 비교하고 두 첨부 영역의 파일 수신을 검증한다.

## 2. Work Plan
- Reuse Task 6328 evidence and verify the production and probe startup settings and resolved Windows Wry receiver.
- Reuse the native probe and its process owner. Add an opt-in visibility setting only if needed, then verify the owned visible window before issuing a genuine drop through Computer Use.
- Use the first drop to determine whether to complete the three-drop sequence or isolate the failing receiver boundary. Record staging, inactive selections, reference registration and resource settlement independently.

## 3. Work Summary
- The production Tauri configuration leaves visibility, initial focus, focusability and file-drop handling at their enabled defaults. The original debug overlay starts hidden, unfocused and unfocusable. Its focus-required mode changes focusability and displays the main window after readiness.
- Added an explicit Windows `visibleAtCreation` option to the existing debug probe. It keeps initial focus off and checks the same visible PID and HWND at startup and before input. The change in `src-tauri/src/lib.rs` is limited to the debug WebDriver guard. The production configuration, production startup path, Hub ingestion and Runner drag implementation retain their existing behavior.
- Updated the existing [native automation specification](../docs/implementation_specs/native_automation.md) and [probe guide](../tools/native-probe/README.md). The existing implementation-specification index route still applies. Checked the AgentRunnerHub project policy index. Its Runner request and information retrieval policy did not apply to this harness change.
- Task 6328's hidden-start probe reached the intended WebView child, queried `CF_HDROP`, and returned effect 0 without retrieving the file or emitting a Tauri event. Its independent OLE receiver and Runner cross-window input had passed and were reused as evidence.
- The visible-start comparison delivered across the same Windows receiver path. Startup visibility is the distinguishing condition supported by the comparison. The earlier runs did not observe the exact failed or missed registration, so the underlying Wry/WebView2 mechanism remains unverified. The comparison established no receiver defect on the tested visible path.

## 4. Validation Evidence
- The staged lock resolved Tauri 2.12.2, tauri-runtime-wry 2.12.5, Wry 0.57.4 and Tao 0.37.3. Wry's Windows controller enumerates WebView2 descendants and attempts to register OLE targets during WebView setup. Its `DragEnter` tries `CF_HDROP` retrieval before emitting enter. The locked frontend and native probe builds, ordinary Rust library check, and five focused lifecycle and environment tests passed.
- The isolated Hub started visible as PID 27404, HWND 30289636. Its PID and HWND matched immediately before input. Foreground sampling recorded no Hub activation through teardown. The configured Runner authenticated, Single Entry was active for the first drop, and the destination was non-composer content. Screen point (935, 316) mapped to Hub physical client (600, 225) and CSS (480, 180).
- Each delivered file produced native OLE target feedback, two successful `CF_HDROP` retrievals and `DRAGDROP_S_DROP` with Copy. The WebView listener independently observed enter, over and exactly one drop per file. Each drop event carried the original absolute path and physical position (600, 225).
- Single Entry staged `EntryFirst358.png` once. Runner then staged `RunnerPurple358.png` once while Single Entry retained its original candidate and thumbnail. Single Entry staged `EntrySecond358.png` once while Runner retained its candidate and thumbnail. Each delivered file rendered a visible 32 by 32 thumbnail. The final inventory held two Single Entry attachments and one Runner attachment.
- An intervening Runner-directed gesture hit a shared-pointer mismatch. The source recorded OLE cancellation while still over the source, and Hub recorded no new event or candidate. After fresh source acquisition, a different PNG supplied the successful Runner drop.
- Zero `references.register` requests were observed through the final staging snapshot. Submission and authenticated attachment preflight were outside the exercised sequence.
- Runner confirmed native input cleanup, presentation cleanup, desktop lease return and worker exit under native owner `85291802c7c0436db1099345aa84bbe4`. Hub and the task-owned source exited normally. The WebDriver listener closed and the isolated probe staging and profile were removed.
- Retained observations are in `temp/native-probe/5bcb577b-adec-4405-a859-f2d479c72ce9/native-file-drop-358/evidence.json` and `temp/ole-358/source.log`.

## 5. User Verification Message
- Windows file-drop acceptance passed on the visible-at-creation Hub. Both attachment owners preserved original paths and thumbnails, staged exactly one candidate per delivered file and retained populated inactive selections. Reference registration during authenticated submission remains unverified.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"358","task_workload_id":"d5c0f275e841400b8b11f40734d625a3"}
<!-- TASK_END_RUNTIME_METADATA_END -->
