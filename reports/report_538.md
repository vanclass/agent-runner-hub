# Session Report

## 1. Task Info
- Task Number: 538
- Task Title: Verify macOS Hub drag acceptance before integration
- Task Title (KR): macOS Hub 드래그 수용 검증과 조건부 통합
- Summary: Reuse the native drag evidence and establish intended-position text insertion and original-path delivery in an isolated Hub before integrating the file-only Wry change.
- Summary (KR): 기존 네이티브 드래그 증거를 재사용하고 실제 Hub에서 텍스트 삽입 위치와 파일 경로 전달이 확인되면 파일 전용 Wry 변경을 통합한다.

## 2. Work Plan
- Review report 534 and compare the fixture coordinates with the textarea geometry and captured insertion indicator. Trace both log sources, the shared drop route, and the existing macOS CI probe.
- Exercise the demonstrated patch in an isolated Hub build through the native input path and record actual insertion, file delivery, attachment ownership, and Undo/Redo. Evaluate Escape independently and retain the limits of the available host observations.
- Integrate after the isolated Hub establishes text and file coexistence. Preserve platform ownership and licensing, verify the supported architectures and Windows isolation, and update the affected specifications from the observed result.

## 3. Work Summary
- Recovered report 534's retained comparison log and hover captures without rerunning the baseline or candidate. Compared the fixture's native point calculation, textarea styling, visible pointer and insertion indicator. The evidence points to a targeting or coordinate-mapping problem in that attempt and leaves actual Hub placement unresolved.
- Applied the existing four-callback patch to a disposable copy of Wry 0.57.4 and resolved the actual staged Hub's Cargo graph with the macOS-only candidate override. Only `src/wkwebview/drag_drop.rs` differed from the cached crate. `LICENSE-APACHE`, `LICENSE-MIT`, and `LICENSE.spdx` were byte-identical to upstream.
- Kept the production dependency gate closed because the patched Hub could not be run through native drag acceptance. Updated `docs/implementation_specs/native_automation.md` and `docs/implementation_specs/runner_terminals.md` with the build and observation boundary. The existing shared drag, Windows bridge, and Video Editor code remain in use.

## 4. Validation Evidence
- [Native fixture artifact 16039065825](https://github.com/vanclass/agent-runner-hub/actions/runs/47771101638/artifacts/16039065825) retained the log with SHA-256 `8f8462a9fce7e6c2646523be006cb817cb8d1226032f5cbc0ea875c8dd1325f2`. The fixture aimed at the webview midpoint and a fixed 50-point vertical offset. In the candidate image, the dark pointer tip begins around capture pixel `(180, 51)`, the `L` glyph spans y=69–87, and the blue indicator is around x=153–154, before `L`. Release yielded `drag caféLR`. The visible indicator agrees with the inserted value. The original trace lacks trusted client coordinates and textarea line geometry, so the image cannot settle the native-to-client mapping or establish a WKWebView caret defect.
- Reused the same run's exact ordered mixed file/folder/Unicode paths, trusted text insertion, and green copy cursor as native fixture evidence. The final Escape result was recorded after the fixture could move away and release, so cancellation while held remains unverified. Full drag-preview readability, transfer from the Hub to an external app, and real Finder-to-Hub delivery remain unverified.
- Cargo resolved patched Wry 0.57.4 for Apple Silicon and Intel in the staged Hub and registry Wry 0.57.4 for the ordinary Windows graph. This established dependency selection. Candidate Hub compilation and interaction on both architectures remain unverified. The previous [ordinary Hub CI matrix](https://github.com/vanclass/agent-runner-hub/actions/runs/47772076871) passed arm64, Intel macOS and Windows x64 native checks on revision `22c5b45`. The current base has the same affected native source and build inputs.
- The frontend build and nine focused Chromium cases passed, covering both log sources and composers, intended-position insertion with Undo/Redo, source selection, shared file routing, attachment ownership, registration payloads and Video Editor priority. File ingress in those tests uses fixture events.

## 5. User Verification Message
- The actual Hub gate remains open. The published `macos_drag_probe` workflow runs a standalone WKWebView fixture, the ordinary macOS CI job checks and tests the Hub without a native gesture, and the active host is Windows. Resume on a macOS execution that can build the isolated candidate and drive the actual Hub window. First record the composer rectangle, trusted pointer coordinates and insertion indicator before release, then verify the inserted text and the original mixed paths through the correct attachment owner. Keep Escape and actual Finder observations independent.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"538","task_workload_id":"cef282ac0e3a454e941ac57786361e65"}
<!-- TASK_END_RUNTIME_METADATA_END -->
