# Session Report

## 1. Task Info
- Task Number: 582
- Task Title: Workload detachment after an uncertain result
- Task Title (KR): 결과가 불확실한 워크로드 분리 복구
- Summary: Restore explicit detachment when Runner confirms eligibility and verify the outstanding native Runner-tab scenarios.
- Summary (KR): Runner가 분리 가능 상태를 확인하면 명시적 분리 작업을 다시 허용하고 남은 네이티브 Runner 탭 시나리오를 검증합니다.

## 2. Work Plan
- Reproduce uncertainty followed by inconclusive recovery and a fresh inspection of the same claim. Update the existing inspection path to honor that result while preserving explicit confirmation, exact binding, connection isolation, and the uncertainty diagnostic.
- Run focused detach and recovery checks. Use the existing isolated native producer and disposable workloads to verify Worker-suspended Issue detachment, independent submission, and same-Runner cross-project allocation through ZIP export. Record any unsupported observation separately.

## 3. Work Summary
- RunnerControl now accepts a completed detach inspection that confirms the same claim is available on the same authenticated connection. It clears the restriction for the matching uncertain attempt. A delayed recovery result can clear only the attempt that initiated it.
- The context menu still requires explicit confirmation for each detach request. Availability leaves the uncertainty diagnostic in place. Release success still requires the exact completed receipt.
- Added focused regression coverage and updated the Runner-tab work controls specification. Applied the AgentRunnerHub project policy index and its Runner information retrieval policy by reusing the existing inspection and recovery paths.

## 4. Validation Evidence
- Before the change, the unknown-outcome case timed out waiting for Detach Workload after Runner reported the original claim available. After the change, the case passed and counted only inspection requests until a second confirmation. An intervening unavailable inspection suppressed the action, and the uncertainty diagnostic remained visible through the later available inspection.
- TypeScript/Vite compilation and the exact Windows Rust protocol test passed. The focused Chromium batch passed 23 of 24 checks, including all detach cases. The existing ineligible connected-recovery case retained `RECOVERY_RECEIPT_UNVERIFIED` and failed identically with the detach source restored to the baseline.
- The staged producer's authenticated Task and Issue detach tests passed. The Task test needed the tracked lifecycle fixture dependencies and a process-local Git long-path setting. The Issue test covered canonical rejection of replaced claims and unavailable inspection following incomplete release. The default Worker and Revision Reviewer suspension checks stopped before suspension with `ISSUE_RUN_PLAN_REVIEW_UNAVAILABLE`.
- A disposable probe reused the existing scripted Worker and Local Control fixtures at Runner revision `662e49bdc215b72480a5d26751dc853e1eaf433d`. With Plan Reviewer disabled only in that fixture, Runner recorded a real Worker suspension on `ir-1`, returned an exact detach receipt, retained the suspension, and returned to Ready. A new `work.submit` on the same authenticated connection admitted and started `ir-2` at event 9. This exercised the Windows Runner pipe and production Work owners with a scripted provider. The existing desktop Issue detach probe supplies idle Issues, so the complete desktop interaction for Worker suspension and independent submission remains unverified.
- The installed Runner's read-only settlement preflight reported Telegram configured. The original WG1 `task-cross-project-zip-export` case requires a Task Run provider and skips work when that check is positive. The supported staged producer supplies an Issue Run scripted peer. The same-Runner cross-project allocation, suspension, and ZIP sequence remains unverified.

## 5. User Verification Message
- After an uncertain detach result, reopen the Runner tab menu when a new observation is available. If Runner reports the retained workload available, Detach Workload can be selected and confirmed again on the same connection.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"582","task_workload_id":"0e1fcd53a7d04ea897bc4d168fd1f326"}
<!-- TASK_END_RUNTIME_METADATA_END -->
