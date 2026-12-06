# Session Report

## 1. Task Info
- Task Number: 498
- Task Title: Verify installed Runner Provider and Account reservations in Hub
- Task Title (KR): 설치된 Runner의 Hub Provider 및 Account 예약 검증
- Summary: Complete the Task 493 native Hub acceptance case with an existing Direct Root and the installed Runner.
- Summary (KR): 기존 Direct Root와 설치된 Runner를 사용하여 Task 493의 Hub 네이티브 인수 검증을 완료한다.

## 2. Work Plan
- Trace the existing acceptance case and identify a supported Direct Root selection path that preserves shared preferences.
- Start a read-only Hub Run with existing registered accounts and managed runtimes. Observe the Provider reservation, destination Account choices, and effective settings during execution and after Runner settlement.
- Clean up validation-owned resources and reuse the existing focused test results. Change production behavior only if the native case reproduces an in-scope defect.

## 3. Work Summary
- Extended the existing background `provider-reservation` case to accept the native probe's `--direct-root` option. The case checks the selected directory and asks the authenticated Runner to plan an alternate Root before applying it. The probe requires a plan that preserves the shared Direct Root preference and checks the preference bytes during teardown.
- Used the current Hub worktree as the existing candidate directory with the installed Runner and its registered startup Account. The observed blocker was a configuration prerequisite before Run submission. The change is limited to the native acceptance case and its selector. The AgentRunnerHub Project policy index was checked for the scoped validation work.

## 4. Validation Evidence
- The Windows background native probe connected to the installed Runner using its managed runtime. The authenticated Codex selection was visible in Quick Settings, and Runner advertised Provider and dependent Account reservation support.
- The saved Root directory was missing. Runner accepted the existing candidate in a read-only `session_config.plan` with `plan_status: ready` and no validation errors. The plan reported `direct_root_preference: official_owner_update`. Both Direct-family modes use the same shared preference owner, and Hub's installed launch path exposes no session-only Root override. The probe stopped before Apply or Work submission. The preference hash matched before and after the attempt.
- The live Run, reserved Provider marker, destination Account choices and selection, pre-settlement effective identity, and committed Hub display remain unverified. No reservation confirmation was reached. Task 493's 18 focused native configuration checks and nine focused Chromium cases remain the test evidence for their exercised boundaries. Those tests and independent Runner-only acceptance were reused without repetition.
- TypeScript/Vite build, Windows native probe build, ordinary native library check, JavaScript syntax checks, and whitespace checks passed. The native case recorded `blocked` and exited with a failed test outcome. The owned Hub exited normally, released its listener, and removed the temporary profile and staging. Evidence is in `temp/native-probe/f8807ea2-fd60-43cc-a842-a06d2a3c6793/provider-reservation/evidence.json`.

## 5. User Verification Message
- In the configured Hub, open Quick Settings, choose Direct Run, and apply an existing readable directory you want saved as the shared Direct Root. If Direct Run is already selected, open its Direct Root control and apply the directory there. This is the remaining configuration action before the native reservation case can observe the live flow with the existing registered accounts.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"498","task_workload_id":"799f75abbc904cabb5d0fcd4c9d9dd3e"}
<!-- TASK_END_RUNTIME_METADATA_END -->
