# Session Report

## 1. Task Info
- Task Number: 544
- Task Title: Restore readiness in the actual Hub macOS drag experiment
- Task Title (KR): 실제 Hub macOS 드래그 실험의 준비 과정 수정
- Summary: Fix the opt-in Hub startup and evaluate native text insertion and file attachment routing before integrating the macOS Wry correction.
- Summary (KR): 선택 실행 Hub의 시작 과정을 수정하고 macOS Wry 수정을 통합하기 전에 네이티브 텍스트 삽입과 파일 첨부 경로를 검증한다.

## 2. Work Plan
- Reuse the candidate build and drag evidence in reports 543, 540, 538, and 534. Trace the owned window, live renderer, and fixture transport to identify the earliest unmet prerequisite.
- Present the staged Hub before waiting for visible renderer geometry. Keep only the prerequisites needed for the native interaction and report which prerequisite remains unmet on timeout.
- Validate the corrected experiment through the published opt-in CI workflow. Evaluate text placement, selection, Undo/Redo, and mixed-path attachment ownership on both surfaces. Assess Escape and external preview independently.
- Integrate the macOS Wry correction only after actual Hub evidence establishes core coexistence. Preserve Windows behavior and the shared attachment contract.

## 3. Work Summary
- Moved display of the owned Hub window ahead of the renderer readiness poll. The driver still acquires focus for the native interaction after the startup prerequisites resolve.
- The startup poll now reports observer loading, Tauri drop listener registration, blocking dialogs, Runner Add availability, or mounted PTY identity. The driver seeds the fixture PTY when it has an owner. Each surface checks its own editable composer and selection geometry. This removes the startup dependency on painted xterm rows and keeps the existing timeout.
- Traced the staged transport through Runner location read and resolve, PTY open, and Channel output. The fixture already owns those calls. Drop listener registration still uses the real Tauri bridge. Source inspection and the local checks established no mismatch requiring a transport edit.
- Updated the existing [native automation specification](../docs/implementation_specs/native_automation.md#platform-and-follow-up-boundaries) through the implementation specification index to describe the opt-in experiment's startup order and evidence boundary. Checked the AgentRunnerHub project policy index. Its information-retrieval route did not apply. Production dependency and attachment sources received no edits.

## 4. Validation Evidence
- Reused the Apple Silicon staged build and startup log from [report 543](report_543.md#4-validation-evidence), the actual-Hub staging from [report 540](report_540.md), and the earlier candidate evidence in [report 538](report_538.md) and [report 534](report_534.md). Run 47779330129 stopped at the combined `ready()` poll before the target was shown or native input was posted. Its artifact cannot distinguish which predicate was first unmet. Source inspection found that the poll required painted data from the hidden window and that the driver showed the window only after the poll returned.
- The staged frontend type-check and Vite build passed on Windows. A focused Node check exercised the actual observation module with an isolated Tauri listener and mounted-session fixture. It distinguished blocked listener, Add, dialog, and PTY states, clicked Add once, and seeded the PTY with no composer or painted rows. JavaScript syntax and Git whitespace checks passed.
- Six focused headless Chromium cases passed on Windows for the Hub log and Runner selection drags, attachment ownership across tab navigation, per-surface deduplication, and Video Editor priority. These checks use fixture ingress. The prior ordinary Windows native job and dependency graph remain applicable to the unchanged production wiring.
- GitHub reported `main` at `1fdfd1bbf7bbc9dca11c86326ee780ca34154eb1` and returned HTTP 404 for `scm/544`. The active opt-in workflow is `hub.yml` (414975472). The corrected source is awaiting Runner-owned publication. No dispatch was issued against the older revision.
- The corrected Swift driver has no macOS execution evidence yet. Actual Hub startup and native input, intended-position insertion on both surfaces, source selection preservation, Undo/Redo, and exact mixed-path attachment ownership remain unverified. Escape while held and external-app preview each remain independently unverified. Production Wry integration remains gated on core coexistence.

## 5. User Verification Message
- Once Runner publishes the corrected revision, match the opt-in `hub.yml` dispatch to that exact SHA. Inspect the reported pending stage if startup stops, or match the retained gesture log and `core-result.json` to both log surfaces if it reaches native input. Evaluate Escape and external preview separately from core coexistence.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"544","task_workload_id":"f3533d99b8af41e1a2bd60c0a6d3c99e"}
<!-- TASK_END_RUNTIME_METADATA_END -->
