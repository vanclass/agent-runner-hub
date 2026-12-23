# Session Report

## 1. Task Info
- Task Number: 853
- Task Title: Verify repeated Task recovery and approved publication in the Windows Hub
- Task Title (KR): Windows Hub에서 작업 반복 복구와 게시 승인 결과 확인
- Summary: Check the mounted terminal, confirmation and activity for a disposable suspended Task using an isolated Runner.
- Summary (KR): 격리된 Runner에서 임시 작업을 반복 복구하고 게시 승인 전후의 터미널과 활동 표시를 확인한다.

## 2. Work Plan
- Check Hub and Runner revisions and reuse the native Finalize and recovery fixtures with a private Git remote.
- Capture mounted rows, time and activity separately from receipts across repeated recovery, cancellation, approval and closure. Extend only missing observations, trace any failure to its owner and retest any confirmed Hub correction.

## 3. Work Summary
- Reproduced loss of original guidance in the displayed Hub. The Runner retained both lines and reported replay. The Hub received and wrote them to xterm. Both were present at the first live Task opening, where RunnerPages.start erased them because observation had already disposed the pending capture.
- Fixed src/hub/RunnerPages.ts to keep the allocated Task reference with its replay capture during Workload Manager adoption. The ordered parser now retains the page on a matching namespace, number and workload. Different selectors still rotate. RunnerPages owns the capture, Runner owns execution and recovery. No request, transcript, filtering or Runner changes.
- Checked the AgentRunnerHub Workspace project index. No retrieval policy matched. The Product root is the assigned checkout. No design domains were registered for its web-app-ui terminal, sidebar or confirmation. No specification impact. The existing docs/implementation_specs/IMPLEMENTATION_SPEC_INDEX.md route to runner_terminals.md already requires matching Task replay retention.
- Used temporary focused observations in tests/native/webdriver/task-cross-project-export.mjs, workload-actions-fixture.py and mounted-runner.mjs. Restored all three byte-for-byte after the check. No original test assertions changed in the delivered diff.

## 4. Validation Evidence
- Hub 8db0169dcb55000e70506e2dea1b0e0dde4bfed2 includes the confirmation change. Reproduced on that build, then passed with RunnerPages.ts blob 597874e35c3829b132cc948b04f274478fbb697e. Runner d7c02ab3a1bb232b59e5d65a565402f523faea84 via disposableInstallation with configureProject false, local snapshot 929ee8e219923ea5d12a8fa892800da08ad2065d. All 14 relevant source and Korean catalog blobs from 639a726d9 and f8ee60e39 matched. Initial staging exceeded Windows path limits. A shorter path and process-local core.longpaths resolved it.
- Windows Tauri WebView2, nonactivating displayed phase, npm run test:native:probe -- --case task-tab-finalize-settle --runner-root <absolute temp/853/project-fixture>. Focused recovery and approval branch only. No separate Settle, manual prompt or notification acceptance claimed. Used an empty Codex fixture profile, Korean Runner, completed prior Turn, 62.25 paused seconds, two marked journal outputs through OutputPublicationQueue and private file-only bare Git remote. No live Provider or real account values. Startup reported missing codex-app-server/active.json.
- First probes timed out on recovery.recover. This Project used recovery.adopt. An initial plain seed also reported incomplete replay. With the queue seed the receipt reported displayed and observed coverage, but both lines still disappeared. Before-fix trace 4f780c45-aa31-4f20-8188-7a4acea88cb5 saw both markers in receive, write and the pre-erase xterm buffer. A successful transport result alone missed the visible failure.
- Corrected native run 7143ac01-7277-43e3-a3a7-50e80e99ef83 passed with resourcesReleased true and no activation. Local native evidence.json and renderer.png under temp/native-probe/7143ac01-7277-43e3-a3a7-50e80e99ef83/task-tab-finalize-settle/. Local stage screenshots under temp/853 include Second.png, Approved.png, Publishing.png and Settled.png.
- Runner 2, HubActionsf11eb186639d #1, workload hub-probe-f11eb186639d4da2a315f142b547a2f5-long-workload-identity. Recovered through Workload Manager, detached and used Recover Last without resuming. Both adoptions completed. The second suppressed redundant replay. Visible xterm rows showed one H853 diagnostic (fixture_paused), one H853 action (inspect before /resume), one then two 작업 1 복구 완료 lines separated by detach readiness, no repeated warning, stages or action, and 작업 1 · 일시정지됨 (1m 02s) with the suspended sidebar each time.
- 게시 opened 작업을 종결하고 게시하시겠습니까? for Runner 2 and HubActionsf11eb186639d #1 both times. 취소 left TASK_SUSPENDED and zero Finalize receipts. Approval gave exactly one workload.finalize receipt, ID 41 completed/accepted, with no second confirmation. Mounted rows showed TASK_SUSPENSION_CHECKPOINT_INVALID for selected_profile, 검증 미완료 and validation_not_completed, snapshot and publication progress, without another approval warning or resume recommendation.
- Displayed revision 3cc67c73be9279fc6b2987dd2a1b505796cb39fb matched private remote main. After cleanup one 작업 1 강제 게시 완료 · 작업 시간 1m 02s divider, one compact four-field account box (사용 불가) and 준비됨. The sidebar briefly lagged the success receipt then settled idle with INTERACTIVE_READY. No stale pause on screen or in the final buffer. Verified screenshots separately from buffer counts, feature receipts and lifecycle state.
- git diff --check passed. Disposable Task teardown completed. Automatic command policy rejected recursive removal of the temporary installation and failed staging tree before execution. Ignored temp/853/project-fixture and temp/native-probe/853/run1/project-fixture remain task-local.

## 5. User Verification Message
- The Windows Hub now retains the original guidance across both recoveries. Cancellation kept the Task paused, approval published once to the disposable remote, and the terminal and sidebar returned to ready. The fixture verified the account layout with unavailable values. No user workload or production destination was used.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"853","task_workload_id":"18c4b64b99f94531be6343dd7b85bdfd"}
<!-- TASK_END_RUNTIME_METADATA_END -->
