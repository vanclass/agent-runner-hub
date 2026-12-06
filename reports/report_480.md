# Session Report

## 1. Task Info
- Task Number: 480
- Task Title: Consolidate Workload Management around inventory
- Task Title (KR): 인벤토리 중심 작업 관리 통합
- Summary: Combine Workload Management discovery and actions in one inventory surface and isolate diagnostic presentation by observation.
- Summary (KR): 작업 검색과 관리 기능을 하나의 인벤토리 화면에 통합하고 진단 표시를 조회 범위별로 분리합니다.

## 2. Work Plan
- Trace Runner discovery, operation receipts, and external destinations. Replace function tabs with scoped inventory filters and local search. Extract list, actions, cleanup, and diagnostics from the window, then verify renderer interactions and the supported native presentation path.

## 3. Work Summary
- Replaced the function tabs with kind-specific Discovery, local search, workload classification filtering, and explicit Refresh. All History uses the export inventory. Cleanup Targets and each candidate action retain their separate Runner discovery contracts. Cached exact matches supply titles and metadata while each candidate retains its own evidence and delivery.
- Extracted discovery controls, list presentation, selected actions and details, scoped cleanup, and diagnostic presentation. The window still connects them to the existing operation observer and decision dialogs. Legacy destinations resolve to the matching filter, with Export opening All History.
- Keyed diagnostic presentation by connection and observation scope. Expanded evidence scrolls inside its warning panel, and the workload list retains a minimum height. Workload classification, candidate eligibility, cleanup reservations, and operation results have separate indicators.
- Updated the existing Workload Management specification and its renderer and native probes. The AgentRunnerHub project policy index and Runner Information Retrieval policy informed cache reuse. Cached exact matches avoid extra requests or merges of Runner result contracts.

## 4. Validation Evidence
- The production frontend build and English/Korean catalog checks passed. The focused Workload Management renderer suite passed all 24 cases. Five affected cases also passed after moving the filter logic into the discovery component.
- Recovery warning carryover. The pre-fix warm-cache test reproduced Recover's expanded state carrying into Reissue. The old view had already replaced the recovery text with Reissue text. After the change, the same transition removes the recovery message and starts Reissue's warning collapsed.
- Clipped warning content. At 750 × 500 and 1060 × 700, the warning summary remained fully in view, and the last of 24 diagnostic entries could be scrolled fully into view in the expanded panel.
- List compression. The first workload row stayed fully in view alongside the warning at both sizes, with the warning collapsed and expanded.
- The renderer exercised all five workload kinds, Project and role switching, title and identity search, classification filtering, exact candidate delivery, cleanup-only inventory, unidentified candidate evidence, and cached navigation. Discovery ran on first use and on explicit Refresh. Consecutive deletions reached the Runner transport fixture, and exact receipts projected removal through cached views. The suite also exercised default bulk cleanup, extended cleanup confirmation, scoped and individual cancellation, ZIP export, folder errors, localized labels, and the management log.
- The Windows workload-management probe passed with the normally installed Runner and a disposable workload. It exercised both Workloads menu layouts, window reopen, tag persistence, exact candidate resolution, original and numbered ZIP exports, export cancellation, folder dispatch and errors, and confirmed cleanup. At 1060 × 700 in the black theme, the native list measured 308 px high with no horizontal overflow. The probe used a staged build of the consolidated window. The final renderer recheck covers the subsequent filter extraction, and the defect-specific warning observations above are from the renderer. Native evidence is in temp/native-probe/c3e3165b-69a2-4968-a8d2-977b3aff0483/workload-management/evidence.json.

## 5. User Verification Message
- Open Workloads and use Discovery to switch between All History and the applicable candidate or cleanup lists. Select a workload for its primary controls and Additional Actions. The toolbar contains scoped Cleanup and Open Export Folder. Refresh explicitly repeats the active discovery.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"480","task_workload_id":"83751e366f2f4277bc325bdd4c35d486"}
<!-- TASK_END_RUNTIME_METADATA_END -->
