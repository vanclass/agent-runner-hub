# Session Report

## 1. Task Info
- Task Number: 348
- Task Title: Verify wide live frame retirement in native Hub
- Task Title (KR): 네이티브 Hub에서 두 칸 문자가 포함된 임시 프레임 제거 검증
- Summary: Exercise a wide live frame at the right boundary through Runner's writer and the native Hub geometry handoff.
- Summary (KR): Runner 출력기와 Hub 네이티브 크기 전환을 통해 오른쪽 경계에 두 칸 문자가 있는 임시 프레임을 검증한다.

## 2. Work Plan
- Combine the live writer fixture from Workspace Task 6318 with the native Hub resize trace from Task 342. Use Task 345 to exclude the Pure Direct cases already observed.
- Exercise the live wide frame through narrowing and widening in the same native session. Check the old-fit retirement, committed scrollback, native readback, xterm fit, finish receipt and subsequent footer.
- Correct a reproduced defect at its owner within the task boundary. Record any native observation the fixture cannot establish.

## 3. Work Summary
- Combined Workspace Task 6318's controlled live-frame and queued-output fixture with the native Hub probe and marker trace from Task 342. Task 345 established the Pure Direct exact-margin and committed wide-character cases, so this run exercised only the live wide frame.
- Built Hub revision `abc3dba01840` with the existing Windows WebDriver overlay. A disposable Runner installation exported from `da99d002009b` used a scripted entry point to provide the frame and output records. The retained writer, authenticated Local Control worker, Hub ConPTY provider, and xterm 6.0.0 performed the transition. The test observed their output and receipts without replacing them.
- Both directions passed without reproducing a production defect. This report is the sole repository change.

## 4. Validation Evidence
- **86×20 → 40×20.** The last of 27 committed history rows immediately preceded the live frame. With 85 ASCII cells before `界`, the glyph moved intact to column 0 on the next row and the cursor was at row 28, column 2. Xterm reported a width-2 cell followed by a width-0 continuation. The matching OSC 6973 batch completed at 86×20 with the two transient rows cleared and the cursor restored to row 27, column 0. All 27 committed rows survived in order exactly once.
- **40×20 → 86×20.** The first output pair preceded the second frame. Its single `界` occupied columns 38–39 after 38 ASCII cells, with `z` and the cursor on the next row. At the 40×20 marker callback the entire transient was gone, the cursor was at row 29, column 0, and the prior committed rows were intact. Coordinates are zero-based.
- **Ordered handoff.** Both marker batches completed before the prepare reply reached Hub. Each matching marker preceded one native resize submission. Native status readback showed the target dimensions while xterm still had the old fit. Xterm then emitted its target-size resize event and Hub received an accepted `finished` receipt. PTY 1, authenticated generation 2, and the xterm instance were the same across both transitions.
- **Queue and footer.** In each direction the fixture queued one record during prepare and one just before Runner accepted finish. Neither was present at the consumer-fit event. Runner released the hold on finish, and both rows reached xterm before Hub processed the independent finish reply. All four records appeared once, in FIFO order, after the unchanged history. The final footer began at row 31, column 0 and the cursor ended at column 21. No wide glyph remained in the settled buffer. Scrollback reached row 0 from base row 12.
- **Native result.** The focused `terminal-wide-live` probe passed. The ordinary Rust library check passed with WebDriver excluded from the ordinary dependency graph. The probe also observed the final footer in the nonactivating Windows window, exited normally, and released its loopback listener. Earlier attempts encountered probe setup and evidence-correlation errors, plus an assertion that assumed PTY bytes had to follow Hub's receipt of the control reply. The final probe measured the fit, Runner's hold release, and the reply separately.
- Parser snapshots, native receipts, and teardown are in `temp/native-probe/9cb9393e-cf5d-4b93-afc3-bd78ec59e2b4/terminal-wide-live/evidence.json`. The released Hub executable with an ordinary Runner work session remains unverified by this scripted case.
- The shell policy rejected recursive deletion of the task-local probe directory. The disposable source and helper files remain under `temp/wide-live-348/`.

## 5. User Verification Message
- Windows native testing verified wide-frame retirement on narrowing and widening. The same terminal preserved committed scrollback and placed the next footer immediately after the queued output. The native probe used a scripted Runner fixture to place the wide character at the wrap boundary.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"348","task_workload_id":"ddcaa38d6104433296475dbf553f30de"}
<!-- TASK_END_RUNTIME_METADATA_END -->
