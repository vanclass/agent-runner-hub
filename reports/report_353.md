# Session Report

## 1. Task Info
- Task Number: 353
- Task Title: Diagnose and verify native Windows file drops in Hub
- Task Title (KR): Hub의 Windows 파일 드롭 진단 및 검증
- Summary: Trace the missing Task 344 attachment and verify genuine file ingestion for Runner and Single Entry.
- Summary (KR): 작업 344에서 첨부 파일이 누락된 원인을 추적하고 Runner와 Single Entry의 실제 파일 드롭을 검증한다.

## 2. Work Plan
- Trace listener readiness, Tauri event delivery, coordinate conversion, active destination selection, staging, and rendering from the retained Task 344 result.
- Use the task-owned Windows source to observe separate drops on non-composer content with Runner and Single Entry active. Repair the confirmed failure boundary and run focused checks.
- Record original paths, staged copies, inactive-owner state, authenticated preflight evidence, and desktop settlement independently.

## 3. Work Summary
- Reproduced the missing attachment from Task 344 with a fresh Windows Tauri/WebView2 Hub and the configured Runner. Used the retained task-owned WinForms source recipe with separate source and Tauri event observations.
- Traced the existing path through `composerFileDrop.ts`, `hubFileDrop.ts`, `Hub.tsx`, `referenceSelection.ts`, and `ComposerAttachments.tsx`. The window listener forwards native physical coordinates. The Hub converts them to CSS pixels and selects the eligible owner. Selection stages the original path and loads its local preview. The composer renders the staged candidate and its thumbnail. Registration belongs to submission preflight.
- The supported native drag path failed before Hub ingestion. A separate Windows receiver using the same source and native input path also received no OLE enter or drop. The exact reason the controlled OLE transfer did not reach its recipient remains unverified. The investigation established no corresponding production defect, so no product source change was made.

## 4. Validation Evidence
- Runner destination. An authenticated Runner was active, attachment selection was available, and no dialog or application menu blocked the drop. The intended endpoint was the terminal at CSS (480, 180), equivalent to client physical (600, 225) at scale 1.25. Computer Use issued the drag of `Hub353-Runner.png`. The source began OLE and returned `None`. The registered WebView2 observer recorded no Tauri enter, over, or drop, so there was no event path or event position to compare. Runner staged zero candidates and rendered zero attachments. Single Entry was empty before and after.
- Single Entry destination. Single Entry was active, attachment selection was available, and no blocking surface was present. The same endpoint was inside the Hub log. Computer Use issued the drag of `Hub353-Entry.png`. The source began OLE and returned `None`. The same WebView2 observer recorded no Tauri drag events. Single Entry staged zero candidates and rendered zero attachments. Returning to Runner confirmed its empty selection stayed unchanged. Preservation of a populated inactive selection during a successful native drop remains unverified.
- Native diagnostics. Windows COM decoded exactly one original path from each source payload using `CF_HDROP`. The isolated WinForms receiver registered for native file drops but observed neither enter nor drop during a separately authorized control drag. The source returned `None` there as well. Before Hub readiness, the visible source logged a Copy under input outside the controlled trial. Its recipient is unknown. The source was then armed only for each controlled drag.
- Focused checks. The frontend build, ordinary Rust library check, and three scripted Chromium routing and deduplication tests passed. The scripted checks exercised delivery to the application handler. The native probe's clean end confirms the observation and teardown sequence, while its recorded attachment results fail native acceptance.
- Authenticated preflight. Runner authenticated and the observed reference result lists stayed empty. Neither native drop produced a registration result. Submission and authenticated attachment preflight were not exercised.
- Settlement. Both Computer Use scopes confirmed native input cleanup, presentation cleanup, desktop lease return, and worker exit. The Hub, source, and control receiver exited normally. Hub WebDriver released its loopback listener and the probe removed the owned profile.
- Retained evidence includes the source OLE log and native observation record under task-local scratch. Shell execution policy rejected recursive removal of the task-local Cargo cache, which was retained.

## 5. User Verification Message
- Native acceptance remains open for both destinations. A passing observation requires the original path and position in a genuine Tauri drop event, exactly one staged and visible attachment with its original-path thumbnail, and unchanged inactive ownership.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"353","task_workload_id":"a6116b19153049f2bb928e1fe6af592c"}
<!-- TASK_END_RUNTIME_METADATA_END -->
