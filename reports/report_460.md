# Session Report

## 1. Task Info
- Task Number: 460
- Task Title: Verify Target release and readmission in native Hub
- Task Title (KR): 네이티브 Hub에서 대상 해제 및 재수락 검증
- Summary: Verify that the installed Runner releases its Target after a normal Task Run with reuse disabled, then admits a different Target on the same Hub tab.
- Summary (KR): 세션 재사용을 끈 상태에서 설치된 Runner가 일반 Task Run 종료 후 대상을 해제하고, 같은 Hub 탭에서 다른 대상을 수락하는지 확인한다.

## 2. Work Plan
- Select an eligible Workspace and Project from the installed Runner. Extend the existing background native probe to accept that pair, submit complete report-only instructions through Hub, and correlate both Runner admissions, the first Target release, and the absence of automatic configuration writes. Investigate only failures that affect this sequence.

## 3. Work Summary
- Adapted the existing background native probe to accept `workspace` or an exact registered Project key. Selected `AgentRunnerHub` followed by `Workspace / agent-workspace`. The probe correlates both complete composer instructions with Runner work receipts, checks that the original Hub tab shows the released Target as unset, and watches for configuration mutations. It now uses the native harness's configured Windows user-home mode for the installed SCM identity, with isolated Hub profile data and the existing notification preflight. Scope stayed within the probe and its usage instructions.

## 4. Validation Evidence
- The installed Runner settings showed Task Run session reuse off. The targeted native build and ordinary native library check passed. The real Hub reached the installed Runner, which rejected the first `AgentRunnerHub` submission with `TASK_SCM_SSH_PRIVATE_KEY_MISSING` under the isolated Windows home. The fixture exited and released its listener and owned resources. Evidence is in `temp/native-probe/84db4a85-7bc7-4b59-8561-14e5d3b31fe6/runner-task-target-release/evidence.json`.
- The installed SCM owner validated the `AgentRunnerHub` SSH identity with the configured Windows user home. The installed Runner's read-only Telegram preflight reported `configured: true`. The focused readiness check confirmed the adapted probe stops before submission when settlement can send a Telegram message. It also rejected duplicate Targets. Node syntax checks and `git diff --check` passed.
- First-run completion, the Runner-owned Target release in Hub, subsequent Workspace admission without `TARGET_BINDING_MISMATCH`, and the absence of an intervening automatic Hub configuration mutation remain unverified on the actual sequence. Task 456's focused regression evidence remains applicable to its original scope.

## 5. User Verification Message
- Native acceptance is blocked by the installed Runner's active Telegram settlement delivery. With delivery off, the adapted probe can resume on the existing installation using `AgentRunnerHub` and `workspace` with Task Run session reuse off.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"460","task_workload_id":"3d1d2dbdc1ef4475a46d29cebe15c465"}
<!-- TASK_END_RUNTIME_METADATA_END -->
