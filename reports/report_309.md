# Session Report

## 1. Task Info
- Task Number: 309
- Task Title: Persist the Runner Direct Root and validate Claude Work
- Task Title (KR): Runner Direct Root 영구 설정 및 Claude Work 검증
- Summary: Configure the installed Runner to use its checkout-local Direct Root, then verify Claude Direct Run submission and settlement from both Hub entry points.
- Summary (KR): 설치된 Runner의 체크아웃 내부에 Direct Root를 설정하고 Hub의 두 진입점에서 Claude Direct Run 제출과 완료 처리를 검증한다.

## 2. Work Plan
- Identify the installed Runner checkout and supported Direct Root preference flow from the existing native probe and prior evidence.
- Select the readable checkout-local folder through the current-session folder browser and verify the persisted working path and startup Run Mode.
- Run the focused provider-work probe once and record independent admissions, terminal outcomes, composer settlement, and settings preservation for both cases.

## 3. Work Summary
- Reused the installed Runner at `D:/Codex/agent-workspace` and its managed Python environment. Installed Runner HEAD `d4f4a2623` contains the Claude Direct Run lifecycle correction `5cbb87d64`.
- Opened `/run-mode` in an owned Windows Runner console, selected current-session Direct Run, entered `temp`, created `direct-root` with the folder browser, and chose the current folder. The Direct Root preference owner persisted the absolute path at revision 96.
- The folder is a regular directory outside the task worktree, the task workload tree, and native probe invocation directories. The configuration session recorded `direct-run` with the selected path. The installed startup default is still `task-run`, and its configuration files retained their original SHA-256 digests.

## 4. Validation Evidence
- Ran `npm run test:native:probe -- --case provider-work --runner-root D:/Codex/agent-workspace`. The frontend build, Windows native probe build, and ordinary native library check passed. The combined probe exited 1.
- **Runner tab — failed before submission.** Authenticated Claude test-account inspection returned an available account, but Quick Settings timed out with `Quick Settings choice unavailable: account`. The case stopped before model selection or Work submission. Work admission, start and terminal evidence, duplicate detection, and composer settlement remain unverified.
- **Single Entry — Work admission unverified.** The case reached the submit action after confirming the Claude test-account and model choices and passing Direct Root preflight. Hub destination PTY `2`, generation `3`, showed an accepted `session_config.select_provider` receipt. The probe found no matching `work.submit` receipt and reported `Work admission unverified; do not resubmit`. Actual Work admission, account and model attribution to an admitted Work, positive start ID, terminal success and execution release, duplicate detection, and composer settlement remain unverified. The submit action was issued once and was never replayed.
- Each case independently verified the unrelated Runner's settings and zero unrelated submissions. Both owned native instances exited normally and released their listeners and profile resources.
- The Direct Root owner resolved the same readable absolute path before and after the probe. Each case compared the preference bytes across its own run. The prelaunch and post-teardown SHA-256 was `886db1f50f20480e09e265c816202c027d304f87e1d03ae2bbf20e344331b5f2`. The folder remained present after native cleanup, and the deleted task-303 directory remained absent.
- Independent native evidence is under `temp/native-probe/d8efcb77-701c-4ed1-9aa1-db055b8fdef2/` in the task worktree. The case files are `provider-work-runner/evidence.json` and `provider-work-single-entry/evidence.json`.

## 5. User Verification Message
- The installed Runner is configured to use `D:/Codex/agent-workspace/temp/direct-root`. The Runner-tab acceptance remains blocked at Claude account selection. Single Entry needs an authoritative receipt for the original submit before its outcome can be confirmed or a retry can be considered.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"309","task_workload_id":"ff0d81f173714a6fb38d218e02ae04aa"}
<!-- TASK_END_RUNTIME_METADATA_END -->
