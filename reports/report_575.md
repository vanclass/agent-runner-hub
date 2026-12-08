# Session Report

## 1. Task Info
- Task Number: 575
- Task Title: Reconcile recovered Runner workloads for ZIP export
- Task Title (KR): 복구된 Runner 워크로드의 ZIP 내보내기 대상 수정
- Summary: Reproduce same-Runner recovery ordering, correct recent workload selection, and verify cross-project ZIP export through an isolated desktop Hub and Runner.
- Summary (KR): 동일 Runner의 복구 순서 문제를 재현하고 최근 워크로드 선택을 수정한 뒤, 격리된 데스크톱 Hub와 Runner에서 프로젝트 간 ZIP 내보내기를 검증한다.

## 2. Work Plan
- Reproduce suspended Task A, recoverable detachment and ordinary recovery of Task B on the same connection before changing the selection logic.
- Use authenticated connected evidence in RecentRunnerWork and check the corresponding recovery paths across Run Modes. Exercise delayed Work, unresolved allocation and identity guards.
- Use the native probe with disposable projects to inspect the Runner-tab export menu, collision decision, export request and archive. Record focused and native results separately.

## 3. Work Summary
- RecentRunnerWork now records verified absence of a previously connected workload on the same Runner connection. It keeps the detached selector available while idle and lets the next verified connected workload supersede it without execution, Resume, or a recovery receipt. The prior Work ordering remains in force across that handoff.
- Task, Issue, Direct, and Pure Direct share the connected-reference path. Subagent already uses the authenticated current run and passed the corresponding no-new-Work sequence without a production code change.
- The Windows probe uses two disposable local-Git Projects for the cross-project Task scenario. The separate Direct recovery case exercises the native Runner-tab export, collision decision, settled Runner operation identity, and archive manifest without Task settlement.

## 4. Validation Evidence
- Before the production edit, all four focused ordinary-recovery reproductions retained A during detachment and incorrectly kept A after RunnerRecovery attached B with no recovery receipt. The obsolete nonterminal Work attempt was still recent, so the mismatch gate in RecentRunnerWork rejected B. The regression uses the production RunnerRecovery and RunnerWork classes with simulated Runner messages.
- After the edit, 16 focused Chromium checks passed across recent-work reconciliation, new Task allocation, captured ZIP selectors, export operations, and interruption notifications. The final recent-work rerun passed all nine cases after extending the Subagent check to include suspended Work, detachment, and a different connected run. These passed checks use simulated transport. An earlier wider selector included two Brief Runner quick-settings cases that timed out while the Run Mode control was disabled by the pending-interaction guard. The focused export and recovery cases in that run passed.
- Native Windows build, TypeScript/Vite compilation, and ordinary Rust library check passed. In the actual Hub and installed Runner, the Direct fixture recovered without Agent execution. The Runner-tab menu labeled the exact fixture ID. The first export produced its base ZIP. The second showed a collision for that ZIP and Create Numbered Copy produced the corresponding -2.zip. Runner operations.get confirmed the submitted Direct identity for both completed operations. Both ZIPs passed CRC checks and contained the same exact runner_session_id in export_manifest.json. Owned teardown and fixture cleanup completed. Evidence is in temp/native-probe/925d0be1-422d-4073-8ccf-41554553a3da/recovered-direct-run-tab-zip/evidence.json.
- The native cross-project Task probe launched the isolated Windows Hub and verified the installation, then blocked at readiness because the installed Runner has external Task settlement notifications configured. The probe created no Task fixtures or export archives for that attempt and the owned Hub exited. The Task selection, collision, submitted Task target and archive contents on the original cross-project path remain unverified. Evidence is in temp/native-probe/5b6e7f75-d976-4048-8388-ae9f20d2fa58/task-cross-project-zip-export/evidence.json.
- Checked the exact AgentRunnerHub Project policy index. The indexed Runner information-retrieval leaf did not apply because the change consumes existing recovery evidence without modifying requests or retrieval.

## 5. User Verification Message
- The focused recovery scenarios confirm that exact Task B becomes the export target before any Resume or new Work event and that delayed Work from A leaves B selected.
- The original cross-project Task acceptance requires an isolated Runner with Task settlement notifications unconfigured. The native Direct export results cover the supported Runner-tab ZIP path for that fixture.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"575","task_workload_id":"db1373b2117b4e5bbbdb962108959707"}
<!-- TASK_END_RUNTIME_METADATA_END -->
