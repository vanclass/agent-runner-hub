# Session Report

## 1. Task Info
- Task Number: 438
- Task Title: Correct Runner close risk and clarify terminal messages
- Task Title (KR): Runner 탭 닫기 위험 평가 및 터미널 메시지 개선
- Summary: Base close warnings on current work evidence and make terminal header messages concise and individually dismissible.
- Summary (KR): 현재 작업 근거에 따라 닫기 경고를 표시하고 터미널 상단 메시지를 간결하게 다듬어 개별적으로 닫을 수 있게 합니다.

## 2. Work Plan
- Trace failed recovery, authenticated activity, and the close and exit consumers. Capture the incorrect warning in the supported renderer fixture.
- Separate removal risk from recovery history while preserving recovery, cleanup, and reuse admission.
- Inventory the terminal header, consolidate rendering and dismissal, and revise both language catalogs. Exercise representative incidents and update the corresponding specifications.

## 3. Work Summary
- The reported warning originated in `RunnerSession.removalRisk`. After failed recovery, `RunnerRecovery` preserved the reference for future reconciliation. The removal assessment treated a saved reference or manual recovery marker as active work even when adoption had ended. Both the sidebar close dialog and Hub exit consumed that assessment.
- Removal risk now uses authenticated Control and Work evidence. A verified connected unfinished workload can establish active risk. Recovery in progress or an unresolved adoption can leave risk unknown. A historical reference or manual marker alone does not override verified idle evidence. The existing native cleanup and reuse admission remain separate.
- Reviewed startup, terminal initialization and connection, recovery progress and outcomes, history restoration, rejected and unconfirmed instruction delivery, mode assignment, geometry suspension, normal and abnormal exit, termination, retained crash and replacement diagnostics, and the retained-output truncation notice. Log search and copy feedback are viewport overlays. The setup dialog and non-connection footer feedback retain their own presentation.
- Consolidated header messages with individual dismissal, stable incident identity, automatic progress and warning retirement, and shared presentation for live and retained views of the same incident. The logical tab carries dismissals in memory across selection and replacement. Existing capture, Hub Log, saved recovery, retry, and retained-output actions keep their own lifetimes. Both catalogs put the result first, separate diagnostic details, and omit unconditional recovery retry guidance.
- Updated the existing Runner terminal specification and its index route. The AgentRunnerHub project index was checked. Its retrieval-specific policy did not apply because existing requests and transport boundaries were preserved.

## 4. Validation Evidence
- Reproduced the reported false warning before the source change. The authenticated fixture did not adopt the saved workload, yet middle-click opened the active-work confirmation. The same unresolved-adoption case now shows unknown work in both tab close and Hub exit. A separate failed-recovery case with verified idle work shows only the settled tab-close consequence and confirms native cleanup routing in the fixture while retaining the historical reference and manual marker before removal.
- The focused Chromium run passed 39 cases. Coverage included running, suspended, attention, settled and unknown removal or exit states, progress retirement, subsequent-work warning retirement, console geometry, submission, and native cleanup receipts simulated by the existing renderer fixture. The tray fixture was updated to acknowledge the existing workload-management settlement call. Startup and replay assertions were aligned with the existing queued composer and preserved terminal history.
- Dismissal remained effective across tab changes, a fresh observation, a language change, and the retained view in a replacement process. An identical later crash was visible. The affected tests checked single presentation of the crash, preserved Hub Log and saved failure evidence, and continued access to Recover and crash output. Reviewed the English crash and Korean recovery screenshots for code separation, spacing and upper-right controls. The renderer reports are under `test-results/web-app/181b80ad-89e7-4b03-b5d9-d0f731a3d70a/report` and `test-results/web-app/1ba0a855-4843-417c-ac3e-dc7c3cbe4b67/report`.
- The final focused rerun passed all six cases, including application-lifetime crash retention, close with confirmation disabled, and the existing Auto Resume menu contract. TypeScript, both catalogs and interpolation, the production frontend build, and UTF-8/LF and whitespace checks passed. Vite emitted a chunk-size warning.
- Source and catalog review covered the complete header inventory separately from representative renderer tests. The checks used simulated native IPC. They did not exercise a packaged WebView, an installed Runner, or every native and Provider failure variant.

## 5. User Verification Message
- Open a Runner tab whose saved workload could not be recovered. With verified idle work, the close dialog explains unsaved input loss. If prior adoption is still unresolved, the close and Hub-exit dialogs report unknown work. Dismiss a terminal header message and switch away and back. The notice stays hidden while its associated recovery actions and retained output remain available.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"438","task_workload_id":"d6479d8f95e648929d6281e3168b91f8"}
<!-- TASK_END_RUNTIME_METADATA_END -->
