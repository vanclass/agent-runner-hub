# Session Report

## 1. Task Info
- Task Number: 557
- Task Title: Test Runner drag-source retention on macOS
- Task Title (KR): macOS Runner 드래그 소스 유지 검증
- Summary: Compare a source-lifetime candidate against report 555 and integrate the shared lifecycle and macOS Wry corrections after native acceptance.
- Summary (KR): 리포트 555를 기준으로 소스 수명 변경안을 비교하고 네이티브 검증을 통과하면 공용 수명 주기와 macOS Wry 수정을 통합한다.

## 2. Work Plan
- Reuse report 555 as the Runner baseline and retain the prior Single Entry and native file-drop evidence.
- Stage only the draggable lifetime change in the existing Runner-only macOS experiment. Record source state, the native release boundary, and trusted hover, drop, and editing events.
- Run the experiment against the published candidate when available. Gate production integration and affected platform builds on native Runner acceptance. Record Escape, external preview, and Finder separately.

## 3. Work Summary
- Traced the Runner selection adapter to the shared `bindLogTextDrag` handler. Its successful `dragstart` calls `reset()` after setting the copy payload and preview. That call removes the temporary `draggable` attribute from `.xterm-screen` while WKWebView is starting the drag.
- Staged the candidate only in the existing Runner-only experiment's Vite build. For xterm, it retires the pending press listeners at `dragstart` and retains the source until `dragend` or handler teardown. The ordinary DOM-selection path in the experiment still uses the existing reset.
- Added native release and trusted renderer timing to the retained trace. The probe now checks for held composer hover, drop and dragend at release, and temporary source cleanup alongside exact insertion, source selection, and Undo/Redo. It retains the previous gesture, geometry, and staged file-only Wry patch.
- Updated the existing `docs/implementation_specs/native_automation.md` specification to describe the experiment's comparison and evidence boundary. The AgentRunnerHub project policy index had no applicable leaf.

## 4. Validation Evidence
- [Report 555](report_555.md#4-validation-evidence) supplies the control. The trusted drag started with `RunnerDrag` as `text/plain`, then ended at the first movement point with `dropEffect: none`. No trusted composer hover or drop was observed, and source selection was preserved. This establishes the failure boundary while leaving both premature source retirement and incomplete native delivery possible.
- On Windows, the locked dependency install, TypeScript/Vite candidate build, JavaScript syntax checks, and scoped diff check passed. Vite logged that it applied the candidate to `logTextDrag.ts`. Focused synthetic checks exercised the actual baseline and transformed handler for modified presses, ordinary click, blur, invalid dragstart, copy payload, temporary source retention and cleanup, teardown, and the shared Hub Log DOM selection path. These checks establish the handler's state changes. Native WKWebView behavior remains unverified.
- Native candidate acceptance is blocked at source availability. GitHub Actions listed the existing probe on `07468ff552da07239d9145d6077bb5f33884a6d7`. The reported `main` ref pointed to `7893e6c10b1eb65b9157ed278c285ea11c918e30`, and `scm/557` was absent from the remote. The opt-in job checks out a published ref. The next native result must come from `hub.yml` with `macos_drag_probe=true` on the Runner-published candidate. No dispatch of the older source was needed.
- The record of posted movement and release can show an incomplete fixture path. A complete posted path alone does not establish AppKit delivery. Trusted composer hover before release, a trusted drop with exact insertion, the original selection, and Undo/Redo are still required to attribute the original failure and accept the candidate.
- Production lifecycle and Wry integration remain conditional on that acceptance. Post-integration Windows x64, Apple Silicon, and Intel macOS platform builds are pending. The isolated Wry correction and upstream licensing procedure were preserved.
- Reused [report 553](report_553.md#4-validation-evidence) for Single Entry editing and [report 549](report_549.md#4-validation-evidence) for native mixed file delivery and attachment ownership.
- **Escape while held** remains unverified and is outside the Runner-only gesture. **External preview** remains unverified outside the owned Hub capture. **Finder ingress** remains unverified because the reused file evidence came from an AppKit fixture.
- The command tool blocked recursive cleanup of the ignored `temp/task-557-runner-drag` frontend output before execution. The output is separate from the candidate source.

## 5. User Verification Message
- The Runner-only experiment is ready for its first native comparison after Runner publishes the candidate. The local checks establish the intended source lifetime. Native drag delivery, insertion, production integration, and subsequent platform builds are still pending.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"557","task_workload_id":"b15071d79d7c426bba9bb3a2f29ddb2a"}
<!-- TASK_END_RUNTIME_METADATA_END -->
