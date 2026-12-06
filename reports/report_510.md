# Session Report

## 1. Task Info
- Task Number: 510
- Task Title: Windows Hub log-text drop and drag acceptance
- Task Title (KR): Windows 허브 로그 텍스트 드롭과 드래그 검증
- Summary: Determine whether the Windows native drop target can accept Hub log text in both composers while preserving file and shell-item ingress, and verify live preview and cancellation.
- Summary (KR): 기존 파일 및 셸 항목 드롭을 보존하면서 두 입력란의 로그 텍스트 드롭, 미리보기 및 취소를 검증한다.

## 2. Work Plan
- Reuse reports 505 and 507 and inspect the resolved native extension points. Confirm a minimal text and file routing experiment before any composer integration. Use the existing native probe and configured Runner for remaining drag observations, then update affected specifications and record each acceptance result.

## 3. Work Summary
- Updated the drag-copy section of `docs/implementation_specs/runner_terminals.md` to describe the actual Windows file and shell-item routing boundary and distinguish the browser-supplied bitmap from native display. The AgentRunnerHub project policy index had no matching leaf for this drag work.
- Traced Tauri 2.12.2, tauri-runtime-wry 2.12.5, Wry 0.57.4 and webview2-com 0.39.1. Wry registers the replacement OLE target and classifies CF_HDROP and shell item paths before dispatch. The path-only callback has no Windows forwarding result. The controller switch is all-or-nothing. The checked Wry 0.58.2 upgrade retains this design. The composition drop APIs require a different host.
- A narrowly patched Wry target could keep the file branches first and add a tagged-text dispatch from the actual OLE Drop. That candidate still needs a proven Hub-origin marker, synchronous copy eligibility that agrees with current renderer hit testing, and an accepted-drop handoff. A separate owned HWND would add another input target and require its own layout and lifetime coordination before shell ingress could be guaranteed. No end-to-end native routing experiment established both composer text acceptance and shell ingress. Production integration remains blocked at that boundary.

## 4. Validation Evidence
- The staged frontend build, native build and ordinary Rust library check passed. The initial native fixture used a Korean string in an ASCII-only log field and was rejected during readiness. The corrected probe used allowed fixture text with the configured Runner. Both invocations exited cleanly.
- Two actual Single Entry drags reached trusted dragstart and dragend with the expected text and final effect none. Draft `LEFT|RIGHT` and the selected log text were unchanged. No drop, submission or residual draggable attribute was observed. The capture trace correlated the live OLE loop with the system forbidden cursor. See `temp/native-probe/31c762ff-1fdf-4bf2-b0b2-037cf3a70d43/wg5-live-drag/evidence.json` and `temp/510/reject-live/capture.csv`.
- The cursor-disabled BitBlt CAPTUREBLT samples from the owned window contained no readable drag text. See `temp/510/reject-live/frame-040.png` and `temp/510/reject-live/frame-064.png`. Wry supplies no IDropTargetHelper calls. No cooperating-target positive control was observed, so the result does not distinguish missing native presentation from capture exclusion. Preview generation was left as implemented in report 507.
- A cancellation request was issued during the second drag call. The provider completed the mouse-up at the intended destination before processing the request, then reported settled input and desktop ownership. The live trace and trusted dragend therefore establish another rejection. Native Escape during a held drag remains unverified. The isolated Hub exited with code 0, the listener retired and its profile was removed.
- A separate nonactivating WebView2 probe mapped CSS points to offsets in each actual textarea, including multiline Korean and a surrogate pair. Both controls returned the expected second-line start at UTF-16 offset 10 and skipped the surrogate interior. This establishes the renderer mapping for the sampled points. It establishes no OLE handoff or editing transaction. See `temp/native-probe/4faea08a-22bf-4335-8ca6-82c0e034030a/wg5-textarea-point/evidence.json`.
- Retained report 507's exact outbound Unicode transfer, copy cursor, and real CF_HDROP file/directory and shell-item-only directory evidence for the stock routing. The outbound and native file handlers had no implementation changes. Windows accepted composer insertion, Undo/Redo, and no submission after acceptance remain unverified because neither composer has an accepted native text path.

## 5. User Verification Message
- Windows internal log-text drops remain blocked in both composers at Wry's native routing boundary. Stock file, directory, shell-item, and outbound text transfer are covered by the retained native evidence. The new probe verified forbidden feedback and selection and draft preservation on rejection. Readable native preview and Escape during a held drag remain unverified. Preview resolution requires a cooperating OLE target and a calibrated live capture. Escape verification requires input authority capable of reaching the active OLE drag before mouse-up.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"510","task_workload_id":"01ee8b27eb294f0ea620e1bd135b5a42"}
<!-- TASK_END_RUNTIME_METADATA_END -->
