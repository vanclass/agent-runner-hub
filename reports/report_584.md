# Session Report

## 1. Task Info
- Task Number: 584
- Task Title: Hub-wide External Work Manager and Workload Management migration
- Task Title (KR): Hub 공용 외부 작업 관리자 및 작업 이력 관리 이전
- Summary: Add one Hub-owned FIFO and a live-sized pool of installed Runner management processes. Move Workload Management and Runner-tab exports onto the unified protocol while retaining Runner authority for each effect.
- Summary (KR): Hub 공용 FIFO와 실행 중에 크기를 조정할 수 있는 Runner 관리 프로세스 풀을 추가한다. 작업 이력 관리와 Runner 탭 내보내기를 통합 프로토콜로 이전하고 각 작업에 대한 Runner의 권한을 유지한다.

## 2. Work Plan
- Reuse installed Runner verification and native pipe/process containment to start unified management Workers. Bind acquisition, assignment, resize, and retirement in one application-owned scheduler.
- Move workload discovery and mutations to typed requests on the shared pool. Keep accepted receipts, progress, interaction, and cancellation tied to the originating Worker. Retain the current Project Management consumer path for WG3.
- Persist the external Runner count in Hub preferences, wire live resizing and exit settlement, and preserve the in-memory inventory and existing presentation paths.
- Update the affected Hub specifications and focused consumers. Exercise scheduler races and failure cases and verify native Windows behavior with disposable workload fixtures.

## 3. Work Summary
- Added one application-owned External Work Manager in `src-tauri/src/external_work.rs`. Registration, FIFO acquisition, assignment, resize and retirement use one scheduling state. Native startup, request execution and observation run outside that state.
- Reused contained Windows processes and redirected pipes for `runner manage` and `runner.management.v1`. Workers retain the original receipt through settlement and route continuations over that connection. A later connection-local request can specify Worker affinity. Lost capability or transport leaves an unresolved accepted effect unknown.
- Migrated Workload Management discovery, catalogs, inventory, candidate resolution, tags, export and cleanup, plus Runner-tab export. The workload adapter cancels undispatched jobs and forwards admitted cancellation to the applicable Workers. It projects authoritative changes into cached inventories and retains the existing operation panel, logs and notifications. The Workload Management window owns presentation only.
- Added the persisted `externalRunnerCount` preference and the Settings control. Missing values default to two. The positive count fits the native one-byte range of 1 to 255. Startup follows verified installation selection and live resize preserves active assignments. Hub Exit settles the owned pool.
- Updated the implementation specifications for shared external execution, Workload Management and Hub preferences, and migrated the focused renderer and native test consumers. Checked the AgentRunnerHub project policy index and applied its Runner information retrieval policy.

## 4. Validation Evidence
- The Windows `external-work-pool` probe passed with the normally installed Runner. It observed two actual management children at startup, two active exports and a third waiting, retirement of the first completed process at count one, and dispatch on a new process after increasing to two while the original survivor remained active. Three exact ZIP receipts settled on distinct Workers. All management children closed at settlement and Hub exited normally. Evidence is in `temp/native-probe/6d6a203a-ff7c-4758-aa13-bc4df3ad5f84/external-work-pool/evidence.json`.
- The Windows `workload-management` probe passed with disposable workloads. It verified original and numbered ZIP publication, exact tag updates, progress and cancellation from the main Hub panel while the management window was hidden, individual cleanup, and owned shutdown. Evidence is in `temp/native-probe/b1cdc2c5-b319-4042-b1b4-c346d4eaaf3d/workload-management/evidence.json`. The pool probe's earlier failures came from its process-command selector and menu navigation. Both were repaired and the case passed on rerun.
- Six focused Rust scheduler tests passed for racing registration and acquisition, resize, simultaneous completion, cancellation and affinity, and startup failure. Four explicit native pipe tests passed. The installed Runner answered both management domains on one process and supplied the existing Project catalog through its Project connection. Synthetic pipe children exercised domain identity, crossed replies, invalid readiness and unexpected exit.
- Forty-one focused Chromium cases passed across the Workload Management run and targeted reruns. Simulated replies covered bulk cleanup, scoped waiting cancellation across Workers, partial removal, queued cancellation, Worker-loss projection, first-use and explicit refresh, recent-export decisions and notifications, preference persistence, and Hub Exit routing. Native probes establish the actual process observations above.
- TypeScript and Vite builds, the focused Windows Rust build, English and Korean catalog checks, and `git diff --check` passed. Changed text retained LF and UTF-8 without BOM. The Korean preference comment was checked.

## 5. User Verification Message
Settings → External Runner Count shows the saved capacity and applies edits while Hub is open. Work → Work History and Runner-tab exports feed the same Hub operation panel. The installed-Runner Windows probes verified the live resize sequence, exact archive results, cancellation while Workload Management was hidden, and shutdown.

<!-- TASK_RUNTIME_VISIBLE_SECTION_BEGIN {"schema_id":"lifecycle_runtime_visible_section/v1","section_id":"merge_attempts"} -->
## Merge Resolution Evidence

<!-- TASK_RUNTIME_VISIBLE_ENTRY_BEGIN {"content_digest":"sha256:0b8dab9d95c0cf66a446f6262d07c8104bdc406bc5cae1e2f6e8b4b4dc0d3cf6","entry_id":"merge-attempt-1","schema_id":"merge_attempt_entry/v1","section_id":"merge_attempts"} -->
### Merge Attempt 1
- Conflict scope: `src/hub/preferences.ts`
- Resolver outcome: RESOLVED
- Resulting revision: `bbb19a37db0d12909dd761db229177d8bf444159`
<!-- TASK_RUNTIME_VISIBLE_ENTRY_END {"content_digest":"sha256:0b8dab9d95c0cf66a446f6262d07c8104bdc406bc5cae1e2f6e8b4b4dc0d3cf6","entry_id":"merge-attempt-1","schema_id":"merge_attempt_entry/v1","section_id":"merge_attempts"} -->
<!-- TASK_RUNTIME_VISIBLE_SECTION_END {"schema_id":"lifecycle_runtime_visible_section/v1","section_id":"merge_attempts"} -->

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"584","task_workload_id":"146b55d6d3d74139829bc313a00cac7d"}
<!-- TASK_END_RUNTIME_METADATA_END -->
