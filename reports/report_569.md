# Session Report

## 1. Task Info
- Task Number: 569
- Task Title: Durable Runner tab status dismissal
- Task Title (KR): Runner 탭 알림의 영구 해제
- Summary: Persist completed Runner-tab incidents and retire the selected incident and its applicable historical source.
- Summary (KR): Runner 탭의 완료 알림을 저장하고 선택한 알림과 관련된 복구 기록을 영구적으로 제거합니다.

## 2. Work Plan
- Trace notification producers and the workspace save path. Persist ordered tab-local incidents, migrate legacy failure evidence, and make recovery dismissal target-specific and atomic with the workspace save. Exercise restart, replacement, recovery, storage failure, and native status controls. Update the affected specifications.

## 3. Work Summary
- RunnerStatusNotifications owns tab-local incident identity, order and presentation. RunnerWorkspace saves the ordered projection in the existing instance store and restores it collapsed. RunnerTabRestoration folds legacy crash, truncation and replacement data into separate incidents. Transient progress stays in memory.
- Dismissal commits the selected incident and its associated retirement together. RunnerRecovery drops the exact obsolete target, fences late receipts and stale connected observations, and keeps newer verified recovery context. A failed write keeps the notice and the previous workspace commit and exposes the existing save warning.
- Updated the existing Runner Terminals specification and its index routes. The AgentRunnerHub project policy index routed the recovery request boundary to the Runner Information Retrieval Policy. The implementation adds no retrieval path.

## 4. Validation Evidence
- TypeScript and the production frontend build passed. The focused Chromium regression batch passed 28 cases covering tab switching, restart and replacement, retention and independent dismissal, identical diagnostics, legacy migration, transient storage, and rollback on a failed workspace write. Artifact: `test-results/web-app/b936f227-f759-4c6e-a875-ac8f21c51c3e/report/index.html`.
- The Chromium fixtures verified that dismissed discovery failures in Pure Direct, Direct, Task and Issue Run produce no automatic recovery request after simulated Hub shutdown and startup, while an undismissed neighbor still recovers. Restored Subagent Run suppresses the retired target after restart and rejects a stale connected observation. Subsequent admitted work retains its own reference. The separate three-case recovery lifecycle run also passed and verified that a late successful receipt cannot reinstate a retired target. Artifact: `test-results/web-app/29019916-641f-4354-befd-7907ec92bf7d/report/index.html`.
- The Windows `instance-storage` probe passed on the final source across two distinct Hub processes with verified teardown. The seeded recovery failure stayed absent, the undismissed crash output opened, the chevron stayed fixed, the X appeared only while expanded and ended 12 CSS pixels to the left of the chevron, and the ordinary Recover action connected a replacement in the same tab. The departed Hub and its transient peers preserved instance storage isolation. Artifact: `temp/native-probe/a4fcb37a-6e92-45af-8a74-39c933748f80/instance-storage/evidence.json`.

## 5. User Verification Message
- Expand a completed Runner-tab notice and use the X to retire it. On Windows, a full Hub restart preserved the other incident and its retained output, and Recover still launched a replacement for the same tab.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"569","task_workload_id":"b035ca1d5b57446d81d4d2ce6e8ce414"}
<!-- TASK_END_RUNTIME_METADATA_END -->
