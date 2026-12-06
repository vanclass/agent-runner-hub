# Session Report

## 1. Task Info
- Task Number: 519
- Task Title: Windows native Hub log-text drag and drop
- Task Title (KR): Windows 허브 로그 텍스트 네이티브 드래그 앤 드롭
- Summary: Test a narrow Wry extension for Hub log-text drops, native drag-image display and Escape cancellation while preserving file and shell-item ingress.
- Summary (KR): 기존 파일 및 셸 항목 드롭을 보존하면서 Wry의 좁은 변경으로 허브 로그 텍스트 드롭, 미리보기 표시 및 Escape 취소를 검증한다.

## 2. Work Plan
- Reuse reports 505, 507 and 510 for native routing, outbound transfer and textarea placement evidence.
- Build and exercise the candidate in an isolated Windows Hub with the configured Runner. Preserve file classification precedence and test the Hub marker, eligibility, actual OLE Drop and drag-image helper before integrating.
- If the experiment supports integration, verify exact edits and Undo/Redo in both composers, real file and shell-item ingress, copy and forbidden feedback, and Escape during an active drag. Update the affected specifications after successful integration. Record any unmet requirement and its limiting cause.

## 3. Work Summary
- Reused reports 505, 507 and 510 for stock native file routing, exact outbound Unicode transfer, and textarea point-to-offset mapping. The AgentRunnerHub policy index had no matching project leaf.
- Built a disposable Hub with a Wry 0.57.4 path override and the existing native probe. The candidate kept CF_HDROP and shell-item classification first. It added a drag-start composer rectangle, a Hub text marker, copy eligibility against client coordinates, and a renderer handoff from OLE Drop. A compiled Shell helper path used the receiving HWND and original data object.
- Neither registered Wry target recorded OLE entry for the traced same-Hub gesture. The hint arrived and the release point fell inside the supplied rectangle. The proposed callback extension consequently had no entry in which to inspect the marker, set copy feedback or start Shell bitmap presentation. The private Chromium custom-data envelope would also require version-sensitive maintenance if a supported route delivered it.
- Stopped at the experiment. Product source and specifications were left at their prior versions because integration was conditional on a viable native path.

## 4. Validation Evidence
- The first build caught a moved COM reference, which was corrected in the disposable fork. Both corrected variants passed frontend compilation, the native build and the ordinary Rust library check. The fixture ran against the configured Runner in an isolated profile.
- Both Computer Use drag actions dispatched. Each produced a trusted Single Entry dragstart with the exact text `Spare Runner ready` and both transfer types, then a trusted dragend with effect `none`. Draft `LEFT|RIGHT` and the selection were unchanged. The traced variant recorded two target registrations and renderer geometry `311,739,1214,832` for the release at client point `763,786`. It recorded no OLE DragEnter and delivered no renderer Drop handoff. See `temp/519/observation-1.json`, `temp/519/observation-2-1.json` and `temp/519/ole-trace.txt`.
- The documented IDropTargetHelper path compiled. The live gesture never reached the helper setup, and desktop sampling yielded no usable frames. The renderer's `none` effect is rejection evidence. Readable preview and live copy and forbidden cursor presentation remain unverified for the candidate. See [Microsoft IDropTargetHelper](https://learn.microsoft.com/en-us/windows/win32/api/shobjidl_core/nn-shobjidl_core-idroptargethelper).
- The Single Entry candidate reproduced the rejected edit. Runner accepted insertion and Windows Undo/Redo for either composer remain unverified. The experiment stopped at native routing before ingress comparison. Report 507 remains the acceptance evidence for stock Windows file, directory, shell-item and outbound text transfer. Its Chromium composer edit and Undo/Redo evidence remains scoped to Chromium.
- Escape during a held native drag remains unverified. The available input action holds and releases the pointer as one operation and provides no in-drag key action. Provider cleanup supplies no Escape evidence. Both desktop leases settled, both probes exited with code 0 and released their listeners, and their isolated profiles were removed.
- The settled reproduction overlay is in `temp/519/candidate-2.patch`. Command policy blocked recursive cleanup of the disposable Cargo target and npm dependencies, which remain under the ignored `temp/519` directory.

## 5. User Verification Message
- Windows internal log-text drop remains unresolved. The tested gestures reached the Single Entry composer with the expected payload at the renderer, but neither registered Wry target received OLE DragEnter. Closing the remaining requirements would require a supported way to deliver the internal gesture to the native target, plus an input path that can issue Escape while the drag is held.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"519","task_workload_id":"c6a935bfcd74473e9064f7523771425c"}
<!-- TASK_END_RUNTIME_METADATA_END -->
