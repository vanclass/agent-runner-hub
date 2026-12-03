# Session Report

## 1. Task Info
- Task Number: 392
- Task Title: Preserve Runner recovery across Hub restarts
- Task Title (KR): Hub 재시작 시 Runner 복구 유지
- Summary: Persist accepted recovery before replacement cleanup and reconcile uncertain adoption through authenticated Runner evidence.
- Summary (KR): 교체 정리 전에 수락된 복구를 저장하고 Runner 인증 결과로 미확정 복구를 확인한다.

## 2. Work Plan
- Trace the existing workspace write, replacement cleanup and exact recovery admission boundaries.
- Save manual recovery intent before cleanup and use Runner-owned observations to distinguish an adopted, safely adoptable or unresolved workload.
- Update the recovery specification, run focused regression checks and verify outstanding Windows behavior through the existing facilities where safely possible.

## 3. Work Summary
- Manual Recover commits the tab's launch intent, exact reference and retained failure before cleanup. A failed workspace write leaves the prior commit in place and prevents replacement admission.
- On restart, Hub reads the exact historical and connected contexts through authenticated Runner control. A matching eligible binding confirms adoption. An empty binding together with authoritative eligibility and available ownership permits exact Runner-owned adoption. Unresolved authority retains the original reference and points to the ordinary `/recover` command.
- Updated the durable recovery implementation specification and the English and Korean diagnostics. Applied the AgentRunnerHub Project Policy Index and Runner Information Retrieval Policy to the bounded recovery reads.

## 4. Validation Evidence
- TypeScript compilation and the English/Korean catalog checks passed. The 14-case focused Chromium batch passed. Two subsequent focused checks passed for conflict and storage evidence preservation and the actionable in-use diagnostic.
- Chromium exercised shutdown during replacement cleanup and during uncertain adoption. The original tabs recovered the exact suspended TaskRun and incomplete IssueRun with no automatic Resume. A separate case confirmed a previously adopted binding without resending the adoption request.
- The installed Runner's exact Local Control TaskRun and IssueRun test passed using canonical fixture workloads. It verified adoption without execution and rejected evidence that changed after discovery. This test exercised Runner authority through the fixture transport.
- Windows Hub accepted a native exit code 1 from the exact test-owned Runner through the creation-bound PTY Job. After an actual Hub process restart, the original tab retained the same terminal output and diagnostic without pressing Recover. Evidence is in `temp/native-probe/298cccbb-9dd9-45ce-bf6c-9268047bf9a0/owned-runner-failure-restart/evidence.json`.
- Windows Hub recovered an exact Pure Direct workload from the ordinary installed Runner after shutdown interrupted delivery of the native adoption admission response. The probe forwarded the real request to Runner and withheld the successful IPC response from the renderer, leaving the saved state at `attempting`. On restart, the original tab regained authenticated control and replayed the original terminal output with no automatic Resume or new submission. Both owned Hub processes exited normally and released their listeners. An earlier probe stalled on a separate configuration inspection before work submission. The passing run reused the Hub's authenticated configuration instead. Evidence is in `temp/native-probe/c808a720-5017-42b4-a94f-cab9b0f424e9/manual-recovery-restart/evidence.json`.
- Reused the historical Windows TaskRun adoption evidence in [report 129](report_129.md). It confirms the identical reference and tab entered canonical suspension without a new Turn. The current shutdown timing for TaskRun and IssueRun is covered by the Chromium fixtures. The registered disposable projects from the previous Windows work are detached and their fixture roots are absent. A fresh installed-Runner IssueRun recovery remains unverified.
- Legitimate Windows startup past the former connection deadlines remains unverified. The normal installed Runner reached authenticated readiness during the native probe, but the supported environment did not provide a representative startup condition that held it past the old deadlines. The retained browser evidence in [report 391](report_391.md) exercised late readiness with a controlled clock.

## 5. User Verification Message
- Accepted Recover survives both tested shutdown windows and preserves the original tab and reference. Genuine uncertainty leaves the exact work available for Runner's ordinary recovery flow. The native failure test confirms that reopening the Hub retains the failed Runner's output and diagnostic before any Recover action.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"392","task_workload_id":"23d683159882417c86f18b9c9a213fae"}
<!-- TASK_END_RUNTIME_METADATA_END -->
