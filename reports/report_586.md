# Session Report

## 1. Task Info
- Task Number: 586
- Task Title: Native Single Entry fresh launch and standby promotion
- Task Title (KR): 단일 입력의 새 러너 및 대기 러너 배정 검증
- Summary: Verify that Single Entry applies explicit execution settings before work admission on a fresh Runner and a promoted standby.
- Summary (KR): 새 러너와 대기 러너에서 명시한 실행 설정이 작업 접수 전에 적용되는지 확인합니다.

## 2. Work Plan
- Reuse the Windows native probe and configured Runner. Drive each Single Entry allocation path through Hub, correlate captured settings with authenticated configuration and work receipts, verify execution release and settings preservation, and retain the prior idle-reuse evidence. Repair production code only if a native result establishes a defect.

## 3. Work Summary
- Added the Windows `single-entry-settings-fresh` and `single-entry-settings-promotion` cases to the existing native probe and documented their prerequisites. The cases select an advertised alternate reasoning effort through Hub, correlate submission settings and the completed configuration receipt with the assigned Runner, and check Work settlement and settings isolation. Changes are limited to the native cases, their registration and documentation.

## 4. Validation Evidence
- Windows x64 native probe build, ordinary native library check, four focused harness tests, JavaScript syntax and `git diff --check` passed.
- Fresh launch blocked before submission. The configured Runner's saved Direct Root points to the missing `D:/Codex/agent-workspace/runs/workloads/task-run/AgentRunnerHub/581/task-581` directory. Evidence `temp/native-probe/63d5cf0c-a2a8-4f2d-976f-b09c698c6e79/single-entry-settings-fresh/evidence.json`.
- Standby promotion blocked before submission. The authenticated ready standby reported `task-run`. Single Entry filters the pool by the requested mode before applying settings, so the standby is ineligible for this Direct-family work. Evidence `temp/native-probe/63d5cf0c-a2a8-4f2d-976f-b09c698c6e79/single-entry-settings-promotion/evidence.json`.
- The existing native `runner-pool` case passed. Sidebar Add promoted PTY 0 at generation 1. Single Entry used the exact prepared replacement PTY 1 at generation 2 for `/status`. This verifies native promotion identity for a read-only command. Evidence `temp/native-probe/7fe5a48a-3ff3-433e-81b0-d22abdc77681/runner-pool/evidence.json`.
- Both settings probes exited normally, released their listeners and removed their isolated profiles. Both stopped before the end-to-end checks for allocation with work, captured settings, apply before admission, canonical start, successful completion, execution release, and isolation from the work submission.
- Reused the passing idle-reuse evidence in report 581. On that path, apply request 14 completed before Work request 18, which started at event 3, completed successfully and released execution.
- The read-only pool probe also exited normally. Both native staging directories were removed, and `direct-policy.json`, `runner-settings.json`, and `runner-preferences.json` remained byte-for-byte unchanged across the runs.

## 5. User Verification Message
- The two live Work cases remain unverified. The configured Runner needs a readable saved Direct Root and a Direct-family startup mode so the matching standby can accept the read-only work. These are the prerequisites for rerunning both native cases on the configured installation.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"586","task_workload_id":"1d3dcd2ef78c4724b9f1c8bbb41018fa"}
<!-- TASK_END_RUNTIME_METADATA_END -->
