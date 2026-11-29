# Session Report

## 1. Task Info
- Task Number: 312
- Task Title: Restore Persistent Direct Root and Verify Claude Direct Run
- Task Title (KR): 영구 Direct Root 복원 및 Claude Direct Run 검증
- Summary: Restore the installed Runner's persistent Direct Root and verify the existing Claude Runner-tab native acceptance case.
- Summary (KR): 설치된 Runner의 영구 Direct Root를 복원하고 기존 Runner 탭 Claude 네이티브 검증을 실행한다.

## 2. Work Plan
- Identify the installed Runner, verify the agreed directory, and capture the saved settings baseline.
- Use the current-session Run Mode flow and folder browser to save the persistent Direct Root. Verify its absolute path and the startup default before the probe.
- Run the existing provider-work-runner case once using the task 311 fixes. Check admission, execution, composer, settings and cleanup evidence for that attempt.

## 3. Work Summary
- Reused the installed Runner at `D:/Codex/agent-workspace` and Hub commit `5fa1e29`, which contains task 311's account-selection and attempt-observation fixes.
- Verified that the agreed folder already existed and was readable. In an owned ConPTY Runner session, opened `/run-mode`, selected current-session Direct Run, browsed through `temp` to `direct-root`, and chose the current folder. The Direct Root preference owner saved `D:/Codex/agent-workspace/temp/direct-root` at revision 98, replacing the old task-310 path. Startup still resolves to `task-run`.
- The configuration console timed out waiting for graceful exit after persistence. Its creation-owned fixture closed the console, and the exact process was confirmed gone before the Hub probe settled. No production or probe source was edited.

## 4. Validation Evidence
- Ran only `npm run test:native:probe -- --case provider-work-runner --runner-root D:/Codex/agent-workspace`. The frontend build, native Windows build and native library check passed. The case ran once, exited 1 at the service-tier assertion and released its native process, listener and profile resources. No Single Entry or combined case was run.
- The probe reached its post-terminal assertions after verifying the Claude test account in authenticated inspection and Quick Settings, the selected model and reasoning, exactly one admitted attempt on the destination Runner tab, a positive start event, stable Work ID and Execution ID through terminal observation, and release of execution ownership. The exact numeric start ID and live receipt fields were not retained in the failure artifact. The unrelated Runner settings comparison and zero-submission assertion passed.
- The probe compared its first started Work selection snapshot with the configured tier and received `unverified` instead of `default`. The Runner projects effective native speed in that snapshot, and the probe retains the first selection rather than reading it again at terminal. Retained execution evidence records configured tier `default`, model `opus`, reasoning `xhigh`, and native usage at standard speed. The terminal Hub tier observation is unverified.
- The retained Runner execution matches the probe instruction SHA-256 and records one successful Claude Direct Run with ExecRun ID `1bbe5bd1fd464ebfad34bf2a5f850565`, working directory `D:/Codex/agent-workspace/temp/direct-root`, policy revision 98, terminal reason `completed`, no native error and exit code 0. The case stopped before checking the exact Hub Work state and outcome values `succeeded` and the cleared, editable composer. Those direct Hub observations remain unverified. The admitted submission was never replayed.
- The installed Direct Root preference SHA-256 matched before launch and after teardown (`4d8addef3774d53f3d6cc35068f61ab9f11232467a711934c727b57bdc71d2a8`). The case also checked the preference bytes during preflight and after execution. All other sampled installation configuration files retained their original hashes, and the startup default remained `task-run`. The folder was still readable after native cleanup. It is outside the task worktree and workload roots. Its existence after this task's later Runner-owned cleanup could not be observed in this turn.
- Native case evidence was written to `temp/native-probe/f60c606a-66a3-435c-9338-452b9543a44b/provider-work-runner/evidence.json` (SHA-256 `2551ea4312a7df6d3a7b5ec5e72cc0fbcfd3e462479004e92cfa70d50b64a9cb`). The installed Runner retained its execution record under `runs/workloads/direct-run/1087e23963c12ca669e776c8c1a06898/generations/bc982dd5e79c43918d25345b95f74f5e/exec_runs/1bbe5bd1fd464ebfad34bf2a5f850565/exec_run.json` (SHA-256 `c2c7968c36ebd988cd1975dabe95388e55c62c8bbb22d3ffc25cec56ef0bcb0f`).

## 5. User Verification Message
- The persistent Direct Root is restored, and Runner's retained record confirms the original Claude execution succeeded. Full Hub acceptance remains incomplete because the probe stopped at the effective service-tier assertion before confirming the exact terminal Work values and composer state.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"312","task_workload_id":"006d0ff56f424c76bab0584cf26a4aa6"}
<!-- TASK_END_RUNTIME_METADATA_END -->
