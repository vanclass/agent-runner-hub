# Session Report

## 1. Task Info
- Task Number: 540
- Task Title: Exercise native drag in the actual Hub on macOS CI
- Task Title (KR): macOS CI에서 실제 Hub 드래그 검증
- Summary: Run the established Wry candidate in the actual Hub on opt-in macOS CI and gate production integration on observed text insertion and file delivery.
- Summary (KR): 기존 Wry 후보 패치를 격리된 Hub 빌드에 적용해 실제 입력 위치와 파일 첨부 경로를 검증한다.

## 2. Work Plan
- Reuse reports 534 and 538, the existing staged Hub build, and the AppKit input fixture. Observe both live log and composer surfaces, native edit history, and original mixed paths through the attachment router. Record Escape and preview separately, then run the exact published revision if Runner publication permits it.

## 3. Work Summary
- The opt-in `macos_drag_probe` job now builds and drives the actual Hub on Apple Silicon. It stages the existing Wry 0.57.4 patch in a disposable Cargo tree and uses the managed Hub build preparation. The native driver reuses the tagged AppKit input and only interacts with the launched Hub and its owned AppKit source window.
- The experiment uses the existing Runner fixture transport for log content and session state. It observes trusted text drops at both actual instruction textareas, source selection, Control+Z and Control+Y, and mixed file and folder delivery through real Tauri events and the Hub attachment router. Per-composer path sets are checked again after changing tabs. It records the textarea and pointer geometry, the core verdict, and available scoped hover captures.
- Reports [534](report_534.md) and [538](report_538.md) retain the standalone and dependency evidence. Production integration remains gated on the new native result. Updated [Native Tauri automation](../docs/implementation_specs/native_automation.md#platform-and-follow-up-boundaries) to describe the opt-in execution and its evidence scope.

## 4. Validation Evidence
- The staged Hub frontend build passed, and its output contained the native observation module. Four focused Chromium cases passed for the two log-to-composer drags, attachment ownership and registration through the fixture. JavaScript syntax checks, workflow dispatch routing, the Windows host rejection path, and Git whitespace checks passed.
- Cargo metadata resolved registry Wry 0.57.4 for ordinary Windows x64 and staged Wry 0.57.4 for both Darwin architectures. This confirms dependency selection. The candidate Hub and Swift driver still need Apple Silicon compilation and interaction in Actions. Intel candidate compilation remains unverified.
- GitHub's published `main` at `4072c2419a78fe38bec3da876ca27fde70c670b2` still invokes the standalone fixture. The task ref had no published matching branch when checked. No dispatch was issued.
- The native experiment uses an owned AppKit pasteboard source for the file transfer. Finder, an installed Runner, and the full compositor preview in an external app remain separate acceptance limits. The Escape result requires the AppKit source to end with operation zero while the mouse is still held and the Hub state to remain unchanged. It is reported independently of the core result.

## 5. User Verification Message
- After Runner publication, set `PUBLISHED_REF` to the published branch or tag containing this change and confirm that ref contains `tests/native/macos_drag_fixture/run-hub.mjs`. Dispatch once with `gh workflow run hub.yml --repo vanclass/agent-runner-hub --ref PUBLISHED_REF -f macos_drag_probe=true`.
- Match the run to the published SHA and inspect its `macos-drag-*` artifact. Before production integration, verify `core-result.json` and the log for exact intended text placement, source selection, Undo/Redo, and original mixed paths on the correct owners. Read the Escape and external-preview entries separately.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"540","task_workload_id":"aef765cc884e4cecb806ad11eed8d069"}
<!-- TASK_END_RUNTIME_METADATA_END -->
