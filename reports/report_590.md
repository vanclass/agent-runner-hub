# Session Report

## 1. Task Info
- Task Number: 590
- Task Title: Share external management Workers across Projects and Workloads
- Task Title (KR): 프로젝트 및 워크로드 외부 관리 워커 통합
- Summary: Migrate Project Management requests onto the Hub's shared FIFO and preserve Runner-owned drafts, operations, and outcomes across Worker assignments.
- Summary (KR): 프로젝트 관리 요청을 Hub 공용 FIFO로 이전하고 워커 배정이 바뀌어도 Runner가 소유한 초안, 작업 및 결과를 유지합니다.

## 2. Work Plan
- Trace the shared scheduler, Project window and observation adapters, and the installed Runner's unified management contract.
- Give connection-local Project state an independent Worker lifetime, route new work through the shared queue, and keep active continuations on their originating assignment.
- Connect Project progress to the Hub operation panel, preserve Project navigation and notifications, and remove the superseded process and protocol path.
- Update the affected specifications and run focused native and renderer checks. Exercise the installed Runner and Windows Hub with disposable Project data where the fixture supports it.

## 3. Work Summary
- Routed Project catalogs, display order, Settings, Review, Apply, managed component updates, publication retry, and registration through the External Work Manager and `runner.management.v1`. The Project window retains its presentation and navigation.
- Gave process-local handles a Worker lifetime independent of execution occupancy. Reduction can retain an owned surplus Worker for its affine requests. Cancellation, explicit active observation, and applicable interaction responses address the assigned Worker directly.
- Used exact Project event and receipt identity to preserve registration evidence, Settings interaction state, and uncertainty on Worker loss. The existing Project observer retains detail and drives notifications, Hub Log, and the shared operation panel.
- Removed the dedicated Project Management process, its connect and settle commands, and the legacy Hub protocol dispatch. Hub Exit drains the shared pool and captures the final Project projection.
- Updated the existing Project Management, Workload Management, Hub preferences, and tray lifecycle specifications and their index route. Focused consumers cover the shared scheduler, process transport, Project observer, and operation panel.
- Applied the AgentRunnerHub Project Policy Index and its Runner Information Retrieval Policy. Live receipt reads remain scoped to the originating assignment, and idle historical views reuse retained evidence or request an exact durable receipt.

## 4. Validation Evidence
- The Windows TypeScript/Vite build and native library build passed.
- Sixteen focused Rust checks passed. The installed-Runner FIFO test observed three Workload requests followed by a Project catalog request across two actual Workers. It also observed a rejected Project receipt query followed by successful unrelated Workload work. A separate installed-Runner test used one connection for both domains without a restart. Scheduler and transport fixtures checked retained affinity, reevaluation after Worker loss, correlated pipes, and process shutdown.
- Forty-five headless Chromium Project and Workload tests passed with simulated Runner replies. Additional focused checks passed for the Hub operation panel, exact notification destinations, and tray Exit. The renderer fixtures covered an accepted Settings interaction without an operation ID, Worker-qualified early and late events, completion arriving before the acceptance callback, partial results, and uncertainty without replay.
- The Windows `external-work-pool` probe used the normal installation with disposable Workloads. It observed two actual management children, three exports across reduction and growth, exact archive receipts, and zero management children after settlement. Evidence is in `temp/native-probe/b7c95361-6f21-43a7-869e-e98b42d0f2f6/external-work-pool/evidence.json`.
- The Windows Project cancellation probe held the Runner queue and verified a terminal `cancelled` Apply receipt and the original Project identity. The partial-registration probe completed Link, Unlink, and Reconnect, then retained a partial Create outcome, its notification, and Hub Log entries. These probes used the installed Python runtime and isolated disposable Projects with scripted GitHub and local Git peers for external effects. Their evidence is in `temp/native-probe/c67132a7-99ee-4078-b35a-53e58a909ffb/`.
- The Windows rename probe kept the same Settings draft through window hiding, a two-to-one reduction, a Workload inventory request on its originating Worker, and growth back to two. It then verified Settings editing, Review, Apply, the durable rename checkpoint, latest activity after Hub restart, and normal process teardown. Evidence is in `temp/native-probe/cf4ce340-a86b-4fb0-aef9-39adb42a8828/project-management-rename/evidence.json`.
- The full Windows Project probe passed after explicitly selecting tray mode in its disposable profile. It exercised display ordering, New, Link, Reconnect, Unlink, Settings Review and Apply, window hiding while Apply waited, and a retained Add-ons draft. It verified the original Apply Worker's exit and the retained Project log after restarting the Hub. Evidence is in `temp/native-probe/f54188b2-ddd1-45b1-b376-4279f4e51199/project-management/evidence.json`.
- The installed Runner's unified handshake advertised Settings Review, Apply, retry publication, and registration capabilities. It did not advertise a standalone `project.update` request. The specific FIFO scenario ending in a standalone Project Update could not be executed on this installation.
- Release of the last draft handle on a surplus Worker and promotion after loss were checked at the scheduler boundary. Worker loss during a Project mutation and accepted Settings interactions without operation IDs were checked with controlled transport and renderer fixtures. The Windows probes did not interrupt an installed Project Worker during a live mutation.

## 5. User Verification Message
- Windows verification observed shared Worker use, retained Settings through hide and resize, durable Apply results, an exact cancellation receipt, and Project registration recovery. Standalone Project Update remains unverified because the installed unified protocol does not expose that request.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"590","task_workload_id":"6e942d61dc9c4a84876fb1cb1d36ee91"}
<!-- TASK_END_RUNTIME_METADATA_END -->
